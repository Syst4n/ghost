/**
 * The step cards' menus (KHA-84): a button that shows the choice with its icon (a bot's avatar, a provider's logo),
 * and a menu at the button with the options, grouped, with a filter when there are many. Drawn on the page, not on the
 * board, so it stays sharp and full size at any zoom and is never covered by another step.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search } from 'lucide-react'

export interface PickOption { value: string; label: string; icon?: ReactNode; hint?: string; group?: string; groupIcon?: ReactNode; muted?: boolean }

interface Props {
  value: string
  options: PickOption[]
  onPick: (value: string) => void
  /** What the button shows when nothing matches `value`. */
  placeholder?: string
  /** The button's text when it should differ from the option's label (a short model name). */
  shown?: { label: string; icon?: ReactNode }
  label?: string
  disabled?: boolean
  /** Show a filter field (on by default past 10 options). */
  search?: boolean
  className?: string
}

const MENU_W = 260
const MENU_MAX_H = 340

export function StepPicker({ value, options, onPick, placeholder = 'Choose', shown, label, disabled, search, className = '' }: Props) {
  const btn = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ left: number; top: number; up: boolean }>()
  const [query, setQuery] = useState('')
  const current = options.find((o) => o.value === value)
  const filtering = search ?? options.length > 10
  const shownOptions = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? options.filter((o) => `${o.label} ${o.group ?? ''} ${o.hint ?? ''}`.toLowerCase().includes(q)) : options
  }, [options, query])

  const open = () => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const up = r.bottom + MENU_MAX_H + 12 > window.innerHeight && r.top > window.innerHeight - r.bottom
    setAt({ left: Math.min(Math.max(8, r.left), window.innerWidth - MENU_W - 8), top: up ? r.top - 6 : r.bottom + 6, up })
    setQuery('')
  }
  const close = () => setAt(undefined)

  useEffect(() => {
    if (!at) return
    const away = (e: Event) => { if (!(e.target instanceof Element) || !e.target.closest('.wfp-pick-menu, .wfp-pick')) close() }
    const wheel = (e: Event) => { if (!(e.target instanceof Element) || !e.target.closest('.wfp-pick-menu')) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('wheel', wheel, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('wheel', wheel, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('resize', close)
    }
  }, [at])

  const choose = (v: string) => { close(); if (v !== value) onPick(v) }
  const face = shown ?? (current ? { label: current.label, icon: current.icon } : undefined)
  let lastGroup: string | undefined
  return (
    <>
      <button ref={btn} type="button" className={`wfp-pick nodrag${at ? ' open' : ''} ${className}`} disabled={disabled}
        aria-haspopup="listbox" aria-expanded={!!at} aria-label={label}
        onPointerDown={(e) => e.stopPropagation()} onClick={() => (at ? close() : open())}>
        {face?.icon && <span className="wfp-pick-icon">{face.icon}</span>}
        <span className={`wfp-pick-label${face ? '' : ' empty'}`}>{face?.label ?? placeholder}</span>
        <ChevronDown size={13} className="wfp-pick-chev" aria-hidden />
      </button>
      {at && createPortal(
        <Menu at={at}>
          {filtering && <label className="wfp-pick-search">
            <Search size={13} aria-hidden />
            <input autoFocus value={query} placeholder="Search" onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && shownOptions[0]) choose(shownOptions[0].value) }} />
          </label>}
          <div className="wfp-pick-scroll" role="listbox">
            {shownOptions.map((o) => {
              const head = o.group && o.group !== lastGroup ? o : undefined
              lastGroup = o.group
              return (
                <Fragment key={`${o.group ?? ''}:${o.value}`}>
                  {head && <div className="wfp-pick-group">{head.groupIcon}<span>{head.group}</span></div>}
                  <button type="button" role="option" aria-selected={o.value === value}
                    className={`wfp-pick-item${o.value === value ? ' on' : ''}${o.muted ? ' muted' : ''}`} onClick={() => choose(o.value)}>
                    {o.icon && <span className="wfp-pick-icon">{o.icon}</span>}
                    <span className="wfp-pick-text"><span>{o.label}</span>{o.hint && <small>{o.hint}</small>}</span>
                    {o.value === value && <Check size={13} className="wfp-pick-check" aria-hidden />}
                  </button>
                </Fragment>
              )
            })}
            {!shownOptions.length && <p className="wfp-pick-empty">Nothing matches.</p>}
          </div>
        </Menu>, document.body)}
    </>
  )
}

/** The floating list; flips above the button when there is no room below. */
function Menu({ at, children }: { at: { left: number; top: number; up: boolean }; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(at.top)
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0
    setTop(at.up ? Math.max(8, at.top - h) : Math.min(at.top, window.innerHeight - h - 8))
  }, [at])
  return (
    <div ref={box} className="wfp-pick-menu" style={{ left: at.left, top, width: MENU_W, maxHeight: MENU_MAX_H }}
      onContextMenu={(e) => e.preventDefault()}>{children}</div>
  )
}
