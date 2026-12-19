/** Pure text helpers for the router (KHA-124), kept apart so they can be tested without the app. */

/** "@Co" at the end of what is typed: the partial name, or undefined. */
export function atQuery(text: string): string | undefined {
  const m = /(?:^|\s)@([\w-]*)$/.exec(text)
  return m ? m[1] : undefined
}

/** Replaces the "@Co" being typed with the bot's first name. */
export function fillAt(text: string, name: string): string {
  return text.replace(/@[\w-]*$/, `@${firstName(name)} `)
}

export const firstName = (name: string) => name.split(/\s+/)[0] ?? name

/** "gpt-6-luna" -> "Luna", "gpt-6.1-terra" -> "Terra"; other names as they are. */
export function modelLabel(model?: string): string {
  if (!model) return ''
  const m = /^gpt-[\d.]+-(\w+)$/.exec(model)
  return m ? m[1]![0]!.toUpperCase() + m[1]!.slice(1) : model
}
