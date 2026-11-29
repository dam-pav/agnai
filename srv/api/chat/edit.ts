import { db } from '../../db/client'
import { recordPlaceVisit } from '../../db/places'
import { adoptPlaceVariables, validateResolvedVariables } from '/common/chat-variables'
import { getClasses, resolveChatVariables } from '../../db/variables'
import { assertValid } from '/common/valid'
import { config } from '../../config'
import { store } from '../../db'
import { StatusError, errors, handle } from '../wrap'
import { sendMany } from '../ws'
import { personaValidator } from './common'
import { AppSchema } from '/common/types'
import { optional } from '/common/valid/types'

export const updateChat = handle(async ({ params, body, user, userId }) => {
  assertValid(
    {
      name: 'string',
      currentPlaceId: 'string?',
      mode: ['standard', 'adventure', 'companion'],
      adapter: ['default', ...config.adapters] as const,
      greeting: 'string?',
      scenario: 'string?',
      sampleChat: 'string?',
      memoryId: 'string?',
      contextCompactions: 'any?',
      overrides: optional({ ...personaValidator }),
      scenarioIds: ['string?'],
      useOverrides: 'boolean?',
      userEmbedId: 'string?',
      scenarioStates: ['string?'],
      variables: ['any?'],
      refreshVariables: 'boolean?',
      variableUpdatesDisabled: 'boolean?',
      systemPrompt: 'string?',
      postHistoryInstructions: 'string?',
      imageSource: 'string?',
      imageSettings: 'any?',
      invisible: 'any?',
      invisibleChars: 'any?',
    },
    body,
    true
  )

  const id = params.id
  const prev = await store.chats.getChatOnly(id)
  if (!prev || prev?.userId !== user?.userId) throw errors.Forbidden

  if (body.scenarioIds) {
    const scenarios = await store.scenario.getScenariosById(body.scenarioIds)
    for (const scenario of scenarios) {
      if (scenario.userId !== userId) {
        throw new StatusError('You do not have access to this scenario', 403)
      }
    }
  }

  if (body.currentPlaceId) {
    const place = await db('place').findOne({ _id: body.currentPlaceId, userId })
    if (!place) throw errors.NotFound
  }

  if (body.variables) validateResolvedVariables(body.variables)

  if (body.contextCompactions !== undefined) {
    if (
      !body.contextCompactions ||
      typeof body.contextCompactions !== 'object' ||
      Array.isArray(body.contextCompactions)
    )
      throw new StatusError('Invalid context compactions', 400)
    for (const entry of Object.values(body.contextCompactions)) {
      for (const record of Array.isArray(entry) ? entry : [entry]) {
        assertValid({ messageId: 'string', summary: 'string', focus: 'string?' }, record)
      }
    }
  }

  const update: PartialUpdate<AppSchema.Chat> = {
    currentPlaceId: body.currentPlaceId ?? prev.currentPlaceId,
    variables: body.variables ?? prev.variables,
    variableUpdatesDisabled: body.variableUpdatesDisabled ?? prev.variableUpdatesDisabled,
    name: body.name ?? prev.name,
    mode: body.mode ?? prev.mode,
    adapter: body.adapter ?? prev.adapter,
    memoryId: body.memoryId ?? prev.memoryId,
    contextCompactions: body.contextCompactions ?? prev.contextCompactions,
    userEmbedId: body.userEmbedId ?? prev.userEmbedId,
    scenarioIds: body.scenarioIds ?? prev.scenarioIds,
    scenarioStates: body.scenarioStates ?? prev.scenarioStates,
    imageSource: (body.imageSource as any) ?? prev.imageSource,
    imageSettings: body.imageSettings,
    invisible: body.invisible ?? prev.invisible,
    invisibleChars: body.invisibleChars ?? prev.invisibleChars,
  }

  if (body.useOverrides === false) {
    update.overrides = null
    update.greeting = null
    update.scenario = null
    update.sampleChat = null
    update.systemPrompt = null
    update.postHistoryInstructions = null
  }

  if (body.useOverrides === true) {
    update.greeting = body.greeting || ''
    update.scenario = body.scenario || ''
    update.sampleChat = body.sampleChat || ''
    update.overrides = body.overrides
    update.systemPrompt = body.systemPrompt || ''
    update.postHistoryInstructions = body.postHistoryInstructions || ''
  }

  if (body.refreshVariables)
    update.variables = await resolveChatVariables({ ...prev, ...update } as AppSchema.Chat)
  else if (body.currentPlaceId !== undefined) {
    const place = await db('place').findOne({ _id: body.currentPlaceId, userId })
    update.variables = adoptPlaceVariables(
      update.variables || [],
      place || undefined,
      await getClasses(userId)
    )
  }
  const chat = await store.chats.update(id, update)
  if (chat) {
    await recordPlaceVisit(chat)
    if (body.currentPlaceId !== undefined)
      sendMany(chat.memberIds.concat(chat.userId), {
        type: 'chat-place-changed',
        chatId: id,
        currentPlaceId: chat.currentPlaceId || '',
        variables: chat.variables,
      })
  }
  return chat
})

/**
 * @deprecated
 */
export const updateMessage = handle(async ({ body, params, userId }) => {
  assertValid({ message: 'string' }, body)
  const prev = await store.chats.getMessageAndChat(params.id)

  if (!prev || !prev.chat) throw errors.NotFound
  if (prev.chat?.userId !== userId) throw errors.Forbidden

  const message = await store.msgs.editMessage(params.id, { msg: body.message, state: 'edited' })

  sendMany(prev.chat?.memberIds.concat(prev.chat.userId), {
    type: 'message-edited',
    chatId: prev.chat._id,
    messageId: params.id,
    message: body.message,
  })

  return message
})

export const swapMessage = handle(async ({ body, params, userId }) => {
  assertValid(
    {
      imagePrompt: 'string?',
      msg: 'string?',
      extras: ['string?'],
      retries: ['string?'],
      json: 'any?',
      retryJson: ['any?'],
    },
    body
  )

  const prev = await store.chats.getMessageAndChat(params.id)

  if (!prev || !prev.chat) throw errors.NotFound
  if (prev.chat?.userId !== userId) throw errors.Forbidden

  const update: Partial<AppSchema.ChatMessage> = {
    imagePrompt: body.imagePrompt || prev.msg.imagePrompt,
    msg: body.msg ?? prev.msg.msg,
    retries: body.retries,
    json: 'json' in body ? body.json : prev.msg.json,
    retryJson: body.retryJson ?? prev.msg.retryJson,
    extras: body.extras || prev.msg.extras,
  }

  const message = await store.msgs.editMessage(params.id, {
    ...update,
    state: body.msg === undefined ? prev.msg.state : 'swapped',
  })

  sendMany(prev.chat?.memberIds.concat(prev.chat.userId), {
    type: 'message-swapped',
    json: message?.json,
    retryJson: message?.retryJson,
    chatId: prev.chat._id,
    messageId: params.id,
    imagePrompt: body.imagePrompt || prev.msg.imagePrompt,
    message: body.msg || prev.msg.msg,
    extras: body.extras || prev.msg.extras,
  })

  return message
})

export const updateMessageProps = handle(async ({ body, params, userId }) => {
  assertValid(
    {
      imagePrompt: 'string?',
      msg: 'string?',
      extras: ['string?'],
      retries: ['string?'],
      json: 'any?',
      retryJson: ['any?'],
      characterId: 'string?',
      userId: 'string?',
      name: 'string?',
      invisible: 'any?',
      parent: 'string?',
      meta: 'any?',
      assignTree: 'boolean?',
    },
    body
  )

  const prev = await store.chats.getMessageAndChat(params.id)

  if (!prev || !prev.chat) throw errors.NotFound
  if (prev.chat?.userId !== userId) throw errors.Forbidden

  const update: Partial<AppSchema.ChatMessage> = {}

  if (body.imagePrompt) update.imagePrompt = body.imagePrompt
  if (body.msg) update.msg = body.msg
  if (body.extras) update.extras = body.extras
  if (body.retries) update.retries = body.retries
  if (body.json) update.json = body.json
  if (body.retryJson) update.retryJson = body.retryJson
  if (body.characterId) update.characterId = body.characterId
  if (body.userId) update.userId = body.userId
  if (body.name) update.name = body.name
  if (body.invisible) update.invisible = body.invisible
  if (body.parent) update.parent = body.parent
  if (body.meta) update.meta = body.meta

  const message = await store.msgs.editMessage(params.id, {
    ...update,
    state: body.msg === undefined ? prev.msg.state : 'edited',
  })

  if (message && body.assignTree) {
    await store.chats.update(message.chatId, { treeLeafId: message._id })
  }

  const members = [prev.chat.userId].concat(prev.chat.memberIds || [])
  sendMany(members, {
    type: 'message-edited',
    ...update,
    chatId: prev.chat._id,
    messageId: params.id,
    message: body.msg ?? prev.msg.msg, // Backwards compatibility
  })

  return message
})

export const restartChat = handle(async ({ params, body, userId }) => {
  assertValid({ impersonating: 'string?' }, body)
  const profile = await store.users.getProfile(userId)
  const impersonate = body.impersonating
    ? await store.characters.getCharacter(userId, body.impersonating)
    : undefined

  const chatId = params.id
  await store.chats.restartChat(userId, chatId, profile!, impersonate)
  return { success: true }
})

export const updateChatGenPreset = handle(async ({ params, userId, body }) => {
  const chatId = params.id
  assertValid({ preset: 'string' }, body)

  const chat = await store.chats.getChatOnly(chatId)
  if (chat?.userId !== userId) {
    throw errors.Forbidden
  }

  await store.presets.updateGenPreset(chatId, body.preset)
  return { success: true }
})
