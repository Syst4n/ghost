/** Short lines you can edit, remove and add, one box for each: instructions for every bot, facts about you (1 Jan 2027: a wall of text hid old lines). */
import { useEffect, useRef } from 'react'
import { Plus, X } from 'lucide-react'

export function LineList({ lines, onChange, label, placeholder, marks = [], mark = '', disabled = false }: {
  lines: string[]; onChange: (lines: string[]) => void; label: string; placeholder: string; marks?: number[]; mark?: string; disabled?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const fresh = useRef(false)
  useEffect(() => {
    if (!fresh.current) return
    fresh.current = false
    const all = box.current?.querySelectorAll('textarea')
    all?.[all.length - 1]?.focus()
  }, [lines.length])
  const add = () => { fresh.current = true; onChange([...lines, '']) }
  return (
    <div className="line-list card" ref={box} role="group" aria-label={label}>
      {lines.map((line, i) => (
        <div key={i} className="line-row">
          <div>
            <textarea rows={1} value={line} disabled={disabled} placeholder={placeholder} aria-label={`${label}, line ${i + 1}`}
              onChange={(e) => onChange(lines.map((l, k) => (k === i ? e.target.value.replace(/\n/g, ' ') : l)))}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
            {marks.includes(i) && <small>{mark}</small>}
          </div>
          <button type="button" className="icon-btn ghost sm" disabled={disabled} aria-label={`Remove line ${i + 1}`} title="Remove" onClick={() => onChange(lines.filter((_, k) => k !== i))}><X size={14} /></button>
        </div>
      ))}
      <button type="button" className="line-add" disabled={disabled} onClick={add}><Plus size={15} /> Add a line</button>
    </div>
  )
}
