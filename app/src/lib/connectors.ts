/** Connectors and plugins across the bots, and the site whose logo stands for each (PC and iPhone). */
export interface WhoHas { name: string; kind?: 'mcp' | 'plugin'; site?: string; bots: { profile: string; signedIn: boolean; on?: boolean }[] }

// Only names we know are looked up, so a server named after a person or a place never leaves this computer.
const SITES: Record<string, string> = {
  airtable: 'airtable.com', asana: 'asana.com', atlassian: 'atlassian.com', canva: 'canva.com', cloudflare: 'cloudflare.com', composio: 'composio.dev', discord: 'discord.com',
  dropbox: 'dropbox.com', figma: 'figma.com', github: 'github.com', gitlab: 'gitlab.com', gmail: 'gmail.com', google: 'google.com', hubspot: 'hubspot.com', jira: 'atlassian.com',
  linear: 'linear.app', notion: 'notion.so', obsidian: 'obsidian.md', outlook: 'outlook.com', paypal: 'paypal.com', reddit: 'reddit.com', sentry: 'sentry.io', shopify: 'shopify.com',
  slack: 'slack.com', spotify: 'spotify.com', stripe: 'stripe.com', supabase: 'supabase.com', telegram: 'telegram.org', todoist: 'todoist.com', trello: 'trello.com', vercel: 'vercel.com',
  whatsapp: 'whatsapp.com', youtube: 'youtube.com', zapier: 'zapier.com', zoom: 'zoom.us', hermes: 'hermes-agent.nousresearch.com', tavily: 'tavily.com', firecrawl: 'firecrawl.dev',
}
/** The site for a connector's logo: its own server's, else a known name in it ("google-workspace" -> google.com). */
export function logoSite(name: string, site?: string): string | undefined {
  const words = name.toLowerCase().split(/[^a-z0-9]+/)
  return SITES[words.join('')] ?? words.map((w) => SITES[w]).find(Boolean) ?? (site || undefined)
}
export const logoPath = (site: string) => `/api/site-icon?origin=${encodeURIComponent(`https://${site}`)}`

/** "On for Scout, Atlas and 3 more" */
export function whoLine(row: WhoHas, nameOf: (profile: string) => string): string {
  const on = row.bots.filter((b) => b.on !== false).map((b) => nameOf(b.profile))
  if (!on.length) return 'Off for every bot'
  if (on.length === row.bots.length && on.length > 3) return `On for all ${on.length} bots that have it`
  return `On for ${on.length <= 3 ? on.join(', ') : `${on.slice(0, 2).join(', ')} and ${on.length - 2} more`}`
}
