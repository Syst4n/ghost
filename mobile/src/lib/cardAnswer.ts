import { cardAnswerChat, type SignInCard } from '@shared/lib/secure'
import { useGroove } from './store'
import { threadOf, useThreads } from './threads'

/** Tells the bot what Owner did on its card, in the chat that raised the card (KHA-147). */
export async function answerCard(card: Pick<SignInCard, 'profile' | 'chat'>, text: string): Promise<void> {
  const key = await cardAnswerChat(card, (k) => !!threadOf(k), () => useThreads.getState().load())
  await useGroove.getState().send(key, text)
}
