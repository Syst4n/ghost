/**
 * groovebot://island-demo?style=a|b&state=working|approval|question|done|end: shows a sample Live Activity, so the
 * island's looks can be compared without a bot running (KHA-103). Changes nothing else.
 */
import { useEffect } from 'react'
import { View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { endLive, showLive, type LiveState } from '../../modules/ghost-live'
import { useGroove } from '../lib/store'

const LINES: Record<string, string> = {
  working: 'Searching: hotels in Riga for Friday…',
  approval: 'Send the booking email to the hotel?',
  question: 'Which dates work for you, Friday or Saturday?',
  done: 'Answer ready. Tap to read it.',
}

export default function IslandDemo() {
  const { style, state } = useLocalSearchParams<{ style?: string; state?: string }>()
  useEffect(() => {
    const bot = useGroove.getState().bots.find((b) => !b.hidden)
    const kind = String(state ?? 'working')
    if (kind === 'end') void endLive(null)
    else void showLive({
      state: kind as LiveState, profile: bot?.profile ?? 'demo', name: bot?.name ?? 'Dana White', color: bot?.color ?? '#905AFB',
      line: LINES[kind] ?? LINES.working, since: Date.now(), more: 1, chat: bot?.profile ?? 'demo',
      done: kind === 'done' ? 4 : 2, total: 4, style: style === 'b' ? 'b' : 'a',
    })
    if (router.canGoBack()) router.back()
    else router.replace('/')
  }, [style, state])
  return <View />
}
