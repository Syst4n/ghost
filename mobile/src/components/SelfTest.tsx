/** Test builds only (lib/selfTest): goes through the chats by itself, once for each test version. It sends nothing to a
 *  bot: the message and the answers are made up in the app, in an idle chat, and taken out again at the end. */
import { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import { File, Paths } from 'expo-file-system'
import { applyEvent, uid } from '@shared/lib/chat'
import type { HermesEvent } from '@shared/lib/hub'
import type { ChatState } from '@shared/types'
import { saveTrace, trace } from '../lib/chatTrace'
import { added, taken, without } from '../lib/madeUp'
import { openWhenReady } from '../lib/mainScreen'
import { PIECES, SELF_TEST, TWO_LINES, hands, onSelfTestAsked } from '../lib/selfTest'
import { useGroove } from '../lib/store'
import { hasDraft } from './Composer'

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
const awake = requireOptionalNativeModule<{ activate: (tag: string) => Promise<void>; deactivate: (tag: string) => Promise<void> }>('ExpoKeepAwake')
const mark = () => new File(Paths.document, `selftest-${SELF_TEST}.done`)
const ranBefore = () => { try { return mark().exists } catch { return false } }

/** The ids of the made-up rows, and the chat as the test left it last. */
const made = new Set<string>()
let last: ChatState | null = null
class Taken extends Error { name = 'Taken' }

const put = (key: string, chat: ChatState) => useGroove.setState({ chats: { ...useGroove.getState().chats, [key]: chat } })
/** One made-up step. Something real in the chat since the last one ends the test there. */
const change = (key: string, fn: (c: ChatState) => ChatState) => {
  const now = useGroove.getState().chats[key]
  if (!now || (last && taken(last, now))) throw new Taken()
  const next = fn(now)
  for (const id of added(now.items, next.items)) made.add(id)
  last = next
  put(key, next)
}
const event = (key: string, type: string, payload: object = {}) => change(key, (c) => applyEvent(c, { type, payload } as unknown as HermesEvent))

/** An answer as it comes in from a bot: a second of nothing, then some words at a time. */
async function answer(key: string, during?: () => Promise<void>) {
  hands.type?.(key, TWO_LINES)
  await wait(900)
  hands.type?.(key, '')
  change(key, (c) => ({ ...c, status: 'sending', thinking: true, activity: 'Thinking', sentAt: Date.now(), items: [...c.items, { id: uid('u'), kind: 'user', text: TWO_LINES, ts: Date.now() / 1000 }] }))
  trace('send')
  await wait(1000)
  event(key, 'message.start')
  await wait(1200)
  const middle = during && wait(3000).then(during)
  for (let i = 0; i < PIECES.length; i += 4) {
    event(key, 'message.delta', { text: PIECES.slice(i, i + 4).join('') })
    await wait(90)
  }
  event(key, 'message.complete')
  await middle
  await wait(3000)
}

async function run(say: (text: string) => void) {
  const step = (name: string, text: string) => { trace('step', undefined, undefined, undefined, name); say(text) }
  const state = useGroove.getState()
  // Never a chat with something unread in it: opening it would mark it as read.
  const free = state.bots.filter((b) => !b.hidden && !state.unread[b.profile] && state.chats[b.profile]?.loaded && state.chats[b.profile]?.status === 'idle' && !hasDraft(b.profile))
    .map((b) => b.profile).sort((a, b) => state.chats[b]!.items.length - state.chats[a]!.items.length)
  const [long, ...others] = free
  if (!long) { step('no-chat', 'No idle chat to test with'); return }
  const open = async (key: string, ms: number) => { useGroove.getState().openChat(key); openWhenReady(key); await wait(ms) }

  step('open', 'Opening chats')
  await open(long, 2500)
  for (const key of others.slice(0, 3)) await open(key, 1800)
  await open(long, 2000)

  for (const round of [1, 2]) {
    step(`far-up-${round}`, 'Scrolling far up')
    for (let i = 0; i < 24; i++) { hands.chat?.grab(); await hands.chat?.flick(-2600); await wait(i % 4 === 3 ? 800 : 320) }
    step(`arrow-${round}`, 'Going back down')
    hands.chat?.arrow()
    await wait(3000)
    step(`again-${round}`, 'Opening it again')
    if (others[0]) await open(others[0], 1800)
    await open(long, 2500)
  }

  if (useGroove.getState().chats[long]?.status !== 'idle') { step('busy', 'That chat is in use now'); return }
  made.clear()
  last = null
  hands.playing = true
  try {
    step('answer', 'A made-up long answer')
    await answer(long)
    step('answer-touch', 'Scrolling up during an answer')
    await answer(long, async () => { hands.chat?.grab(); await hands.chat?.flick(-400) })
  } finally {
    hands.type?.(long, '')
    const now = useGroove.getState().chats[long]
    if (now) {
      const items = without(now.items, made)
      // A real turn that started meanwhile goes on; only the made-up one is ended.
      const mine = last && !taken(last, now)
      put(long, mine || (now.liveId && made.has(now.liveId))
        ? { ...now, items, status: 'idle', thinking: false, activity: undefined, liveLine: undefined, liveId: undefined } : { ...now, items })
    }
    hands.playing = false
  }
  step('after', 'Last look')
  if (others[0]) await open(others[0], 1500)
  await open(long, 2000)
}

export function SelfTest() {
  const ready = useGroove((s) => s.startupReady && s.rosterLoaded)
  const [text, setText] = useState('')
  const running = useRef(false)
  useEffect(() => {
    if (!ready) return
    let gone = false
    const go = async () => {
      if (running.current) return
      running.current = true
      setText('This app tests itself. Please don’t touch.')
      await awake?.activate('selftest').catch(() => {})
      await wait(6000) // the chats load after the start
      if (gone) { running.current = false; return }
      trace('step', undefined, undefined, undefined, `version ${SELF_TEST}`)
      try { await run((t) => setText(`Testing: ${t}. Please don’t touch.`)) } catch (error) { trace('step', undefined, undefined, undefined, `failed: ${(error as Error).name}`) }
      trace('step', undefined, undefined, undefined, 'done')
      try { saveTrace(`chat-selftest-${SELF_TEST}.json`); mark().write('done') } catch (error) { console.warn('Self-test: not saved', error) }
      await awake?.deactivate('selftest').catch(() => {})
      setText('Test finished. You can use the app again.')
      setTimeout(() => { if (!running.current) setText('') }, 20_000)
      running.current = false
    }
    if (!ranBefore()) void go()
    const off = onSelfTestAsked(() => void go())
    return () => { gone = true; off() }
  }, [ready])
  if (!text) return null
  return <View pointerEvents="none" style={s.wrap}><Text style={s.text}>{text}</Text></View>
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', bottom: 6, left: 0, right: 0, alignItems: 'center' },
  text: { color: '#fff', backgroundColor: '#1f6feb', fontSize: 12, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' },
})
