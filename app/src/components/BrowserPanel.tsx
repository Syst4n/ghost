import { useEffect } from 'react'
import { useGroove } from '../lib/store'
import { profileOf } from '../lib/threads'
import { useBrowserOpen, useBrowserPanel, useRunResets } from '../lib/browserPanel'
import { TakeoverView } from './Takeover'

/** Is any chat of this bot (its main chat or a thread) in the middle of a turn? */
function useWorking(profile: string): boolean {
  return useGroove((s) => !!profile && Object.entries(s.chats).some(([key, c]) =>
    profileOf(key) === profile && c.status !== 'idle' && c.status !== 'opening'))
}

/**
 * The Mac's live browser panel next to the chat (KHA-114). It opens by itself when the bot you're chatting with starts
 * using its browser, follows the page the bot is on, and offers Take over. Closing it keeps it closed for the rest of
 * that run (Watch on the status line opens it again). Only the bot's own browser shows here: links in chat still
 * open in your normal browser.
 */
export function BrowserDock() {
  const active = useGroove((s) => s.active)
  const bot = useGroove((s) => s.bots.find((b) => b.profile === active))
  const working = useWorking(active)
  const { shown, shut, show, close, hide } = useBrowserPanel()
  // Look while the bot works, and while the panel is up (to notice the browser closing after the run).
  const open = useBrowserOpen(active, working || shown === active)
  useRunResets(active, working)

  useEffect(() => {
    if (shown && shown !== active) hide()
  }, [active, shown, hide])
  useEffect(() => {
    if (working && open && !shut[active] && shown !== active) show(active)
  }, [working, open, shut, active, shown, show])
  // The bot closed its browser after the run: the panel goes away a moment later.
  useEffect(() => {
    if (shown !== active || open || working) return
    const t = window.setTimeout(hide, CLOSE_AFTER_MS)
    return () => window.clearTimeout(t)
  }, [shown, active, open, working, hide])

  if (!bot || shown !== active) return null
  return (
    <div className="browser-slot">
      <TakeoverView key={active} variant="panel" profile={active} botName={bot.name} fromCard={false} watchOnly onClose={close} />
    </div>
  )
}

const CLOSE_AFTER_MS = 4000
