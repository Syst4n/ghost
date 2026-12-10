/** The Image and Video steps' settings (KHA-69): which model, what to make, its shape and length. The models are the
 *  ones Hermes can reach (ChatGPT sign-in, OpenRouter, xAI ...); one without a key shows as "needs a key". */
import { useEffect, useMemo, useState } from 'react'
import { Timer } from 'lucide-react'
import { hub } from '../../lib/hub'
import type { WfNode } from '../../lib/workflows'
import { modelBrand, providerBrand } from '../../lib/providers'
import { ProviderLogo } from './ProviderLogo'
import { StepPicker, type PickOption } from './StepPicker'

interface MediaModel { id: string; name: string }
interface MediaProvider { id: string; name: string; ready: boolean; models: MediaModel[] }
type Catalog = { image: MediaProvider[]; video: MediaProvider[] }

// Read again after a minute, so a key Owner just added shows its models without restarting the app.
const CATALOG_MS = 60_000
let catalog: { at: number; data: Promise<Catalog> } | undefined
const loadCatalog = () => {
  if (!catalog || Date.now() - catalog.at > CATALOG_MS) {
    const data = hub.rest<Catalog>('/api/workflows/media-models').catch((e) => { catalog = undefined; throw e })
    catalog = { at: Date.now(), data }
  }
  return catalog.data
}

const ASPECTS = ['1:1', '16:9', '9:16', '4:3', '3:4']
const SECONDS = ['4', '5', '6', '8', '10']

/** A little box in the shape of an aspect ratio, for the Shape menu. */
function ShapeGlyph({ aspect }: { aspect: string }) {
  const [w, h] = aspect.split(':').map(Number)
  const big = Math.max(w || 1, h || 1)
  return <span className="wfp-shape" style={{ width: Math.round(14 * (w || 1) / big), height: Math.round(14 * (h || 1) / big) }} aria-hidden />
}

const ASPECT_OPTIONS: PickOption[] = ASPECTS.map((a) => ({ value: a, label: a, icon: <ShapeGlyph aspect={a} />,
  hint: a === '1:1' ? 'Square' : a === '16:9' ? 'Wide' : a === '9:16' ? 'Tall, for phones' : a === '4:3' ? 'Landscape' : 'Portrait' }))
const SECOND_OPTIONS: PickOption[] = SECONDS.map((s) => ({ value: s, label: `${s} seconds`, icon: <Timer size={14} /> }))

export function MediaFields({ node, onField, onFields }: {
  node: WfNode; onField: (id: string, key: string, value: string) => void; onFields: (id: string, patch: Record<string, string>) => void
}) {
  const kind = node.kind === 'video' ? 'video' : 'image'
  const [providers, setProviders] = useState<MediaProvider[]>()
  const [error, setError] = useState<string>()
  const f = node.fields
  useEffect(() => {
    loadCatalog().then((c) => setProviders(c[kind])).catch((e: Error) => setError(e.message))
  }, [kind])
  const chosen = providers?.find((p) => p.id === f.provider) ?? providers?.find((p) => p.ready)
  const providerOptions = useMemo<PickOption[]>(() => (providers ?? []).map((p) => ({
    value: p.id, label: p.name, icon: <ProviderLogo brand={providerBrand(p.id) ?? providerBrand(p.name)} />,
    hint: p.ready ? `${p.models.length || 1} model${p.models.length === 1 ? '' : 's'}` : 'Needs a key', muted: !p.ready,
  })), [providers])
  const versionOptions = useMemo<PickOption[]>(() => chosen ? [
    { value: '', label: 'Default', icon: <ProviderLogo brand={providerBrand(chosen.id) ?? providerBrand(chosen.name)} />, hint: 'The provider\u2019s pick' },
    ...chosen.models.map((m) => ({ value: m.id, label: m.name, icon: <ProviderLogo brand={modelBrand(chosen.id, m.id) ?? providerBrand(chosen.name)} /> })),
  ] : [], [chosen])
  return (
    <>
      <label className="wfp-field"><span>Model</span>
        <StepPicker value={f.provider || chosen?.id || ''} options={providerOptions} disabled={!providers} label="Model"
          placeholder={error ? 'Unavailable' : providers ? 'Pick a model' : 'Loading\u2026'}
          onPick={(v) => onFields(node.id, { provider: v, model: '' })} />
      </label>
      {chosen && chosen.models.length > 0 && <label className="wfp-field"><span>Version</span>
        <StepPicker value={f.model ?? ''} options={versionOptions} label="Version" onPick={(v) => onField(node.id, 'model', v)} />
      </label>}
      <textarea className="wfp-input nodrag" rows={3} maxLength={4000} value={f.prompt ?? ''} onChange={(e) => onField(node.id, 'prompt', e.target.value)}
        placeholder={kind === 'image' ? 'What to draw. {{input}} is the text before it; pictures before it are the starting point.'
          : 'What happens in the clip. {{input}} is the text before it; a picture before it is the first frame.'} />
      <label className="wfp-field"><span>Shape</span>
        <StepPicker value={f.aspect || (kind === 'video' ? '16:9' : '1:1')} options={ASPECT_OPTIONS} label="Shape" onPick={(v) => onField(node.id, 'aspect', v)} />
      </label>
      {kind === 'video' && <label className="wfp-field"><span>Length</span>
        <StepPicker value={f.duration || '5'} options={SECOND_OPTIONS} label="Length" onPick={(v) => onField(node.id, 'duration', v)} />
      </label>}
      {chosen && !chosen.ready && <p className="wfp-error">{chosen.name} needs its key before this step can run.</p>}
      {error && <p className="wfp-error">{error}</p>}
    </>
  )
}
