import { v4 } from 'uuid'
import { AppSchema } from '/common/types'
import {
  PlaceInput,
  PlaceVisitor,
  getPlaceVisitorOptions,
  toPlaceInput,
  presentCharacterIds,
  visitPlace,
} from '/common/places'
import { api, isLoggedIn } from '../api'
import { localApi } from './storage'

export async function getPlaces(): Promise<AppSchema.Place[]> {
  if (!isLoggedIn()) return localApi.loadItem('places')
  const res = await api.get<{ places: AppSchema.Place[] }>('/places')
  if (res.error) throw new Error(res.error)
  return res.result!.places
}

export async function savePlace(input: PlaceInput, id?: string): Promise<AppSchema.Place> {
  const value = toPlaceInput(input)
  if (isLoggedIn()) {
    const res = id
      ? await api.method<AppSchema.Place>('put', `/places/${id}`, value)
      : await api.post<AppSchema.Place>('/places', value)
    if (res.error) throw new Error(res.error)
    if (!res.result) throw new Error('The saved place was not returned')
    return res.result
  }
  const places = await getPlaces()
  const at = new Date().toISOString()
  const prev = places.find((place) => place._id === id)
  const place: AppSchema.Place = {
    _id: id || v4(),
    kind: 'place',
    userId: 'anon',
    createdAt: at,
    ...prev,
    ...value,
    name: value.name.trim(),
    updatedAt: at,
  }
  if (!place.name) throw new Error('Place name is required')
  await localApi.savePlaces(
    prev ? places.map((p) => (p._id === id ? place : p)) : places.concat(place)
  )
  return place
}

export async function deletePlace(id: string) {
  if (isLoggedIn()) {
    const res = await api.method('delete', `/places/${id}`)
    if (res.error) throw new Error(res.error)
    return
  }
  await localApi.savePlaces((await getPlaces()).filter((p) => p._id !== id))
  const scenarios = await localApi.loadItem('scenario')
  await localApi.saveScenarios(
    scenarios.map((scenario) =>
      scenario.defaultPlaceId === id ? { ...scenario, defaultPlaceId: '' } : scenario
    )
  )
  const chats = await localApi.loadItem('chats')
  await localApi.saveChats(
    chats.map((chat) => (chat.currentPlaceId === id ? { ...chat, currentPlaceId: '' } : chat))
  )
}

export async function recordLocalPlaceVisit(chat: AppSchema.Chat, ids = presentCharacterIds(chat)) {
  if (!chat.currentPlaceId) return
  const places = await localApi.loadItem('places')
  const at = new Date().toISOString()
  await localApi.savePlaces(
    places.map((place) => (place._id === chat.currentPlaceId ? visitPlace(place, ids, at) : place))
  )
}

export async function recordImpersonatedPlaceVisit(chat: AppSchema.Chat, characterId: string) {
  if (!chat.currentPlaceId) return
  if (!isLoggedIn()) return recordLocalPlaceVisit(chat, [characterId])
  const res = await api.post(`/places/chat/${chat._id}/visit`, { characterId })
  if (res.error) throw new Error(res.error)
}

export async function getChatPlaces(chatId: string): Promise<AppSchema.Place[]> {
  if (!isLoggedIn()) return getPlaces()
  const res = await api.get<{ places: AppSchema.Place[] }>(`/places/chat/${chatId}`)
  if (res.error) throw new Error(res.error)
  return res.result!.places
}

export async function updatePlaces(ids: string[], update: Partial<PlaceInput>) {
  const places = (await getPlaces()).filter((place) => ids.includes(place._id))
  // Guest persistence rewrites the collection, so updates must remain sequential.
  for (const place of places) await savePlace({ ...toPlaceInput(place), ...update }, place._id)
}

/** Visit records are keyed by character ID, so repeated additions remain a single visit. */
export async function setCharacterPlaceVisit(
  placeId: string,
  characterId: string,
  visited: boolean,
  chatId?: string
): Promise<AppSchema.Place> {
  if (isLoggedIn()) {
    const res = await api.method<AppSchema.Place>(
      visited ? 'put' : 'delete',
      `/places/${placeId}/visits/${characterId}`,
      { chatId }
    )
    if (res.error) throw new Error(res.error)
    if (!res.result) throw new Error('The updated visit was not returned')
    return res.result
  }

  const characters = await localApi.loadItem('characters')
  const chat = chatId
    ? (await localApi.loadItem('chats')).find((chat) => chat._id === chatId)
    : undefined
  const places = await getPlaces()
  const place = places.find((place) => place._id === placeId)
  if (!place) throw new Error('Place not found')
  const existingVisit = Object.prototype.hasOwnProperty.call(place.visits || {}, characterId)
  if (
    !characters.some((char) => char._id === characterId) &&
    !chat?.tempCharacters?.[characterId] &&
    (visited || !existingVisit)
  ) {
    throw new Error('Character not found')
  }
  const visits = { ...place.visits }
  delete visits[characterId]
  const next = visited
    ? visitPlace(place, [characterId], new Date().toISOString())
    : { ...place, visits }
  await localApi.savePlaces(places.map((place) => (place._id === placeId ? next : place)))
  return next
}

export async function getPlaceVisitors(
  placeId: string
): Promise<{ place: AppSchema.Place; characters: PlaceVisitor[] }> {
  if (isLoggedIn()) {
    const res = await api.get<{ place: AppSchema.Place; characters: PlaceVisitor[] }>(
      `/places/${placeId}/visitors`
    )
    if (res.error) throw new Error(res.error)
    if (!res.result) throw new Error('Could not load place visitors')
    return res.result
  }
  const [places, characters, chats] = await Promise.all([
    getPlaces(),
    localApi.loadItem('characters'),
    localApi.loadItem('chats'),
  ])
  const place = places.find((place) => place._id === placeId)
  if (!place) throw new Error('Place not found')
  return { place, characters: getPlaceVisitorOptions(characters, chats, place.visits) }
}
