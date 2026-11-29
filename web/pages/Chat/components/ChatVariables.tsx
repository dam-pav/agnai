import { For, Show, createEffect, createMemo, createResource, createSignal, on } from 'solid-js'
import { v4 } from 'uuid'
import {
  ResolvedVariable,
  normalizeVariableValue,
  resolveVariables,
  variableState,
} from '/common/chat-variables'
import { AppSchema } from '/common/types'
import { getUserId } from '/web/store/api'
import {
  chatStore,
  msgStore,
  responseStore,
  characterStore,
  userStore,
  scenarioStore,
} from '/web/store'
import { usePaneManager } from '/web/shared/hooks'
import { variablesApi } from '/web/store/data/variables'
import { getChatPlaces } from '/web/store/data/places'
import { getPromptEntities } from '/web/store/data/common'
import { chatsApi } from '/web/store/data/chats'
import { msgsApi } from '/web/store/data/messages'
import { ConfirmModal } from '/web/shared/Modal'
import Button from '/web/shared/Button'
import TextInput from '/web/shared/TextInput'
import { Toggle } from '/web/shared/Toggle'

export default function ChatVariables() {
  const pane = usePaneManager()
  const chats = chatStore((state) => ({ active: state.details[state.lastChatId] }))
  const scenarios = scenarioStore((state) => ({ list: state.scenarios }))
  const messages = msgStore((state) => ({ graph: state.graph }))
  const responses = responseStore((state) => ({ waiting: state.waiting }))
  const userName = userStore((state) => ({ name: state.profile?.handle || 'You' }))
  const characters = characterStore((state) => ({
    impersonating: state.impersonating?.name,
    impersonated: state.impersonating,
    map: state.chatChars.map,
  }))
  const [expanded, setExpanded] = createSignal<Record<string, boolean>>({})
  const chatId = createMemo(() => chats.active?.chat._id)
  const [places] = createResource(
    () => chats.active && ([chats.active.chat._id, chats.active.chat.currentPlaceId] as const),
    ([id]) => getChatPlaces(id)
  )
  createEffect(on(chatId, () => setExpanded({})))
  const toggleExpansion = (id: string, defaultOpen = false) =>
    setExpanded((prev) => ({ ...prev, [id]: !(prev[id] ?? defaultOpen) }))
  const defs = () =>
    (chats.active?.chat.variables || []).filter(
      (def) => def.ownerKind !== 'place' || def.ownerId === chats.active?.chat.currentPlaceId
    )
  const adoptedIds = createMemo(() => new Set(defs().map((def) => def.id)))
  const groups = createMemo(() => {
    const active = chats.active
    if (!active) return []
    const { chat, char } = active
    type Owner = Pick<AppSchema.Character, '_id' | 'name' | 'variables'> & {
      kind: 'scenario' | 'character' | 'place'
    }
    type Group = { id: string; name: string; label: string; variables: ResolvedVariable[] }
    const owners: Owner[] = []
    const place = places()?.find((place) => place._id === chat.currentPlaceId)
    const location = defs().find((def) => def.ownerKind === 'place')
    if (place) owners.push(place)
    else if (location)
      owners.push({
        _id: location.ownerId,
        name: location.ownerLabel || location.ownerName,
        kind: 'place',
      })
    for (const id of chat.scenarioIds || []) {
      owners.push(
        scenarios.list.find((scenario) => scenario._id === id) || {
          _id: id,
          name: defs().find((def) => def.ownerId === id)?.ownerLabel || id,
          kind: 'scenario',
        }
      )
    }
    owners.push(characters.map[char._id] || char)
    if (characters.impersonated && characters.impersonated._id !== char._id)
      owners.push(characters.impersonated)
    for (const [id, present] of Object.entries(chat.characters || {})) {
      if (present && id !== char._id && characters.map[id]) owners.push(characters.map[id])
    }
    for (const temp of Object.values(chat.tempCharacters || {})) {
      if (temp._id !== char._id && !temp.deletedAt && temp.favorite !== false) owners.push(temp)
    }
    const byOwner = new Map<string, Group>()
    const add = (kind: Owner['kind'], id: string, name: string) => {
      const key = `${kind}:${id}`
      let group = byOwner.get(key)
      if (!group) {
        group = {
          id: key,
          name,
          label:
            kind === 'place'
              ? 'Place'
              : kind === 'scenario'
              ? 'Scenario'
              : id === char._id
              ? 'Main character'
              : 'Participant',
          variables: [],
        }
        byOwner.set(key, group)
      }
      return group
    }
    for (const owner of owners) add(owner.kind, owner._id, owner.name)
    for (const def of defs()) {
      add(def.ownerKind, def.ownerId, def.ownerLabel || def.ownerName).variables.push(def)
    }
    // Show new participants' attachments without silently replacing the chat's saved definitions.
    const available = resolveVariables(owners, [], char.name)
    for (const def of available) {
      if (!adoptedIds().has(def.id)) {
        add(def.ownerKind, def.ownerId, def.ownerLabel || def.ownerName).variables.push(def)
      }
    }
    const rank = (group: Group) =>
      group.id.startsWith('scenario:') ? 0 : group.id === `character:${char._id}` ? 1 : 2
    return [...byOwner.values()].sort((a, b) => rank(a) - rank(b))
  })
  const branch = createMemo(() => Object.values(messages.graph.tree).map((node) => node.msg))
  const values = createMemo(() => variableState(defs(), branch(), chats.active?.chat.treeLeafId))
  const [drafts, setDrafts] = createSignal<Record<string, number>>({})
  const [error, setError] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const [refreshing, setRefreshing] = createSignal(false)
  const disabled = () => busy() || !!responses.waiting || getUserId() !== chats.active?.chat.userId
  const updateChat = async (update: Parameters<typeof chatsApi.editChat>[1]) => {
    const chat = chats.active!.chat
    const result = await chatsApi.editChat(chat._id, update)
    if (result.error) throw new Error(result.error)
    const state = chatStore.getState()
    chatStore.setState({
      details: {
        ...state.details,
        [chat._id]: { ...state.details[chat._id], chat: { ...chat, ...update } },
      },
    })
  }
  const run = async (task: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await task()
    } catch (ex: any) {
      setError(ex.message)
    } finally {
      setBusy(false)
    }
  }
  const adjust = (id: string) =>
    run(async () => {
      const def = defs().find((item) => item.id === id)!
      const before = values()[id]
      const after = normalizeVariableValue(def, drafts()[id] ?? before)
      const text = `${def.name}: ${before} → ${after} (manual adjustment)`
      const result = await msgsApi.createMessage({
        messageId: v4(),
        chatId: chats.active!.chat._id,
        parent: chats.active!.chat.treeLeafId,
        text,
        kind: 'ooc',
        json: {
          response: text,
          history: text,
          imageCaption: '',
          values: {},
          variables: {
            values: { [id]: after },
            changes: [{ variableId: id, modifierIds: [], before, after }],
          },
        },
      })
      if (result.error) throw new Error(result.error)
      setDrafts({})
    })
  const refresh = () =>
    run(async () => {
      const entities = await getPromptEntities()
      const result = await variablesApi.list()
      if (result.error) throw new Error(result.error)
      const variables = resolveVariables(
        [
          entities.char,
          ...(entities.impersonating ? [entities.impersonating] : []),
          ...Object.values(entities.characters || {}).filter((char) =>
            char._id.startsWith('temp-')
              ? !char.deletedAt && char.favorite !== false
              : entities.chat.characters?.[char._id]
          ),
          ...entities.scenarios,
          ...(await getChatPlaces(entities.chat._id)).filter(
            (place) => place._id === entities.chat.currentPlaceId
          ),
        ],
        result.result?.classes || [],
        entities.char.name,
        defs()
      ).concat(
        (entities.chat.variables || []).filter(
          (def) => def.ownerKind === 'place' && def.ownerId !== entities.chat.currentPlaceId
        )
      )
      const previousValues = values()
      const replayed = variableState(variables, branch(), entities.chat.treeLeafId)
      const corrections = variables.filter(
        (def) =>
          previousValues[def.id] !== undefined &&
          normalizeVariableValue(def, previousValues[def.id]) !== replayed[def.id]
      )
      await updateChat({ variables })
      if (corrections.length) {
        const changes = corrections.map((def) => ({
          variableId: def.id,
          modifierIds: [],
          before: replayed[def.id],
          after: normalizeVariableValue(def, previousValues[def.id]),
        }))
        const text = 'Variable definitions updated; current values retained within the new bounds.'
        const saved = await msgsApi.createMessage({
          messageId: v4(),
          chatId: entities.chat._id,
          parent: entities.chat.treeLeafId,
          kind: 'ooc',
          text,
          json: {
            response: text,
            history: text,
            imageCaption: '',
            values: {},
            variables: {
              values: Object.fromEntries(
                changes.map((change) => [change.variableId, change.after])
              ),
              changes,
            },
          },
        })
        if (saved.error) throw new Error(saved.error)
      }
      setRefreshing(false)
    })
  return (
    <div class="flex flex-col gap-3">
      <p class="text-600 text-xs">
        Values follow the selected conversation branch. Expand a variable for details.
      </p>
      <Show when={error()}>
        <p role="alert" class="text-red-400">
          {error()}
        </p>
      </Show>
      <div class="flex flex-col gap-2" aria-label="Variables by entity">
        <For each={groups()}>
          {(group) => (
            <details
              open={expanded()[group.id] ?? true}
              class="rounded border border-[var(--bg-600)]"
            >
              <summary
                class="cursor-pointer rounded px-2 py-2"
                onClick={(ev) => {
                  ev.preventDefault()
                  toggleExpansion(group.id, true)
                }}
              >
                <span class="inline-flex w-[calc(100%-1.25rem)] items-center justify-between gap-2 align-middle">
                  <span class="min-w-0">
                    <span class="block break-words font-bold">{group.name}</span>
                    <span class="text-600 text-xs">{group.label}</span>
                  </span>
                  <span class="text-600 shrink-0 text-xs">
                    {group.variables.length}{' '}
                    {group.variables.length === 1 ? 'variable' : 'variables'}
                  </span>
                </span>
              </summary>
              <div class="mb-2 ml-3 mr-2 flex flex-col gap-1 border-l border-[var(--bg-500)] pl-2">
                <Show when={!group.variables.length}>
                  <p class="text-600 px-2 py-1 text-sm">No variables attached.</p>
                </Show>
                <For each={group.variables}>
                  {(def) => (
                    <details open={expanded()[def.id] ?? false} class="rounded bg-[var(--bg-800)]">
                      <summary
                        class="cursor-pointer px-2 py-1.5"
                        onClick={(ev) => {
                          ev.preventDefault()
                          toggleExpansion(def.id)
                        }}
                      >
                        <span class="inline-flex w-[calc(100%-1.25rem)] items-center justify-between gap-2 align-middle">
                          <span class="min-w-0 break-words">{def.name}</span>
                          <span class="shrink-0 text-right tabular-nums">
                            <Show
                              when={adoptedIds().has(def.id)}
                              fallback={<span class="text-600 text-xs">Not adopted</span>}
                            >
                              {values()[def.id]}
                            </Show>
                          </span>
                        </span>
                      </summary>
                      <div class="flex flex-col gap-2 px-3 pb-3 pt-1">
                        <p class="text-600 text-xs">
                          Range: {def.min} to {def.max} · class revision {def.revision}
                          {def.ownerKind === 'character' &&
                            (def.private === false ? ' · Public' : ' · Private')}
                        </p>
                        <Show
                          when={adoptedIds().has(def.id)}
                          fallback={
                            <>
                              <p class="text-sm">
                                Starting value: {def.initial}. Adopt current definitions to use this
                                variable in the chat.
                              </p>
                              <Button
                                disabled={disabled()}
                                schema="secondary"
                                onClick={() => setRefreshing(true)}
                              >
                                Adopt current variable definitions
                              </Button>
                            </>
                          }
                        >
                          <For
                            each={def.bands.filter(
                              (band) => values()[def.id] >= band.min && values()[def.id] <= band.max
                            )}
                          >
                            {(band) => (
                              <p class="whitespace-pre-wrap text-sm">
                                {band.text
                                  .replace(/{{char}}/gi, () => def.ownerName)
                                  .replace(
                                    /{{user}}/gi,
                                    () => characters.impersonating || userName.name
                                  )}
                              </p>
                            )}
                          </For>
                          <TextInput
                            type="number"
                            step={10 ** -def.precision}
                            label="Set value"
                            input={{ 'aria-label': `Set ${def.name} for ${group.name}` }}
                            disabled={disabled()}
                            value={drafts()[def.id] ?? values()[def.id]}
                            onChange={(ev) =>
                              setDrafts({ ...drafts(), [def.id]: +ev.currentTarget.value })
                            }
                          />
                          <Button disabled={disabled()} onClick={() => adjust(def.id)}>
                            Apply manual value
                          </Button>
                        </Show>
                      </div>
                    </details>
                  )}
                </For>
              </div>
            </details>
          )}
        </For>
      </div>
      <details class="rounded border border-[var(--bg-600)] p-2">
        <summary class="cursor-pointer text-sm">Variable settings</summary>
        <div class="mt-3 flex flex-col gap-3 text-sm">
          <p>
            Values follow the selected conversation branch. Automatic updates require a model that
            supports structured responses.
          </p>
          <Toggle
            disabled={disabled()}
            fieldName="automaticVariables"
            label="Automatic variable updates"
            value={!chats.active?.chat.variableUpdatesDisabled}
            onChange={(value) => run(() => updateChat({ variableUpdatesDisabled: !value }))}
          />
          <div class="flex flex-col gap-2">
            <Show
              when={chats.active?.chat.scenarioIds?.length}
              fallback={
                <p>
                  No Library scenario is attached to this chat. To include a scenario's variables,
                  select its Scenario in Edit Chat, save, then adopt its definitions here.
                </p>
              }
            >
              <p>
                Attached scenarios:{' '}
                {chats.active?.chat.scenarioIds
                  ?.map((id) => scenarios.list.find((scenario) => scenario._id === id)?.name || id)
                  .join(', ')}
              </p>
            </Show>
            <Button
              disabled={disabled()}
              schema="secondary"
              onClick={() => pane.update('chat-settings')}
            >
              Edit Chat scenario
            </Button>
          </div>
          <Button disabled={disabled()} schema="secondary" onClick={() => setRefreshing(true)}>
            Adopt current variable definitions
          </Button>
          <Show when={!defs().length}>
            <p>
              No variables attached. Add variables in the character or scenario editor, then adopt
              their definitions here.
            </p>
          </Show>
        </div>
      </details>
      <details>
        <summary>Recent changes on this branch</summary>
        <For
          each={(() => {
            const path: ReturnType<typeof branch> = []
            const byId = new Map(branch().map((msg) => [msg._id, msg]))
            let msg = byId.get(chats.active?.chat.treeLeafId || '')
            const seen = new Set<string>()
            while (msg && !seen.has(msg._id)) {
              seen.add(msg._id)
              path.push(msg)
              msg = byId.get(msg.parent || '')
            }
            return path.filter((msg) => msg.json?.variables?.changes.length).slice(0, 10)
          })()}
        >
          {(msg) => (
            <For each={msg.json?.variables?.changes}>
              {(change) => {
                const label = createMemo(() => {
                  const def = chats.active?.chat.variables?.find(
                    (def) => def.id === change.variableId
                  )
                  return def ? `(${def.ownerLabel || def.ownerName}) ${def.name}` : 'Variable'
                })
                return (
                  <p>
                    {label()}: {change.before} → {change.after}
                    {change.modifierIds.length ? '' : ' (manual)'}
                  </p>
                )
              }}
            </For>
          )}
        </For>
      </details>
      <ConfirmModal
        show={refreshing()}
        close={() => setRefreshing(false)}
        confirm={refresh}
        message="Adopt the current character, scenario, and class definitions? Existing values are retained for matching variables and clamped to their new bounds. Removed variables stop affecting the chat."
      />
    </div>
  )
}
