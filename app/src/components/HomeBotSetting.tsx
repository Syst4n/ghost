/**
 * Settings > Profile > Opens first (Owner, 8 Dec 2026: "choose which chat bot the Bot page in the dock opens, the bot
 * that opens when we first open the app, on the phone or on the PC"). One choice kept on the hub (`/api/home-bot`), so
 * the PC app's first chat and the iPhone's Home and dock button agree. Automatic = the main bot as before (the PC then
 * reopens the chat it had open last). The iPhone twin is mobile/src/components/HomeBotSetting.tsx.
 */
import { useState } from 'react'
import { homeBot, pickedHomeBot } from '../lib/home'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'

export function HomeBotSetting() {
  const bots = useGroove((s) => s.bots)
  const loadRoster = useGroove((s) => s.loadRoster)
  const say = useGroove((s) => s.say)
  const visible = bots.filter((b) => !b.hidden)
  const saved = pickedHomeBot(visible)?.profile ?? ''
  // Shows the choice at once; the hub's roster then brings it back to every app.
  const [chosen, setChosen] = useState<string>()
  const automatic = homeBot(visible.map((b) => ({ ...b, home: false })))

  const pick = async (profile: string) => {
    setChosen(profile)
    try {
      await hub.rest('/api/home-bot', { profile })
      await loadRoster()
    } catch (e) {
      say(`Not saved: ${(e as Error).message}`)
    } finally {
      setChosen(undefined)
    }
  }

  if (!visible.length) return null
  return (
    <label className="form-row" data-setting="home-bot">
      <span className="label" title="The chat this app opens with, and the bot on the iPhone's Home and dock">Opens first</span>
      <select className="field" value={chosen ?? saved} onChange={(e) => void pick(e.target.value)}>
        <option value="">Automatic{automatic ? ` (${automatic.name})` : ''}</option>
        {visible.map((b) => <option key={b.profile} value={b.profile}>{b.name}</option>)}
      </select>
    </label>
  )
}
