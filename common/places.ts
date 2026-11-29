import { assertValid } from './valid'
import { AppSchema } from './types'
import { validateVariableInstances } from './chat-variables'

export function presentCharacterIds(chat: AppSchema.Chat) {
  return [
    ...new Set([
      chat.characterId,
      ...Object.keys(chat.characters || {}).filter((id) => chat.characters![id]),
      ...Object.values(chat.tempCharacters || {})
        .filter((char) => char.favorite !== false && !char.deletedAt)
        .map((char) => char._id),
    ]),
  ]
}

export function visitPlace(place: AppSchema.Place, characterIds: string[], at: string) {
  const visits = { ...place.visits }
  for (const id of characterIds) {
    if (!visits[id]) visits[id] = at
  }
  return { ...place, visits }
}

/** The current scene is always available, independently of memory keyword matching. */
export function placeContext(chat: AppSchema.Chat, places: AppSchema.Place[]) {
  const current = places.find((place) => place._id === chat.currentPlaceId)
  if (!current) return ''
  return [
    'Place knowledge: You may recall only places you have visited. Do not invent direct knowledge of unvisited places.',
    `Current location: ${current.name}\n${current.description}`,
  ].join('\n\n')
}

/** Only eligible places enter the memory matcher; another participant's visits grant no recall. */
export function getPlaceMemoryBook(
  chat: AppSchema.Chat,
  characterId: string,
  places: AppSchema.Place[]
): AppSchema.MemoryBook | undefined {
  const entries: AppSchema.MemoryEntry[] = places
    .filter((place) => place._id !== chat.currentPlaceId && !!place.visits?.[characterId])
    .map((place) => {
      const keywords = cleanKeywords(place.keywords || [])
      return {
        name: place.name,
        entry: `Previously visited place: ${place.name}\n${place.description}`,
        keywords: keywords.length ? keywords : [place.name],
        priority: 0,
        weight: 0,
        enabled: true,
      }
    })
  if (!entries.length) return
  return {
    _id: '__visited_places__',
    kind: 'memory',
    userId: chat.userId,
    name: 'Visited places',
    entries,
  }
}

function cleanKeywords(values: string[]) {
  const keywords = new Map<string, string>()
  for (const value of values) {
    const keyword = value.trim()
    if (keyword && !keywords.has(keyword.toLowerCase()))
      keywords.set(keyword.toLowerCase(), keyword)
  }
  return [...keywords.values()]
}

export type PlaceInput = Pick<
  AppSchema.Place,
  | 'name'
  | 'description'
  | 'keywords'
  | 'avatar'
  | 'imagePrompt'
  | 'tags'
  | 'folder'
  | 'favorite'
  | 'variables'
>

/** Restrict register edits and imports to configuration, preserving recorded knowledge. */
export function toPlaceInput(value: unknown): PlaceInput {
  assertValid(
    {
      name: 'string',
      description: 'string',
      keywords: ['string?'],
      avatar: 'string?',
      imagePrompt: 'string?',
      tags: ['string?'],
      folder: 'string?',
      favorite: 'boolean?',
      variables: ['any?'],
    },
    value
  )
  const name = value.name.trim()
  if (!name) throw new Error('Place name is required')
  const keywords = cleanKeywords(value.keywords ?? [name])
  if (!keywords.length) throw new Error('At least one place keyword is required')
  if (value.variables !== undefined) validateVariableInstances(value.variables)
  return {
    name,
    description: value.description,
    keywords,
    ...(value.avatar !== undefined ? { avatar: value.avatar } : {}),
    ...(value.imagePrompt !== undefined ? { imagePrompt: value.imagePrompt } : {}),
    ...(value.tags !== undefined
      ? { tags: [...new Set(value.tags.map((tag) => tag.trim()).filter(Boolean))] }
      : {}),
    ...(value.folder !== undefined ? { folder: placeFolder(value.folder) } : {}),
    ...(value.favorite !== undefined ? { favorite: value.favorite } : {}),
    ...(value.variables !== undefined ? { variables: value.variables } : {}),
  }
}

export function placeFolder(path: string) {
  const parts = path
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean)
  return parts.length ? '/' + parts.join('/') + '/' : '/'
}

export function exportPlaces(places: AppSchema.Place[]) {
  return { format: 'agnai-places', version: 1, places: places.map(toPlaceInput) }
}

export function importPlaces(value: unknown): PlaceInput[] {
  const entries = Array.isArray(value)
    ? value
    : (value as any)?.format === 'agnai-places' && (value as any)?.version === 1
    ? (value as any).places
    : (value as any)?.kind === 'place'
    ? [value]
    : undefined
  if (!Array.isArray(entries) || !entries.length)
    throw new Error('Choose a Places JSON export containing at least one place')
  return entries.map(toPlaceInput)
}

export type PlaceVisitor = Pick<AppSchema.Character, '_id' | 'name' | 'avatar'> & {
  chatId?: string
  chatName?: string
  unavailable?: boolean
}

/** Resolve both library characters and chat participants without creating another visit list. */
export function getPlaceVisitorOptions(
  characters: Array<Pick<AppSchema.Character, '_id' | 'name' | 'avatar'>>,
  chats: Array<Pick<AppSchema.Chat, '_id' | 'name' | 'tempCharacters'>>,
  visits: AppSchema.Place['visits']
): PlaceVisitor[] {
  const options = new Map<string, PlaceVisitor>(
    characters.map((char) => [char._id, { _id: char._id, name: char.name, avatar: char.avatar }])
  )
  for (const chat of chats) {
    for (const char of Object.values(chat.tempCharacters || {})) {
      if (options.has(char._id)) continue
      options.set(char._id, {
        _id: char._id,
        name: char.name,
        avatar: char.avatar,
        chatId: chat._id,
        chatName: chat.name,
        unavailable: !!char.deletedAt,
      })
    }
  }
  for (const id of Object.keys(visits || {})) {
    if (!options.has(id))
      options.set(id, {
        _id: id,
        name: `Unavailable character (${id.slice(0, 8)})`,
        unavailable: true,
      })
  }
  return [...options.values()].sort((a, b) => a.name.localeCompare(b.name))
}
