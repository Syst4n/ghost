import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { hub, isTauri, computerWord } from '../lib/hub'
import { openExternal } from '../lib/open'
import { Dialog } from './NewBotDialog'

export type Setup = { kind: 'install' } | { kind: 'mcp' } | { kind: 'plugin'; name: string } | { kind: 'mcp-connection'; name: string; oauth?: boolean }

type PluginSetup = {
  env: { name: string; description: string; secret: boolean; set: boolean }[]
  oauth: { id: string; signedIn: boolean; requires: string[] }[]
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="connector-field"><span>{label}</span>{children}</label>
}

export function ConnectorSetup({ setup, profile, onClose, onSaved }: {
  setup: Setup; profile: string; onClose: () => void; onSaved: (server?: string, useOAuth?: boolean) => Promise<void>
}) {
  const [plugin, setPlugin] = useState<PluginSetup | null>(null)
  const [transport, setTransport] = useState('http')
  const [auth, setAuth] = useState('none')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [mcpLink, setMcpLink] = useState<{ auth_url: string; session_id: string } | null>(null)
  const [needsAuth, setNeedsAuth] = useState(setup.kind === 'mcp-connection' && !!setup.oauth)
  const name = setup.kind === 'plugin' ? setup.name : undefined
  const setupPath = `/api/connectors/plugin/setup?${new URLSearchParams({ profile, name: name ?? '' })}`

  useEffect(() => {
    if (!name) return
    let alive = true
    void hub.rest<PluginSetup>(setupPath).then((result) => {
      if (alive) setPlugin(result)
    }, (e: Error) => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [name, setupPath])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError('')
    setNotice('')
    try { await action() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const mcp = <T,>(action: string, sessionId?: string) => hub.rest<T>('/api/connectors/mcp/connection', {
    profile, name: setup.kind === 'mcp-connection' ? setup.name : '', action, sessionId,
  })

  useEffect(() => {
    if (!mcpLink) return
    let cancelled = false
    const timer = window.setInterval(() => {
      void mcp<{ status: string; error_message?: string }>('poll', mcpLink.session_id).then((result) => {
        if (cancelled || result.status === 'pending') return
        setMcpLink(null)
        setNeedsAuth(false)
        if (result.status === 'approved') setNotice('Signed in. Test the connection to verify its tools.')
        else setError(result.error_message ?? 'MCP sign-in ended before it was approved.')
      }, (e: Error) => {
        if (cancelled) return
        setMcpLink(null)
        setError(e.message)
      })
    }, 2500)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [mcpLink])

  const testMcp = () => run(async () => {
    const needsSignIn = /oauth|non-interactive|mcp login/i
    const friendly = 'This server needs you to sign in first. Press Sign in, finish in the browser, then test again.'
    const result = await mcp<{ ok: boolean; oauth_needed?: boolean; oauth_tokens_present?: boolean; tools?: { name: string }[]; error?: string }>('test')
      .catch((e: Error) => {
        if (needsSignIn.test(e.message)) { setNeedsAuth(true); throw new Error(friendly) }
        throw e
      })
    const signInFirst = (!!result.oauth_needed && !result.oauth_tokens_present) || needsSignIn.test(result.error ?? '')
    setNeedsAuth(signInFirst)
    if (!result.ok && signInFirst) throw new Error(friendly)
    if (!result.ok) throw new Error(result.error ?? 'Hermes could not connect to this MCP server.')
    setNotice(`Connected. Hermes found ${result.tools?.length ?? 0} tools.`)
  })

  // When Hermes can't sign in from the hub, the hub opens `hermes mcp login` in a window on the PC; wait for its tokens.
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    if (!waiting) return
    let tries = 0
    const timer = window.setInterval(() => {
      tries += 1
      void mcp<{ signedIn: boolean }>('status').then((r) => {
        if (r.signedIn) { setWaiting(false); setNeedsAuth(false); setNotice('Signed in. The bot can use these tools from its next message.') }
        else if (tries > 120) { setWaiting(false); setNotice(''); setError('Sign-in did not finish. Press Sign in to try again.') }
      }, () => {})
    }, 3000)
    return () => window.clearInterval(timer)
  }, [waiting])

  const signInMcp = () => run(async () => {
    setError('')
    const result = await mcp<{ auth_url?: string; session_id?: string; started?: boolean; detail?: string; error?: string }>('signin')
    if (result.started) {
      setWaiting(true)
      setNotice(result.detail ?? `A sign-in window opened on the ${computerWord()}. Finish signing in there.`)
      return
    }
    if (!result.auth_url || !result.session_id) throw new Error(result.error ?? 'Hermes did not return a sign-in page.')
    const link = { auth_url: result.auth_url, session_id: result.session_id }
    setMcpLink(link)
    setNotice('Finish signing in in the browser. This window updates by itself when it is done.')
    if (isTauri()) await openExternal(link.auth_url)
    else window.open(link.auth_url, '_blank', 'noopener')
  })

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const value = (key: string) => String(data.get(key) ?? '').trim()
    const lines = (key: string) => value(key).split('\n').map((line) => line.trim()).filter(Boolean)
    void run(async () => {
      if (setup.kind === 'plugin') {
        const values = Object.fromEntries((plugin?.env ?? []).map((field) => [field.name, value(field.name)]).filter(([, v]) => v))
        await hub.rest('/api/connectors/plugin/setup', { profile, name, values })
        form.reset()
        setPlugin(await hub.rest<PluginSetup>(setupPath))
        setNotice('Credentials saved in this Hermes profile.')
        return
      }
      if (setup.kind === 'install') {
        await hub.rest('/api/connectors/plugin/install', { profile, source: value('source') })
      } else {
        const endpoint = transport === 'http' ? { url: value('url'), auth, bearer: value('bearer') }
          : { command: value('command'), args: lines('args'), env: lines('env') }
        await hub.rest('/api/connectors/mcp/add', { profile, name: value('serverName'), ...endpoint })
        await onSaved(value('serverName'), transport === 'http' && auth === 'oauth')
        return
      }
      await onSaved()
      onClose()
    })
  }

  const signIn = (oauth: string) => run(async () => {
    setNotice('Complete sign-in in the browser opened by Hermes.')
    await hub.rest('/api/connectors/plugin/signin', { profile, name, oauth })
    setPlugin(await hub.rest<PluginSetup>(setupPath))
    setNotice('Sign-in finished. Enable the plugin for this bot to use its tools.')
  })

  const title = setup.kind === 'install' ? 'Install a Hermes plugin' : setup.kind === 'mcp' ? 'Add an MCP server' : `Set up ${setup.name}`
  return (
    <Dialog title={title} onClose={() => {
      if (busy) return
      if (mcpLink) void mcp('cancel', mcpLink.session_id).catch(() => {})
      onClose()
    }}>
      <form className="connector-form scroll" onSubmit={submit}>
        <fieldset disabled={busy}>
          {setup.kind === 'install' && (
            <Field label="Catalog name, owner/repo, or HTTPS Git URL"><input className="field" name="source" required autoFocus /></Field>
          )}
          {setup.kind === 'mcp' && <>
            <Field label="Server name"><input className="field" name="serverName" required pattern="[A-Za-z0-9_][A-Za-z0-9_.\-]{0,59}" autoFocus /></Field>
            <Field label="Transport"><select className="field" value={transport} onChange={(e) => setTransport(e.target.value)}><option value="http">HTTP / SSE</option><option value="stdio">Local command (stdio)</option></select></Field>
            {transport === 'http' ? <>
              <Field label="Server URL"><input className="field" name="url" type="url" required placeholder="https://example.com/mcp" /></Field>
              <Field label="Authentication"><select className="field" value={auth} onChange={(e) => setAuth(e.target.value)}><option value="none">None</option><option value="oauth">OAuth</option><option value="header">Bearer token</option></select></Field>
              {auth === 'header' && <Field label="Bearer token"><input className="field" name="bearer" type="password" required autoComplete="off" /></Field>}
            </> : <>
              <Field label="Executable"><input className="field" name="command" required placeholder="npx" /></Field>
              <Field label="Arguments, one per line"><textarea className="field" name="args" rows={2} /></Field>
              <Field label="Environment variables, one KEY=VALUE per line"><textarea className="field" name="env" rows={2} autoComplete="off" /></Field>
            </>}
          </>}
          {setup.kind === 'plugin' && <>
            {plugin?.env.map((field) => (
              <Field key={field.name} label={field.name}>
                <small>{field.description}</small>
                <input className="field" name={field.name} type={field.secret ? 'password' : 'text'} placeholder={field.set ? 'Saved. Enter a value to replace it.' : 'Enter value'} autoComplete="off" />
              </Field>
            ))}
            {plugin?.oauth.map((provider) => (
              <button key={provider.id} className="pill-btn" type="button" disabled={plugin.env.some((field) => !field.set && provider.requires.includes(field.name))} onClick={() => void signIn(provider.id)}>
                {provider.signedIn ? 'Reconnect' : 'Sign in with'} {provider.id}
              </button>
            ))}
            {!plugin && !error && <p className="page-note">Loading setup…</p>}
            {plugin && !plugin.env.length && !plugin.oauth.length && <p className="page-note">{name === 'gmail' ? 'This Gmail plugin runs in Hermes Desktop. To give a bot Gmail tools, set up the Google Workspace plugin.' : 'This plugin has no setup fields declared in Hermes.'}</p>}
          </>}
          {setup.kind === 'mcp-connection' && <div className="dialog-foot">
            {mcpLink ? <a className="pill-btn" href={mcpLink.auth_url} target="_blank" rel="noopener noreferrer">Open sign-in</a> : <>
              {needsAuth && <button className="pill-btn" type="button" onClick={() => void signInMcp()}>Sign in</button>}
              <button className="pill-btn" type="button" onClick={() => void testMcp()}>{busy ? 'Testing…' : 'Test connection'}</button>
            </>}
          </div>}
        </fieldset>
        {error && <div className="error-line" role="alert">{error}</div>}
        {notice && !error && <p className="page-note" role="status">{notice}</p>}
        {(setup.kind === 'install' || setup.kind === 'mcp' || !!plugin?.env.length) && <div className="dialog-foot">
          <button className="pill-btn primary" type="submit" disabled={busy}>{busy ? 'Working…' : setup.kind === 'install' ? 'Install and enable' : setup.kind === 'mcp' ? 'Add server' : 'Save credentials'}</button>
        </div>}
      </form>
    </Dialog>
  )
}
