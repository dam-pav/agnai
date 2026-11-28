import { store } from '../db'
import { presentCharacterIds } from '/common/places'
import { Router } from 'express'
import { v4 } from 'uuid'
import { getPlaceVisitorOptions, toPlaceInput } from '/common/places'
import { assertValid } from '/common/valid'
import { AppSchema } from '/common/types'
import { db } from '../db/client'
import { getPlaces, recordImpersonatedPlaceVisit } from '../db/places'
import { now } from '../db/util'
import { loggedIn } from './auth'
import { errors, handle, StatusError } from './wrap'

const router = Router()
router.use(loggedIn)
router.post(
  '/chat/:chatId/visit',
  handle(async ({ userId, params, body }) => {
    assertValid({ characterId: 'string' }, body)
    const chat = await store.chats.getChatOnly(params.chatId)
    if (!chat) throw errors.NotFound
    if (!(await store.chats.canViewChat(userId, chat))) throw errors.Forbidden
    if (!(await recordImpersonatedPlaceVisit(chat, userId, body.characterId)))
      throw errors.Forbidden
    return { success: true }
  })
)
router.get(
  '/chat/:chatId',
  handle(async ({ userId, params }) => {
    const chat = await store.chats.getChatOnly(params.chatId)
    if (!chat) throw errors.NotFound
    if (!(await store.chats.canViewChat(userId, chat))) throw errors.Forbidden
    const places = await getPlaces(chat.userId)
    if (chat.userId === userId) return { places }
    const participants = presentCharacterIds(chat)
    return {
      places: places.filter(
        (place) =>
          place._id === chat.currentPlaceId || participants.some((id) => place.visits?.[id])
      ),
    }
  })
)

router.get(
  '/',
  handle(async ({ userId }) => ({ places: await getPlaces(userId) }))
)
router.get(
  '/:id/visitors',
  handle(async ({ userId, params }) => {
    const place = await db('place').findOne({ _id: params.id, userId })
    if (!place) throw errors.NotFound
    const [characters, chats] = await Promise.all([
      db('character')
        .find({ userId })
        .project<Pick<AppSchema.Character, '_id' | 'name' | 'avatar'>>({
          _id: 1,
          name: 1,
          avatar: 1,
        })
        .toArray(),
      db('chat')
        .find({ userId, tempCharacters: { $exists: true } })
        .project<Pick<AppSchema.Chat, '_id' | 'name' | 'tempCharacters'>>({
          _id: 1,
          name: 1,
          tempCharacters: 1,
        })
        .toArray(),
    ])
    return { place, characters: getPlaceVisitorOptions(characters, chats, place.visits) }
  })
)
router.post(
  '/',
  handle(async ({ userId, body }) => {
    const input = parseInput(body)
    const place = {
      _id: v4(),
      kind: 'place' as const,
      userId,
      ...input,
      createdAt: now(),
      updatedAt: now(),
      visits: {},
    }
    await db('place').insertOne(place)
    return place
  })
)
router.put(
  '/:id',
  handle(async ({ userId, params, body }) => {
    const input = parseInput(body)
    const place = await db('place').findOneAndUpdate(
      { _id: params.id, userId },
      { $set: { ...input, updatedAt: now() } },
      { returnDocument: 'after' }
    )
    if (!place.value) throw errors.NotFound
    return place.value
  })
)
router.put(
  '/:id/visits/:charId',
  handle(async ({ userId, params, body }) => {
    await assertVisitAccess(userId, params.id, params.charId, body)
    await db('place').updateOne(
      { _id: params.id, userId, [`visits.${params.charId}`]: { $exists: false } },
      { $set: { [`visits.${params.charId}`]: now() } }
    )
    return db('place').findOne({ _id: params.id, userId })
  })
)
router.delete(
  '/:id/visits/:charId',
  handle(async ({ userId, params, body }) => {
    await assertVisitAccess(userId, params.id, params.charId, body, true)
    await db('place').updateOne(
      { _id: params.id, userId },
      { $unset: { [`visits.${params.charId}`]: '' } }
    )
    return db('place').findOne({ _id: params.id, userId })
  })
)
router.delete(
  '/:id',
  handle(async ({ userId, params }) => {
    await db('place').deleteOne({ _id: params.id, userId })
    await db('scenario').updateMany(
      { userId, defaultPlaceId: params.id },
      { $set: { defaultPlaceId: '' } }
    )
    await db('chat').updateMany(
      { userId, currentPlaceId: params.id },
      { $unset: { currentPlaceId: '' } }
    )
    return { success: true }
  })
)
export default router

function parseInput(value: unknown) {
  try {
    return toPlaceInput(value)
  } catch (error: any) {
    throw new StatusError(error.message, 400)
  }
}

async function assertVisitAccess(
  userId: string,
  placeId: string,
  characterId: string,
  body: unknown,
  removing = false
) {
  try {
    assertValid({ chatId: 'string?' }, body)
  } catch (error: any) {
    throw new StatusError(error.message, 400)
  }
  const place = await db('place').findOne({ _id: placeId, userId })
  if (!place) throw errors.NotFound
  if (removing && Object.prototype.hasOwnProperty.call(place.visits || {}, characterId)) return
  if (await store.characters.getCharacter(userId, characterId)) return
  if (body.chatId) {
    const chat = await store.chats.getChatOnly(body.chatId)
    if (chat?.userId === userId && chat.tempCharacters?.[characterId]) return
  }
  throw errors.NotFound
}
