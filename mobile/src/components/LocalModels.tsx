/** Local models in the PC's GPU memory, and a button to free the GPU now (for a game, say).
 *  The next message to a local bot loads its model again. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, Text } from 'react-native'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { useGroove } from '../lib/store'
import { Card, Label, Row } from './Grouped'
import { useColors } from '../theme'

interface LocalModelRow { name: string; sizeVram: number; expiresAt?: string | null; busy: string[] }

function until(iso?: string | null): string {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t) || t - Date.now() > 24 * 3600e3) return 'Loaded'
  const min = Math.max(0, Math.round((t - Date.now()) / 60000))
  return min ? `Frees in ${min} min` : 'Freeing'
}

export function LocalModels() {
  const colors = useColors()
  const bots = useGroove((s) => s.bots)
  const [rows, setRows] = useState<LocalModelRow[] | null>(null)
  const [hold, setHold] = useState('30m')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const load = () => hub.rest<{ loaded: LocalModelRow[]; hold: string }>('/api/local-models')
    .then((r) => { setRows(r.loaded ?? []); setHold(r.hold || '30m') }).catch(() => setRows([]))
  useEffect(() => { void load(); const t = setInterval(load, 15000); return () => clearInterval(t) }, [])
  const nameOf = (p: string) => bots.find((b) => b.profile === p)?.name ?? p
  const free = async () => {
    setBusy(true)
    try {
      const r = await hub.rest<{ unloaded: string[]; busy: string[] }>('/api/local-models/unload', {})
      haptic('success')
      setNote(r.busy.length ? `Still answering, left loaded: ${r.busy.join(', ')}.` : 'GPU freed. The next message loads the model again.')
      await load()
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Label>Local models</Label>
      <Card>
        {rows === null ? <Row title="Checking the GPU…" right={<ActivityIndicator size="small" color={colors.text3} />} /> : null}
        {rows?.length === 0 ? <Row title="Nothing loaded" subtitle="The GPU is free." /> : null}
        {(rows ?? []).map((r) => (
          <Row key={r.name} title={r.name} subtitle={`${(r.sizeVram / 1024 ** 3).toFixed(1)} GB on the GPU`}
            value={r.busy.length ? `Answering for ${r.busy.map(nameOf).join(', ')}` : until(r.expiresAt)} />
        ))}
        {rows?.length ? (
          <Row title={busy ? 'Freeing the GPU…' : 'Free GPU now'} chevron={false} onPress={busy ? undefined : () => void free()}
            right={busy ? <ActivityIndicator size="small" color={colors.text3} /> : null} />
        ) : null}
      </Card>
      <Text style={{ color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 16, marginTop: 6 }}>
        {note || `A local model loads on the first message and frees the GPU ${hold.replace('m', ' minutes')} after its last use. Only one big model runs at a time.`}
      </Text>
    </>
  )
}
