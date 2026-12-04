/** Routine editor (PC and iPhone): quick picks for "when", in the forms Hermes understands. Times are the PC's. */
export const WHEN_PICKS: { label: string; when: string }[] = [
  { label: 'Every morning 7:00', when: '0 7 * * *' },
  { label: 'Every evening 20:00', when: '0 20 * * *' },
  { label: 'Every hour', when: 'every 1h' },
  { label: 'Mondays 9:00', when: '0 9 * * 1' },
]

export const WHEN_HELP = 'Pick one, or type "every 30m", a time like 2026-12-01T09:00 for once, or a cron line like 0 7 * * 1-5.'

export interface RoutineDraft { id?: string; name: string; when: string; prompt: string }

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const clock = (h: number, m: number) => `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
const nth = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
const and = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`)
const every = (n: number, unit: string) => (n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`)

/** "1,3-5" as numbers; null for anything else. */
function numbers(field: string, max: number): number[] | null {
  const out: number[] = []
  for (const part of field.split(',')) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part)
    if (!m) return null
    const from = Number(m[1]), to = Number(m[2] ?? m[1])
    if (to < from || to > max) return null
    for (let n = from; n <= to; n++) out.push(n)
  }
  return out
}

function cronText(expr: string): string | null {
  const parts = expr.split(/\s+/)
  if (parts.length !== 5 || !parts.every((p) => /^[\d*,/-]+$/.test(p))) return null
  const [min, hour, dom, month, dow] = parts as [string, string, string, string, string]
  const anyDay = dom === '*' && month === '*' && dow === '*'
  const step = (f: string) => Number(/^\*\/(\d+)$/.exec(f)?.[1] ?? 0)
  if (anyDay && hour === '*' && (min === '*' || step(min))) return every(step(min) || 1, 'minute')
  if (!/^\d+$/.test(min) || Number(min) > 59) return 'Custom schedule'
  const past = Number(min) ? ` at ${Number(min)} minutes past` : ''
  if (anyDay && (hour === '*' || step(hour))) return `${every(step(hour) || 1, 'hour')}${past}`
  const hours = numbers(hour, 23)
  if (!hours) return 'Custom schedule'
  const at = `at ${and(hours.map((h) => clock(h, Number(min))))}`
  if (anyDay) return `Every day ${at}`
  if (dom === '*' && month === '*') {
    const days = numbers(dow, 7)?.map((d) => d % 7)
    if (!days) return 'Custom schedule'
    const set = [...new Set(days)].sort((a, b) => a - b)
    if (set.join() === '1,2,3,4,5') return `Monday to Friday ${at}`
    return `Every ${and(set.map((d) => (set.length > 2 ? DAYS[d]!.slice(0, 3) : DAYS[d]!)))} ${at}`
  }
  const dates = numbers(dom, 31)
  if (!dates || dow !== '*') return 'Custom schedule'
  if (month === '*') return `Monthly on the ${and(dates.map(nth))} ${at}`
  const months = numbers(month, 12)
  if (!months || months.includes(0)) return 'Custom schedule'
  return `Every year on ${and(dates.map(String))} ${and(months.map((n) => MONTHS[n - 1]!))} ${at}`
}

/** The next run ("2026-12-12T09:00:00+04:00", the PC's time) as "12 Dec at 9:00 AM". */
export function describeNext(iso: string | undefined | null): string {
  const m = /^\d{4}-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/.exec(iso ?? '')
  return m ? `${Number(m[2])} ${MONTHS[Number(m[1]) - 1]} at ${clock(Number(m[3]), Number(m[4]))}` : ''
}

/** A routine's schedule in words: "0 9 12 * *" reads "Monthly on the 12th at 9:00 AM" (Owner, 5 Dec 2026: the
 *  cron marks meant nothing). Text that is already words stays as it is. */
export function describeWhen(schedule: string | undefined | null): string {
  const text = (schedule ?? '').trim()
  const interval = /^every\s+(\d+)\s*(m|h|d)(?:in(?:ute)?s?|(?:ou)?rs?|ays?)?$/i.exec(text)
  if (interval) {
    let n = Number(interval[1]), unit = interval[2]!.toLowerCase() as 'm' | 'h' | 'd'
    if (unit === 'm' && n % 60 === 0) { n /= 60; unit = 'h' }
    if (unit === 'h' && n % 24 === 0) { n /= 24; unit = 'd' }
    return every(n, { m: 'minute', h: 'hour', d: 'day' }[unit])
  }
  const once = /^(?:once at\s+)?(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/i.exec(text)
  if (once) return `Once on ${Number(once[3])} ${MONTHS[Number(once[2]) - 1]} ${once[1]} at ${clock(Number(once[4]), Number(once[5]))}`
  return cronText(text) ?? text
}
