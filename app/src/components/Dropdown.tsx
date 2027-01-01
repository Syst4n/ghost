/** A pill that shows the current choice and opens a small menu (instead of the system dropdown). The menu is drawn over the
 *  whole window and kept inside it: in a side panel or a Settings page it was cut off at the edge (1 Jan 2027). */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { Check, ChevronDown } from 'lucide-react'

export function Dropdown<T extends string>({ value, options, onChange, label, disabled }: {
  value: T; options: { value: T; label: string; hint?: string }[]; onChange: (value: T) => void; label: string; disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' })
  const current = options.find((o) => o.value === value)
  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node)) setOpen(false) }
    // Escape closes the menu only, not the window it is in.
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); wrap.current?.querySelector('button')?.focus() } }
    const moved = (event: Event) => { if (!menu.current?.contains(event.target as Node)) setOpen(false) }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', key, true)
    window.addEventListener('scroll', moved, true)
    window.addEventListener('resize', moved)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('scroll', moved, true)
      window.removeEventListener('resize', moved)
    }
  }, [open])
  useLayoutEffect(() => {
    const at = wrap.current?.getBoundingClientRect()
    const box = menu.current
    if (!open || !at || !box) return
    const gap = 8
    const width = Math.min(Math.max(box.scrollWidth, at.width), window.innerWidth - 2 * gap)
    const below = window.innerHeight - at.bottom - gap * 2
    const above = at.top - gap * 2
    const up = below < Math.min(box.scrollHeight, 220) && above > below
    setPlace({
      left: Math.max(gap, Math.min(at.right - width, window.innerWidth - width - gap)),
      maxHeight: Math.min(up ? above : below, 380),
      ...(up ? { bottom: window.innerHeight - at.top + 6 } : { top: at.bottom + 6 }),
    })
  }, [open])
  return (
    <div className="dropdown" ref={wrap}>
      <button type="button" className="dropdown-btn" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => setOpen(!open)}>
        <span>{current?.label ?? value}</span>
        <ChevronDown size={14} className="dropdown-chev" />
      </button>
      {createPortal(<AnimatePresence>
        {open && (
          <motion.div ref={menu} style={place} className="menu dropdown-menu" role="listbox" aria-label={label}
            initial={{ opacity: 0, y: -4, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.12, ease: [0.2, 0, 0, 1] }}>
            {options.map((o) => (
              <button key={o.value} type="button" role="option" aria-selected={o.value === value} className={`menu-item${o.value === value ? ' on' : ''}`}
                onClick={() => { setOpen(false); if (o.value !== value) onChange(o.value) }}>
                <span className="dropdown-label">{o.label}{o.hint && <small>{o.hint}</small>}</span>
                {o.value === value && <Check size={15} className="dropdown-check" />}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>, document.body)}
    </div>
  )
}
