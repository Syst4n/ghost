/**
 * Where a bot's question stands in its set (KHA-88, Owner, 10 Dec 2026: "one question at a time … 1/4 2/4 almost
 * the same as Claude has it, and when I answer it moves to the next question … unless after I answer it thinks and
 * more questions pop up"). Hermes' clarify tool takes up to five questions in one call, and the gateway sends them
 * to the app one by one. The clarify step in the chat carries the whole list (`args.questions`), so the app can say
 * "2/4" while only one question is on screen. A follow-up call after the bot thinks again starts a new set.
 */
import type { ApprovalItem, Item } from '../types'

export interface AskStep {
  /** 1-based place of this question in its set. */
  n: number
  /** How many questions the set has (at least n). */
  total: number
}

const isQuestion = (it: Item): it is ApprovalItem => it.kind === 'approval' && it.ask === 'clarify'
const isClarifyStep = (it: Item) => it.kind === 'tool' && it.name === 'clarify'

/** How many questions a clarify step asks (0 when it doesn't say). */
function setSize(step: Item | undefined): number {
  if (!step || step.kind !== 'tool') return 0
  const list = step.args?.questions
  return Array.isArray(list) ? list.length : typeof step.args?.question === 'string' ? 1 : 0
}

/** The question's place in its set, or null when it is a question on its own. */
export function askStep(items: Item[], id: string): AskStep | null {
  const at = items.findIndex((it) => it.id === id)
  if (at < 0 || !isQuestion(items[at])) return null
  // Back to the clarify step that asked it (or Owner's message, which ends the search).
  let from = at
  let step: Item | undefined
  for (let i = at - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'user') break
    if (isClarifyStep(it)) { step = it; break }
    if (isQuestion(it)) from = i
  }
  const start = step ? items.indexOf(step) + 1 : from
  let n = 0
  for (let i = start; i <= at; i++) if (isQuestion(items[i])) n++
  // Questions of the same set already in the chat after this one (a reload shows the whole set).
  let later = 0
  for (let i = at + 1; i < items.length; i++) {
    const it = items[i]
    if (it.kind === 'user' || isClarifyStep(it) || it.kind === 'assistant') break
    if (isQuestion(it)) later++
  }
  const total = Math.max(setSize(step), n + later, n)
  return total > 1 ? { n, total } : null
}

/** "2/4", or "" for a question on its own. */
export const stepLabel = (step: AskStep | null) => (step ? `${step.n}/${step.total}` : '')

/** Answered questions of a set whose next question is open: shown folded to one line, so one question is in view. */
export function foldedQuestion(items: Item[], id: string): boolean {
  const at = items.findIndex((it) => it.id === id)
  const it = items[at]
  if (!it || !isQuestion(it) || it.status === 'open') return false
  for (let i = at + 1; i < items.length; i++) {
    const next = items[i]
    if (next.kind === 'user' || next.kind === 'assistant') return false
    if (isQuestion(next)) return true
  }
  return false
}
