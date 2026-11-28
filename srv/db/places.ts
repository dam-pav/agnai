import { db } from './client'
import { AppSchema } from '/common/types'
import { presentCharacterIds } from '/common/places'
import { now } from './util'

export function getPlaces(userId: string) {
  return db('place').find({ userId }).sort({ name: 1 }).toArray()
}

export async function recordPlaceVisit(
  chat: AppSchema.Chat,
  characterIds = presentCharacterIds(chat)
) {
  if (!chat.currentPlaceId || !characterIds.length) return
  // Set only absent fields so repeated arrivals preserve the first visit.
  for (const id of characterIds) {
    await db('place').updateOne(
      { _id: chat.currentPlaceId, userId: chat.userId, [`visits.${id}`]: { $exists: false } },
      { $set: { [`visits.${id}`]: now() } }
    )
  }
}

/** Impersonation grants presence without making the character an active bot. */
export async function recordImpersonatedPlaceVisit(
  chat: AppSchema.Chat,
  userId: string,
  characterId: string
) {
  const character =
    chat.tempCharacters?.[characterId] ||
    (await db('character').findOne({ _id: characterId, userId }))
  if (!character || character.deletedAt) return false
  await recordPlaceVisit(chat, [characterId])
  return true
}
