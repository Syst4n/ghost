/** The Add node menu: a search field and the step types by group, like OpenBot's. Enter adds the first match. */
import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { findKinds, type Group, type NodeKind } from '../../lib/workflows'

const GROUPS: Group[] = ['Inputs', 'Steps', 'Flow', 'Board']

export function AddNodeMenu({ onPick, onClose }: { onPick: (kind: NodeKind) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const found = useMemo(() => findKinds(query), [query])
  return (
    <>
      <div className="menu-scrim" onClick={onClose} />
      <div className="wfp-add-menu" role="dialog" aria-label="Add a step">
        <label className="wfp-add-search">
          <Search size={14} aria-hidden="true" />
          <input autoFocus value={query} placeholder="Search steps" onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { e.stopPropagation(); onClose() }  // closes the menu, not the page
              if (e.key === 'Enter' && found[0]) onPick(found[0].kind)
            }} />
        </label>
        {GROUPS.map((group) => {
          const items = found.filter((k) => k.group === group)
          return items.length ? (
            <div key={group} className="wfp-add-group">
              <span className="wfp-add-title">{group}</span>
              {items.map((k) => (
                <button key={k.kind} className="wfp-add-item" onClick={() => onPick(k.kind)}>
                  <b>{k.label}</b><small>{k.hint}</small>
                </button>
              ))}
            </div>
          ) : null
        })}
        {!found.length && <p className="wfp-note">No step matches.</p>}
      </div>
    </>
  )
}
