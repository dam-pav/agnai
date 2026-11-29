import type { AppSchema } from './types'
import { wasCharacterPresent } from './participant-presence'

/** Accept the original single-entry format as well as saved context history. */
export function getContextCompactions(chat: AppSchema.Chat, characterId: string) {
  const saved = chat.contextCompactions?.[characterId]
  return saved ? (Array.isArray(saved) ? saved : [saved]) : []
}

export function saveContextCompaction(
  chat: AppSchema.Chat,
  characterId: string,
  entry: AppSchema.ContextCompaction
) {
  const entries = getContextCompactions(chat, characterId)
  return {
    ...chat.contextCompactions,
    [characterId]: [...entries.filter((saved) => saved.messageId !== entry.messageId), entry],
  }
}

export function removeContextCompaction(
  chat: AppSchema.Chat,
  characterId: string,
  messageId: string
) {
  return {
    ...chat.contextCompactions,
    [characterId]: getContextCompactions(chat, characterId).filter(
      (saved) => saved.messageId !== messageId
    ),
  }
}

/** Use only the latest cutoff belonging to the supplied branch/history. */
export function compactChatContext(
  chat: AppSchema.Chat,
  messages: AppSchema.ChatMessage[],
  characterId: string
) {
  const entries = new Map(
    getContextCompactions(chat, characterId)
      .filter((entry) => entry.summary.trim())
      .map((entry) => [entry.messageId, entry])
  )
  for (let cutoff = messages.length - 1; cutoff >= 0; cutoff--) {
    const entry = entries.get(messages[cutoff]._id)
    if (entry && wasCharacterPresent(chat, characterId, messages[cutoff].createdAt)) {
      return { messages: messages.slice(cutoff + 1), summary: entry.summary.trim(), entry }
    }
  }
  return { messages, summary: '', entry: undefined }
}
