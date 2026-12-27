// Runs inside a page, in the extension's own isolated world (the page's scripts can't see or change it). Turns the page
// into numbered text for a bot, and presses, types or chooses when the background script asks. Passwords, card numbers and
// codes are never read or typed.
'use strict'

globalThis.__ghostBotPage ??= (() => {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'SVG', 'IFRAME', 'OBJECT', 'EMBED'])
  const BLOCK = /^(block|flex|grid|table|table-row|list-item|flow-root)$/
  const ROLES = { button: 'button', link: 'link', checkbox: 'checkbox', radio: 'radio', switch: 'switch', tab: 'tab', menuitem: 'menu item',
    menuitemcheckbox: 'menu item', menuitemradio: 'menu item', option: 'option', combobox: 'text box', textbox: 'text box', searchbox: 'text box' }
  const FIELD_TYPES = new Set(['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'file', 'hidden'])
  const SECRET = /pass(word|code|wd)?|\bpin\b|cvv|cvc|csc|security.?code|card.?(num|no)|cc.?(num|exp|csc)|\botp\b|one.?time|verification.?code|2fa/i
  const LABEL_MAX = 100

  const things = new Map() // number -> element, for as long as this page is open
  const numbers = new WeakMap()
  let last = 0

  const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  const cut = (s) => (s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX - 1)}…` : s)
  const same = (a, b) => tidy(a).toLowerCase().replace(/^["“]|["”]$/g, '') === tidy(b).toLowerCase()

  function numberOf(el) {
    let n = numbers.get(el)
    if (!n) { n = ++last; numbers.set(el, n); things.set(n, new WeakRef(el)) }
    return n
  }

  function shown(el) {
    if (el.closest('[aria-hidden="true"]') && !el.matches('input,select,textarea,button,a')) return false
    return el.checkVisibility ? el.checkVisibility({ opacityProperty: false, visibilityProperty: true }) : !!el.getClientRects().length
  }

  function secret(el) {
    const auto = (el.getAttribute?.('autocomplete') || '').toLowerCase()
    if (el.type === 'password' || /\bcc-|one-time-code|password/.test(auto)) return true
    return SECRET.test([el.name, el.id, el.placeholder, el.getAttribute?.('aria-label')].filter(Boolean).join(' ').replace(/([a-z])([A-Z])/g, '$1 $2'))
  }

  function kindOf(el) {
    const tag = el.tagName
    if (tag === 'A') return el.href ? 'link' : ''
    if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button'
    if (tag === 'SELECT') return 'list'
    if (tag === 'TEXTAREA') return 'text box'
    if (tag === 'INPUT') {
      if (el.type === 'hidden') return ''
      if (el.type === 'checkbox' || el.type === 'radio') return el.type
      if (el.type === 'file') return 'file picker'
      return FIELD_TYPES.has(el.type) ? 'button' : 'text box'
    }
    if (el.isContentEditable && !el.parentElement?.isContentEditable) return 'text box'
    const role = ROLES[(el.getAttribute('role') || '').toLowerCase()]
    if (role) return role
    if (el.hasAttribute('onclick')) return 'button'
    return ''
  }

  function namedBy(el) {
    const ids = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
    const from = ids.map((id) => tidy(el.getRootNode().getElementById?.(id)?.textContent)).filter(Boolean).join(' ')
    return from || tidy(el.getAttribute('aria-label'))
  }

  /** The words a person sees on the thing, plus its hidden name when that says something else, so neither can hide the
   * other: what the owner is asked to approve is what gets pressed. */
  function labelOf(el) {
    const kind = kindOf(el)
    const field = kind === 'text box' || kind === 'list' || kind === 'checkbox' || kind === 'radio' || kind === 'file picker'
    let seen = ''
    if (field) seen = tidy(el.labels?.[0]?.innerText)
    else if (el.tagName === 'INPUT') seen = tidy(el.value || el.alt) || (el.type === 'submit' ? 'Submit' : '')
    else seen = tidy(el.innerText) || tidy([...el.querySelectorAll('img[alt], svg title')].map((i) => i.alt || i.textContent).join(' '))
    const named = namedBy(el)
    const extra = named && !seen.toLowerCase().includes(named.toLowerCase()) ? named : ''
    const both = seen && extra ? `${cut(seen)} (${cut(extra)})` : cut(seen || extra)
    const hint = both || cut(tidy(el.title || el.placeholder || el.getAttribute('placeholder') || el.getAttribute('data-placeholder')))
    if (hint) return hint
    const guess = tidy([el.name, el.id, el.getAttribute('data-testid'), el.getAttribute('data-icon'),
      el.querySelector('[data-icon]')?.getAttribute('data-icon')].filter(Boolean).join(' '))
    return `unlabelled${guess ? ` (${cut(guess)})` : ''}`
  }

  function describe(el, kind) {
    const label = `[${numberOf(el)}] ${kind} "${labelOf(el)}"`
    const off = el.disabled || el.getAttribute('aria-disabled') === 'true' ? ' (off)' : ''
    if (kind === 'text box') {
      if (secret(el)) return `${label} (private: only the owner fills this)`
      const value = tidy(el.isContentEditable ? el.innerText : el.value)
      return `${label}${value ? ` = "${value.slice(0, 300)}"` : ''}${off}`
    }
    if (kind === 'list' && el.options) {
      const options = [...el.options].map((o) => tidy(o.label)).filter(Boolean)
      return `${label} = "${tidy(el.selectedOptions[0]?.label)}" of: ${options.slice(0, 30).join(' | ')}${options.length > 30 ? ' | …' : ''}${off}`
    }
    if (kind === 'checkbox' || kind === 'radio' || kind === 'switch') {
      return `${label} ${(el.checked ?? el.getAttribute('aria-checked') === 'true') ? '(on)' : '(not on)'}${off}`
    }
    return label + off
  }

  function read() {
    const lines = []
    let line = ''
    const end = () => { const t = tidy(line); if (t) lines.push(t); line = '' }
    const inner = 'a[href],button,input,select,textarea,[role="button"],[role="link"]'
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) { line += node.data; return }
      if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (SKIP.has(node.tagName.toUpperCase()) || node.id === 'ghost-bot-mark') return
        if (!shown(node) && getComputedStyle(node).display !== 'contents') return
        const kind = kindOf(node)
        if (kind) {
          line += ` ${describe(node, kind)} `
          if (kind === 'text box' || kind === 'list' || !node.querySelector(inner)) return
        } else if (node.tagName === 'IMG' && tidy(node.alt)) { line += ` (picture: ${cut(tidy(node.alt))}) `; return }
      }
      const el = node.nodeType === Node.ELEMENT_NODE ? node : null
      const block = el && (el.tagName === 'BR' || BLOCK.test(getComputedStyle(el).display))
      if (block) end()
      if (el && /^H[1-6]$/.test(el.tagName)) line += '#'.repeat(Number(el.tagName[1])) + ' '
      const kids = el?.shadowRoot ? el.shadowRoot.childNodes : el?.tagName === 'SLOT' && el.assignedNodes().length ? el.assignedNodes() : node.childNodes
      for (const kid of kids) walk(kid)
      if (block) end()
    }
    if (document.body) walk(document.body)
    end()
    return { lines }
  }

  /** The element behind a number, or why it can't be used. The words must be the ones on the page now: a page that
   * changed under the bot, or a bot that calls "Pay now" something else, stops here. */
  function find(ref, element) {
    const el = things.get(ref)?.deref()
    if (!el?.isConnected) return { error: 'That is no longer on the page. Read the page again.' }
    if (!shown(el)) return { error: 'That is hidden right now. Read the page again.' }
    const label = labelOf(el)
    if (!same(element, label)) return { error: `[${ref}] says "${label}", not "${tidy(element)}". Pass its exact words as "element".` }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { error: `"${label}" is switched off on the page.` }
    return { el, label }
  }

  function click(ref, element) {
    const got = find(ref, element)
    if (got.error) return got
    const { el, label } = got
    if (kindOf(el) === 'file picker') return { error: 'Only the owner can pick files.' }
    el.scrollIntoView({ block: 'center', inline: 'nearest' })
    const link = el.closest('a[href]')
    if (link?.target && !/^_(self|top|parent)$/.test(link.target) && /^https?:/.test(link.href)) return { label, open: link.href }
    if (/^javascript:/i.test(link?.getAttribute('href') || '') && !link.hasAttribute('onclick')) return { error: 'That link only runs a script.' }
    const r = el.getBoundingClientRect()
    const at = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0 }
    const pointer = { ...at, pointerId: 1, pointerType: 'mouse', isPrimary: true }
    el.dispatchEvent(new PointerEvent('pointerover', pointer))
    el.dispatchEvent(new MouseEvent('mouseover', at))
    el.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }))
    el.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }))
    el.focus?.({ preventScroll: true })
    el.dispatchEvent(new PointerEvent('pointerup', pointer))
    el.dispatchEvent(new MouseEvent('mouseup', at))
    el.click()
    return { label }
  }

  function type(ref, element, text, submit) {
    const got = find(ref, element)
    if (got.error) return got
    const { el, label } = got
    if (secret(el)) return { error: `"${label}" is private (a password, card or code). Only the owner fills it.` }
    el.scrollIntoView({ block: 'center', inline: 'nearest' })
    el.focus()
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (FIELD_TYPES.has(el.type) || el.readOnly) return { error: `You can't type into "${label}".` }
      const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text) // past React's own value tracking
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    } else if (el.isContentEditable) {
      const all = document.createRange()
      all.selectNodeContents(el)
      getSelection().removeAllRanges()
      getSelection().addRange(all)
      if (text) document.execCommand('insertText', false, text)
      else document.execCommand('delete')
    } else return { error: `"${label}" is not a box you can type in.` }
    if (submit) {
      const key = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true }
      const free = el.dispatchEvent(new KeyboardEvent('keydown', key))
      if (free) el.dispatchEvent(new KeyboardEvent('keypress', key))
      if (free && el instanceof HTMLInputElement && el.form) el.form.requestSubmit()
      el.dispatchEvent(new KeyboardEvent('keyup', key))
    }
    return { label }
  }

  function choose(ref, element, text) {
    const got = find(ref, element)
    if (got.error) return got
    const { el, label } = got
    if (!(el instanceof HTMLSelectElement)) return { error: `"${label}" is not a list. Press it instead.` }
    const option = [...el.options].find((o) => same(text, o.label)) ?? [...el.options].find((o) => o.value === text)
    if (!option) return { error: `"${label}" has no "${text}".` }
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, option.value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return { label, chosen: tidy(option.label) }
  }

  function scroll(way) {
    const step = innerHeight * 0.85
    if (way === 'top') scrollTo(0, 0)
    else if (way === 'bottom') scrollTo(0, document.documentElement.scrollHeight)
    else scrollBy(0, way === 'up' ? -step : step)
    return { at: Math.round(scrollY), page_height: document.documentElement.scrollHeight }
  }

  let gone
  /** A small label so the owner sees which tab a bot is in. */
  function mark(text) {
    let box = document.getElementById('ghost-bot-mark')
    if (!box) {
      box = document.createElement('div')
      box.id = 'ghost-bot-mark'
      box.setAttribute('aria-hidden', 'true')
      box.style.cssText = 'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:8px 14px;border-radius:999px;'
        + 'background:#141414;color:#fff;font:500 13px/1.3 system-ui,sans-serif;box-shadow:0 0 0 1.5px #ff7a1a,0 6px 24px #0006;pointer-events:none'
      document.documentElement.append(box)
    }
    box.textContent = text
    clearTimeout(gone)
    gone = setTimeout(() => box.remove(), 6000)
    return null
  }

  const check = () => ({ hub: !!document.querySelector('meta[name="groove-hub"]') })
  const back = () => { setTimeout(() => history.back()); return null }
  return { read, click, type, choose, scroll, back, mark, check }
})()
