/**
 * The bot and model menus of the Agent, Review, LLM and Approval steps (KHA-84, Contributor 10 Dec 2026: "see the avatar
 * of the agent, and choose a model as well for each one"). A step's model is used for that step only: the bot goes
 * back to its own model when the step is done, and its own setting never changes.
 */
import { useEffect, useMemo } from 'react'
import { UserRound } from 'lucide-react'
import { Avatar } from '../Avatar'
import { useGroove } from '../../lib/store'
import { modelBrand, providerBrand, shortModelName } from '../../lib/providers'
import type { Bot } from '../../types'
import { ProviderLogo } from './ProviderLogo'
import { StepPicker, type PickOption } from './StepPicker'

export type BoardBot = Pick<Bot, 'profile' | 'name' | 'avatar' | 'color' | 'shape' | 'model'>

const DEFAULT = ''
/** A step's model is kept as "provider|model" in the menu; the step stores the two fields apart. */
const key = (provider: string, model: string) => `${provider}|${model}`

export function BotPicker({ bots, value, onPick, empty = 'Pick a bot', emptyIcon }: {
  bots: BoardBot[]; value: string; onPick: (profile: string) => void; empty?: string; emptyIcon?: boolean
}) {
  const options = useMemo<PickOption[]>(() => [
    { value: '', label: empty, icon: emptyIcon ? <UserRound size={15} /> : undefined, muted: !emptyIcon },
    ...bots.map((b) => ({ value: b.profile, label: b.name, icon: <Avatar bot={b} size={18} rest />,
      hint: b.model?.model ? shortModelName(b.model.model) : undefined })),
  ], [bots, empty, emptyIcon])
  return <StepPicker value={value} options={options} onPick={onPick} label="Bot" placeholder={empty} />
}

/** The model for one step. "Bot's own model" (or "Default model" for a step with no bot) keeps the usual one. */
export function StepModelPicker({ provider, model, bot, onPick }: {
  provider: string; model: string; bot?: BoardBot; onPick: (provider: string, model: string) => void
}) {
  const providers = useGroove((s) => s.models)
  useEffect(() => { if (!useGroove.getState().models.length) void useGroove.getState().loadModels() }, [])
  const own = bot?.model?.model
  const options = useMemo<PickOption[]>(() => {
    const first: PickOption = {
      value: DEFAULT, label: bot ? 'Bot’s own model' : 'Default model',
      icon: <ProviderLogo brand={own ? modelBrand(bot?.model?.provider, own) : undefined} />,
      hint: own ? shortModelName(own) : undefined,
    }
    const rest = providers.flatMap((p) => p.models.slice(0, 200).map((m): PickOption => ({
      value: key(p.slug, m), label: shortModelName(m), hint: m.includes('/') ? m.split('/')[0] : undefined,
      icon: <ProviderLogo brand={modelBrand(p.slug, m)} local={p.kind === 'local'} />,
      group: p.authenticated ? p.name : `${p.name} (not signed in)`,
      groupIcon: <ProviderLogo brand={providerBrand(p.slug)} local={p.kind === 'local'} size={12} />,
      muted: !p.authenticated,
    })))
    // A model saved on the step that the list no longer has (a provider signed out): still shown, so it isn't lost.
    if (model && !rest.some((o) => o.value === key(provider, model))) {
      rest.unshift({ value: key(provider, model), label: shortModelName(model), icon: <ProviderLogo brand={modelBrand(provider, model)} />,
        hint: 'not available now', muted: true })
    }
    return [first, ...rest]
  }, [providers, provider, model, bot, own])
  const value = model ? key(provider, model) : DEFAULT
  return (
    <StepPicker value={value} options={options} label="Model" search
      shown={model ? { label: shortModelName(model), icon: <ProviderLogo brand={modelBrand(provider, model)} /> } : undefined}
      onPick={(v) => {
        if (v === DEFAULT) return onPick('', '')
        const [p, ...m] = v.split('|')
        onPick(p ?? '', m.join('|'))
      }} />
  )
}
