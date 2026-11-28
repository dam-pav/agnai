import { validateResolvedVariables } from '/common/chat-variables'
import { assertValid } from '/common/valid'
import { PERSONA_FORMATS } from '../../../common/adapters'
import { store, db } from '../../db'
import { NewMessage } from '../../db/messages'
import { handle, StatusError } from '../wrap'
import { optional } from '/common/valid/types'
import { isDefaultPreset } from '/common/default-preset'

export const createChat = handle(async ({ body, user, authed, userId }) => {
  assertValid(
    {
      genPreset: 'string?',
      characterId: 'string',
      name: 'string',
      mode: ['standard', 'adventure', 'companion', null],
      greeting: 'string?',
      scenario: 'string?',
      sampleChat: 'string?',
      overrides: optional({ kind: PERSONA_FORMATS, attributes: 'any' }),
      useOverrides: 'boolean?',
      scenarioId: 'string?',
      impersonating: 'string?',
      imageSource: 'string?',
    },
    body
  )

  let currentPlaceId: string | undefined
  let memoryId: string | undefined
  let characters: Record<string, boolean> | undefined
  if (body.scenarioId) {
    const scenario = await store.scenario.getScenario(body.scenarioId)
    if (scenario?.userId !== userId)
      throw new StatusError('You do not have access to this scenario', 403)
    memoryId = scenario.memoryBookIds?.join(',') || undefined
    if (scenario.defaultPlaceId) {
      const place = await db('place').findOne({ _id: scenario.defaultPlaceId, userId })
      currentPlaceId = place?._id
    }
    const defaultCharacters = await Promise.all(
      (scenario.defaultCharacterIds || [])
        .filter((id) => id !== body.characterId)
        .map((id) => store.characters.getCharacter(userId, id))
    )
    characters = Object.fromEntries(
      defaultCharacters.filter(Boolean).map((char) => [char!._id, true])
    )
  }

  const presets = await store.presets.getUserPresets(userId).then((p) => p.sort(sortPresets))
  const character = await store.characters.getCharacter(userId, body.characterId)
  const profile = await store.users.getProfile(userId)
  const impersonating = body.impersonating
    ? await store.characters.getCharacter(userId, body.impersonating)
    : undefined

  let genPreset = body.genPreset || authed?.defaultPreset || ''

  const method = genPreset
    ? isDefaultPreset(genPreset)
      ? 'default-preset'
      : 'user-preset'
    : 'no-preset'

  switch (method) {
    case 'default-preset': {
      break
    }

    case 'user-preset': {
      const match = presets.find((p) => p._id === genPreset)
      if (match) break

      const userDefault = authed?.defaultPreset
        ? presets.find((p) => p._id === authed.defaultPreset)
        : undefined
      const recent = presets[0]

      genPreset = userDefault?._id || recent?._id || 'agnaistic'
      break
    }

    case 'no-preset': {
      const userDefault = authed?.defaultPreset
        ? presets.find((p) => p._id === authed.defaultPreset)
        : undefined

      const recent = presets[0]
      genPreset = userDefault?._id || recent?._id || 'agnaistic'
      break
    }
  }

  const chat = await store.chats.create(
    body.characterId,
    {
      ...body,
      genPreset,
      imageSource: body.imageSource as any,
      greeting: body.greeting ?? character?.greeting,
      userId: user?.userId!,
      scenarioIds: body.scenarioId ? [body.scenarioId] : [],
      memoryId,
      currentPlaceId,
      characters,
    },
    profile!,
    impersonating
  )
  return chat
})

export const importChat = handle(async ({ body, userId }) => {
  assertValid(
    {
      characterId: 'string',
      name: 'string',
      greeting: 'string?',
      scenario: 'string?',
      scenarioId: 'string?',
      treeLeafId: 'string?',
      variables: ['any?'],
      variableUpdatesDisabled: 'boolean?',
      messages: [
        {
          _id: 'string?',
          msg: 'string',
          parent: 'string?',
          characterId: 'string?',
          userId: 'string?',
          handle: 'string?',
          ooc: 'boolean?',
          retries: ['string?'],
          createdAt: 'string?',
          json: 'any?',
          retryJson: ['any?'],
          values: 'any?',
          state: 'string?',
          name: 'string?',
          extras: 'any?',
        },
      ],
    },
    body
  )

  if (body.variables) validateResolvedVariables(body.variables)

  /** Do not throw on a bad scenario import */
  if (body.scenarioId) {
    const scenario = await store.scenario.getScenario(body.scenarioId)
    if (scenario?.userId !== userId) {
      body.scenarioId = undefined
    }
  }

  const character = await store.characters.getCharacter(userId!, body.characterId)
  if (!character) {
    throw new StatusError(`Character not found`, 404)
  }

  const profile = await store.users.getProfile(userId)

  const chat = await store.chats.create(
    body.characterId,
    {
      name: body.name,
      scenario: body.scenario,
      overrides: character.persona,
      sampleChat: '',
      userId,
      scenarioIds: body.scenarioId ? [body.scenarioId] : [],
      treeLeafId: body.treeLeafId,
    },
    profile!
  )

  if (body.variables) {
    chat.variables = body.variables
    chat.variableUpdatesDisabled = body.variableUpdatesDisabled
    await store.chats.update(chat._id, {
      variables: body.variables,
      variableUpdatesDisabled: body.variableUpdatesDisabled,
    })
  }
  const messages = body.messages.map<NewMessage>((msg) => ({
    _id: msg._id,
    chatId: chat._id,
    message: msg.msg,
    adapter: 'import',
    characterId: msg.characterId === 'imported' ? character._id : msg.characterId,
    senderId: msg.userId ? msg.userId : undefined,
    handle: msg.handle,
    ooc: msg.ooc ?? false,
    parent: msg.parent,
    retries: msg.retries || [],
    event: undefined,
    name: msg.name,
    json: msg.json,
    retryJson: msg.retryJson,
    values: msg.values,
  }))

  const imported = await store.msgs.importMessages(userId, messages)
  const selected = body.messages.findIndex((msg) => msg._id === body.treeLeafId)
  chat.treeLeafId = imported[selected >= 0 ? selected : imported.length - 1]?._id
  await store.chats.update(chat._id, { treeLeafId: chat.treeLeafId })

  return chat
})

function sortPresets(l: { updatedAt?: string }, r: { updatedAt?: string }) {
  return (r.updatedAt || '')?.localeCompare(l.updatedAt || '')
}
