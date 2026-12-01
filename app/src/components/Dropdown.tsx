/** A pill that shows the current choice and opens a small menu (instead of the system dropdown). */
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Check, ChevronDown } from 'lucide-react'

export function Dropdown<T extends string>({ value, options, onChange, label, disabled }: {
  value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; label: string; disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value)
  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', key) }
  }, [open])
  return (
    <div className="dropdown" ref={wrap}>
      <button type="button" className="dropdown-btn" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => setOpen(!open)}>
        <span>{current?.label ?? value}</span>
        <ChevronDown size={14} className="dropdown-chev" />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="menu dropdown-menu" role="listbox" aria-label={label}
            initial={{ opacity: 0, y: -4, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.12, ease: [0.2, 0, 0, 1] }}>
            {options.map((o) => (
              <button key={o.value} type="button" role="option" aria-selected={o.value === value} className={`menu-item${o.value === value ? ' on' : ''}`}
                onClick={() => { setOpen(false); if (o.value !== value) onChange(o.value) }}>
                <span className="dropdown-label">{o.label}</span>
                {o.value === value && <Check size={15} className="dropdown-check" />}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
