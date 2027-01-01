/** Settings > You > About you: the short facts every bot has in front of it, then the page about you in parts (lib/ownerAbout.ts). */
import { useEffect, useState } from 'react'
import { ChevronRight, Plus, Trash2 } from 'lucide-react'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { ask } from '../lib/ask'
import { doubledFacts, joinAbout, loadAbout, saveAbout, splitAbout, type AboutPart, type OwnerAbout } from '../lib/ownerAbout'
import { keepRead, keptRead, read } from '../lib/settingsReads'
import { LineList } from './LineList'

const kept = (): OwnerAbout | null => {
  const p = keptRead<{ text?: string; max?: number }>('/api/owner-profile'), f = keptRead<{ facts?: string[] }>('/api/owner-facts')
  return p && f ? { ...splitAbout(p.text ?? ''), facts: f.facts ?? [], max: p.max || 40000 } : null
}
const rest = <T,>(path: string, body?: unknown) => (body ? hub.rest<T>(path, body) : read<T>(path))

export function AboutYou() {
  const [about, setAbout] = useState<OwnerAbout | null>(kept)
  const [parts, setParts] = useState<AboutPart[]>(() => about?.parts ?? [])
  const [facts, setFacts] = useState<string[]>(() => about?.facts ?? [])
  const [open, setOpen] = useState(-1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const take = (a: OwnerAbout) => { setAbout(a); setParts(a.parts); setFacts(a.facts) }
  // Nothing is editable until both halves are read, so a failed read can't be saved over them.
  const load = () => { setError(''); loadAbout(rest).then((a) => { if (!about) take(a) }, (e: Error) => setError(e.message)) }
  useEffect(load, [])
  const changed = !!about && (joinAbout(about.head, parts) !== joinAbout(about.head, about.parts) || facts.join('\n') !== about.facts.join('\n'))
  const length = joinAbout(about?.head ?? '', parts).length
  const save = async () => {
    if (!about) return
    setBusy(true)
    try {
      const next = await saveAbout(hub.rest.bind(hub), about, parts, facts.filter((f) => f.trim()))
      keepRead('/api/owner-profile', { text: joinAbout(next.head, next.parts), max: next.max })
      keepRead('/api/owner-facts', { facts: next.facts })
      take(next)
      useGroove.getState().say('Saved. Every bot uses it from its next message.')
    } catch (e) {
      useGroove.getState().say(`Not saved: ${(e as Error).message}`)
    } finally { setBusy(false) }
  }
  const remove = async (i: number) => {
    if (parts[i]!.text.trim() && !await ask(`Remove “${parts[i]!.title || 'this part'}”? It goes when you save.`, { confirm: 'Remove', danger: true })) return
    setParts(parts.filter((_, k) => k !== i))
    setOpen(-1)
  }
  if (!about) return <div className="tile-desc">{error || 'Loading…'} {error && <button className="pill-btn sm" onClick={load}>Try again</button>}</div>
  return (
    <div className="about-you">
      <h3>In front of every bot</h3>
      <p className="page-note-line">Short facts each bot sees with every message. Keep it to what matters in most chats. A bot adds a line when you tell it about yourself.</p>
      <LineList lines={facts} onChange={setFacts} label="Facts about you" placeholder="I work from home." marks={doubledFacts(facts, parts)} mark="Looks doubled: this is already said elsewhere." disabled={busy} />
      <h3>Your page</h3>
      <p className="page-note-line">The longer story. Every bot can read it.</p>
      <div className="card card-list about-parts">
        {parts.map((p, i) => (
          <div key={i}>
            <button type="button" className="about-part" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}>
              <ChevronRight size={16} className={open === i ? 'open' : ''} />
              <span><strong>{p.title || 'Start of the page'}</strong>{open !== i && <small>{p.text.replace(/^[#\-\s]+/gm, '').split('\n')[0] || 'Empty'}</small>}</span>
            </button>
            {open === i && <div className="about-edit">
              <input className="field" value={p.title} disabled={busy} aria-label="Title" placeholder="Title" onChange={(e) => setParts(parts.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} />
              <textarea className="field" value={p.text} disabled={busy} aria-label={p.title || 'Text'} placeholder="One thing per line." onChange={(e) => setParts(parts.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} />
              <button type="button" className="pill-btn sm" onClick={() => void remove(i)}><Trash2 size={13} /> Remove part</button>
            </div>}
          </div>
        ))}
        <button type="button" className="line-add" onClick={() => { setParts([...parts, { title: '', text: '' }]); setOpen(parts.length) }}><Plus size={15} /> Add a part</button>
      </div>
      <div className={`save-bar${changed ? ' on' : ''}`}>
        <span>{length > about.max ? `Too long by ${(length - about.max).toLocaleString()} characters` : changed ? 'Not saved yet' : 'Saved'}</span>
        {changed && <button className="pill-btn" disabled={busy} onClick={() => take(about)}>Undo</button>}
        <button className="pill-btn primary" disabled={busy || !changed || length > about.max} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  )
}
