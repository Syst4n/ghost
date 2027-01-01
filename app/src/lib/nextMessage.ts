import type { Bot, ChatState } from '../types'

/** Only a completed turn started on this device. Never include drafts, files or tool output. */
export function nextPrompt(chat: ChatState, bot: Bot) {
  if (!chat.sentAt || chat.foreignTurn || chat.status !== 'idle') return
  let answer = ''
  let used = ''
  let tier = chat.tier
  for (let i = chat.items.length - 1; i >= 0; i--) {
    const row = chat.items[i]
    if (row.kind === 'incoming' || row.kind === 'error') return
    if (row.kind === 'assistant' && !row.interim && !answer) {
      if (row.streaming || row.stopped || !row.text.trim() || row.text.trim() === '[SILENT]') return
      answer = row.text.trim().slice(0, 1200)
      tier = row.tier ?? tier
      used = row.model || ''
    }
    if (row.kind !== 'user') continue
    const question = row.text.trim()
    if (!answer || !question || question.startsWith('/') || row.pending) return
    const choice = chat.turnModel || (tier && bot.models[tier]) || (bot.models.mode === 'deep' ? bot.models.deep : bot.models.fast) || bot.model
    return { profile: bot.profile, question: question.slice(0, 400), answer, model: used || choice.model, provider: choice.provider }
  }
}

export function predict(chat: ChatState, bot: Bot | undefined, request: (body: object) => Promise<{ text: string }>,
  patch: (update: (current: ChatState) => ChatState) => void) {
  const body = bot && nextPrompt(chat, bot)
  if (!body) return
  void request(body).then(({ text }) => {
    if (text) patch(current => current.sentAt === chat.sentAt && current.sessionId === chat.sessionId &&
      current.status === 'idle' && current.items.at(-1)?.ts === chat.items.at(-1)?.ts
      ? { ...current, nextMessage: text } : current)
  }).catch(() => { /* Optional hint. Never interrupt typing or retry a paid call. */ })
}
