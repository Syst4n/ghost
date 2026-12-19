import { useEffect, useState } from 'react'
import { PanelRightOpen } from 'lucide-react'
import { hub } from '../lib/hub'
import { takeoverPreviewPath } from '../lib/takeover'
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

const CARD_REFRESH_MS = 2000

/**
 * A small live picture of the bot's browser in the chat, at the step where it started browsing (KHA-114, Owner 18 Dec
 * 2026). Clicking it opens the side panel. A fresh still every two seconds (no second stream next to the panel's);
 * the next picture loads under the one on show, so it never flashes empty.
 */
export function BrowserCard({ profile, botName }: { profile: string; botName: string }) {
  const working = useWorking(profile)
  const open = useBrowserOpen(profile, working)
  const inPanel = useBrowserPanel((s) => s.shown === profile)
  const [shown, setShown] = useState('')
  const [next, setNext] = useState('')
  useEffect(() => {
    if (!open || hub.demo) return
    const load = () => setNext(`${hub.media(takeoverPreviewPath(profile))}&t=${Date.now()}`)
    load()
    const timer = window.setInterval(load, CARD_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [open, profile])
  if (!open) return null
  return (
    <button type="button" className="browser-card" onClick={() => useBrowserPanel.getState().show(profile)}
      aria-label={inPanel ? `${botName}'s browser, live, shown in the panel` : `Open ${botName}'s browser next to the chat`}>
      {shown && <img src={shown} alt="" draggable={false} />}
      {next && next !== shown && <img className="browser-card-next" src={next} alt="" onLoad={() => setShown(next)} onError={() => setNext('')} />}
      {!shown && <span className="browser-card-wait">{botName}'s browser</span>}
      <span className="browser-card-badge"><i aria-hidden="true" /> Live</span>
      {!inPanel && <span className="browser-card-open"><PanelRightOpen size={13} /> Open</span>}
    </button>
  )
}
