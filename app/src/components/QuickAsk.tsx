/**
 * Ask from anywhere (Mac): the small floating box the Ask shortcut opens over any app (app/src-tauri/src/quick_ask.rs).
 * It has no hub connection of its own: Return hands the question to the main window, which sends it like a reply
 * typed into a notification; the bot's answer arrives as a notification. ⌘Return also opens that bot's chat.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { pickBot, type QuickBot } from '../lib/quickAsk'

interface QuickBots { bots: QuickBot[]; last: string | null; text: string }

export function QuickAsk() {
  const [bots, setBots] = useState<QuickBot[]>([])
  const [profile, setProfile] = useState('')
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)

  // Each opening: the bots, and text another app sent (Services > Ask Ghost Bot), which the shell keeps until now.
  const refresh = useCallback(async () => {
    setError('')
    const got = await invoke<QuickBots>('quick_ask_bots').catch(() => ({ bots: [], last: null, text: '' }))
    setText(got.text)
    setBots(got.bots)
    setProfile((current) => pickBot(got.bots, current, got.last))
    window.setTimeout(() => field.current?.focus(), 0)
  }, [])

  useEffect(() => {
    void refresh()
    const off = listen('quick-ask-open', () => void refresh())
    return () => { void off.then((unlisten) => unlisten()) }
  }, [refresh])

  const send = async (openChat: boolean) => {
    if (busy || !text.trim() || !profile) return
    setBusy(true)
    try {
      await invoke('quick_ask_send', { profile, text, openChat })
      setText('')
      setError('')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); void invoke('quick_ask_hide') }
    else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(e.metaKey) }
  }

  const name = bots.find((b) => b.profile === profile)?.name
  return (
    <div className="quick-ask" onKeyDown={onKey} data-tauri-drag-region>
      {bots.length ? (
        <>
          <div className="quick-ask-head" data-tauri-drag-region>
            <span className="quick-ask-title" data-tauri-drag-region>Ask</span>
            <select className="quick-ask-bot" value={profile} onChange={(e) => setProfile(e.target.value)} aria-label="Bot to ask">
              {bots.map((b) => <option key={b.profile} value={b.profile}>{b.name}</option>)}
            </select>
          </div>
          <textarea ref={field} className="quick-ask-field" value={text} rows={3} autoFocus disabled={busy}
            placeholder={name ? `Ask ${name}…` : 'Ask…'} aria-label="Your question"
            onChange={(e) => setText(e.target.value)} />
          <div className="quick-ask-foot">
            {error ? <span className="quick-ask-error" role="alert">{error}</span>
              : <span>Return sends · ⌘Return sends and opens the chat · Esc closes</span>}
          </div>
        </>
      ) : (
        <div className="quick-ask-empty">Open Ghost Bot once so the Ask box knows your bots. <kbd>Esc</kbd> closes this.</div>
      )}
    </div>
  )
}
