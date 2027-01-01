/** Two safe restarts on the PC, from the iPhone (Settings > This PC). Twin of the PC's components/RestartCard.tsx. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert } from 'react-native'
import { RESTARTS, afterReconnect, restartBusy, type RestartStatus, type RestartWhat } from '@shared/lib/restart'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { useColors } from '../theme'
import { Card, Label, Row } from './Grouped'

export function RestartCard() {
  const colors = useColors()
  const conn = useGroove((s) => s.conn)
  const [status, setStatus] = useState<RestartStatus | null>(null)
  const last = useRef<RestartStatus | null>(null)
  const take = useCallback((now: RestartStatus) => { last.current = afterReconnect(last.current, now); setStatus(last.current) }, [])
  useEffect(() => {
    if (conn === 'open' || conn === 'demo') hub.rest<RestartStatus>('/api/restart').then(take, () => {})
    return hub.on((msg) => { if (msg.type === 'restart') take({ ...msg, started: last.current?.started } as RestartStatus) })
  }, [conn, take])
  const busy = restartBusy(status)
  const send = (body: { what: RestartWhat } | { cancel: true }) =>
    hub.rest<RestartStatus>('/api/restart', body).then(take, (e: Error) => Alert.alert('Not restarted', e.message))
  return (
    <>
      <Label>Restart</Label>
      <Card>
        {RESTARTS.map((r) => {
          const mine = status?.what === r.what
          const waiting = mine && status?.state === 'waiting'
          return <Row key={r.what} title={waiting ? 'Cancel the restart' : r.title} subtitle={(mine && status?.message) || r.hint} chevron={false}
            right={mine && busy ? <ActivityIndicator color={colors.text3} /> : undefined}
            onPress={waiting ? () => void send({ cancel: true }) : busy ? undefined : () => void send({ what: r.what })} />
        })}
      </Card>
    </>
  )
}
