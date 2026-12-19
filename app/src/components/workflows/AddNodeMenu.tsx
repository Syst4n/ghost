/** The Add node menu: a search field and the step types by group, like OpenBot's. Enter adds the first match. */
import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { findKinds, type Group, type NodeKind } from '../../lib/workflows'
import { ICONS } from './WorkflowNodeCard'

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
                <button key={k.kind} className={`wfp-add-item kind-${k.kind}`} onClick={() => onPick(k.kind)}>
                  <AddIcon kind={k.kind} />
                  <span><b>{k.label}</b><small>{k.hint}</small></span>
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

/** The step's icon on a tile in its own colour, as on the board (KHA-84). */
function AddIcon({ kind }: { kind: NodeKind }) {
  const Icon = ICONS[kind]
  return <span className="wfp-node-icon wfp-add-icon" aria-hidden="true"><Icon size={15} /></span>
}
