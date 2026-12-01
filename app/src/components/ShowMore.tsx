/** Long lists show 5 rows, and "Show more" adds 5 at a time. Kept while the app runs, back to 5 after a restart. */
import { useEffect, useState } from 'react'

const SHOWN = new Map<string, number>()
export const FIRST = 5

export function useShowMore(key: string): [number, () => void, () => void] {
  const [limit, setLimit] = useState(() => SHOWN.get(key) ?? FIRST)
  useEffect(() => setLimit(SHOWN.get(key) ?? FIRST), [key])
  const more = () => setLimit((n) => { SHOWN.set(key, n + FIRST); return n + FIRST })
  const less = () => { SHOWN.set(key, FIRST); setLimit(FIRST) }
  return [limit, more, less]
}

/** "Show more" adds rows; once past the first page a "Show less" collapses back (Owner, 27 Nov 2026). */
export function ShowMore({ left, onClick, onLess }: { left: number; onClick: () => void; onLess?: () => void }) {
  if (left <= 0 && !onLess) return null
  return (
    <div className="show-row">
      {left > 0 && <button className="show-more" onClick={onClick}>Show more <span className="show-more-n">{left}</span></button>}
      {onLess && <button className="show-more" onClick={onLess}>Show less</button>}
    </div>
  )
}
