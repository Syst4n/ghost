/**
 * "Ask Ghost Bot" from Siri or Shortcuts (native/GhostShortcuts.swift) lands here as
 * groovebot://ask?profile=…&text=…&id=…: close any open sheet, open that bot's chat and send the question once the
 * PC is connected.
 */
import { useEffect } from 'react'
import { View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useGroove } from '../lib/store'
import { firstTime } from '../lib/extensions'

/** How long a question from Siri waits for the PC before it's dropped into the composer instead. */
const CONNECT_WAIT_MS = 30_000

function sendWhenConnected(profile: string, text: string) {
  const store = useGroove.getState()
  if (store.conn === 'open') return store.send(profile, text)
  let done = false
  const finish = (send: boolean) => {
    if (done) return
    done = true
    unsubscribe()
    clearTimeout(timer)
    // Not connected in time: leave the question in the composer so it isn't lost.
    if (send) useGroove.getState().send(profile, text)
    else useGroove.getState().shareTo(profile, [], text)
  }
  const unsubscribe = useGroove.subscribe((s) => { if (s.conn === 'open') finish(true) })
  const timer = setTimeout(() => finish(false), CONNECT_WAIT_MS)
}

export default function Ask() {
  const { profile, text, id } = useLocalSearchParams<{ profile?: string; text?: string; id?: string }>()
  useEffect(() => {
    const bot = profile ? String(profile) : ''
    const question = String(text ?? '').trim().slice(0, 4000)
    const fresh = firstTime(id ? String(id) : undefined)
    if (router.canDismiss()) router.dismissAll()
    else router.replace('/')
    if (!bot || !fresh) return
    setTimeout(() => {
      useGroove.getState().openChat(bot)
      router.push({ pathname: '/chat/[profile]', params: { profile: bot } })
      if (question) sendWhenConnected(bot, question)
    }, 350)
  }, [profile, text, id])
  return <View />
}
