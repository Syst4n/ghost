/** Copying a selection that runs over two or more chat messages writes who said each one, the way a chat log
 *  reads ("Sam: ...", "Atlas: ..."). Each message row carries its speaker in `data-who`: the owner's name from
 *  Settings for their own messages, the bot's (or teammate's) name for the rest. A selection inside one message
 *  copies as before. Only the bubbles' text is copied, not times, step counts or buttons. */

const ROW = '.msg[data-who]'
const TEXT = '.bubble'

function textOf(range: Range): string {
  // innerText keeps the line breaks between paragraphs and list items; it needs the copy to be in the page.
  const box = document.createElement('div')
  box.style.cssText = 'position:fixed;left:-99999px;top:0;white-space:pre-wrap;'
  box.appendChild(range.cloneContents())
  document.body.appendChild(box)
  const text = box.innerText
  box.remove()
  return text.replace(/\n{3,}/g, '\n\n').trim()
}

/** The selected part of one element, or null when the selection doesn't reach it. */
function part(range: Range, el: Element): Range | null {
  if (!range.intersectsNode(el)) return null
  const sub = document.createRange()
  sub.selectNodeContents(el)
  if (range.compareBoundaryPoints(Range.START_TO_START, sub) > 0) sub.setStart(range.startContainer, range.startOffset)
  if (range.compareBoundaryPoints(Range.END_TO_END, sub) < 0) sub.setEnd(range.endContainer, range.endOffset)
  return sub.collapsed ? null : sub
}

/** "Name: text" lines for a selection over several messages; null when it covers fewer than two. */
export function labelledCopy(range: Range, root: ParentNode = document): string | null {
  const rows = [...root.querySelectorAll<HTMLElement>(ROW)].filter((row) => range.intersectsNode(row))
  const said: { who: string; text: string }[] = []
  for (const row of rows) {
    const text = [...row.querySelectorAll(TEXT)]
      .map((bubble) => part(range, bubble))
      .filter((r): r is Range => r !== null)
      .map(textOf)
      .filter(Boolean)
      .join('\n\n')
    if (!text) continue
    const who = row.dataset.who || 'Unknown'
    const last = said[said.length - 1]
    if (last && last.who === who) last.text += `\n\n${text}`  // one speaker's split bubbles stay one entry
    else said.push({ who, text })
  }
  if (said.length < 2) return null
  return said.map((s) => `${s.who}: ${s.text}`).join('\n\n')
}

let installed = false

export function installLabelledCopy(): void {
  if (installed) return
  installed = true
  document.addEventListener('copy', (event) => {
    const sel = document.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount || !event.clipboardData) return
    const text = labelledCopy(sel.getRangeAt(0))
    if (text === null) return
    event.clipboardData.setData('text/plain', text)
    event.preventDefault()
  })
}
