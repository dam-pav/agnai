import { Component, createEffect, createMemo, createSignal, on, Show } from 'solid-js'
import { createStore } from 'solid-js/store'
import { BookPlus } from 'lucide-solid'
import { AppSchema } from '/common/types'
import { emptyBook, emptyEntry } from '/common/memory'
import Button from '/web/shared/Button'
import Modal from '/web/shared/Modal'
import TextInput from '/web/shared/TextInput'
import { Toggle } from '/web/shared/Toggle'
import { markdown } from '/web/shared/markdown'
import { characterStore, chatStore } from '/web/store'
import Select from '/web/shared/Select'
import { extractReasoning } from '/common/reasoning'
import Thinking from '/web/shared/Thinking'
import Purify from 'dompurify'
import {
  getContextCompactions,
  saveContextCompaction,
  removeContextCompaction,
} from '/common/context-compaction'

export const CreateMemoryModal: Component<{
  show: boolean
  loading: boolean
  character?: AppSchema.Character
  chat?: AppSchema.Chat
  messageId: string
  canSaveCharacter: boolean
  memory: string
  keywords: string[]
  defaultFocus?: string
  editContext?: boolean
  generate: (focus: string, suggestKeywords: boolean, compact: boolean) => void
  close: () => void
}> = (props) => {
  const [destination, setDestination] = createSignal('character')
  const compact = () => destination() === 'chat'
  const existing = () =>
    props.chat &&
    getContextCompactions(props.chat, props.character?._id || '').find(
      (saved) => saved.messageId === props.messageId
    )
  const [saving, setSaving] = createSignal(false)
  const [memoryFocus, setMemoryFocus] = createSignal('')
  const [compactionFocus, setCompactionFocus] = createSignal('')
  const focus = () => (compact() ? compactionFocus() : memoryFocus())
  const setFocus = (value: string) =>
    compact() ? setCompactionFocus(value) : setMemoryFocus(value)
  const [suggestKeywords, setSuggestKeywords] = createSignal(true)
  const response = createMemo(() => extractReasoning(props.memory))
  const [entry, setEntry] = createStore<AppSchema.MemoryEntry>({
    ...emptyEntry(),
    name: 'Chat Memory',
  })
  const actionsDisabled = () => props.loading || saving()

  createEffect(
    on(
      () => props.show,
      (show) => {
        if (!show) return
        setDestination(props.editContext || !props.canSaveCharacter ? 'chat' : 'character')
        setMemoryFocus(props.defaultFocus || '')
        setCompactionFocus(props.editContext ? existing()?.focus || '' : '')
        setSuggestKeywords(props.keywords.length === 0)
        setEntry({
          ...emptyEntry(),
          name: 'Chat Memory',
          entry: props.editContext ? existing()?.summary || '' : response().content,
          keywords: props.keywords.slice(),
        })
      }
    )
  )

  createEffect(
    on(
      () => props.memory,
      (memory) => setEntry('entry', extractReasoning(memory).content)
    )
  )

  createEffect(() => {
    if (!props.loading) {
      setSuggestKeywords(entry.keywords.every((keyword) => !keyword.trim()))
    }
  })

  createEffect(
    on(
      () => props.keywords,
      (keywords) => setEntry('keywords', keywords.slice())
    )
  )

  const save = async () => {
    const character = props.character
    const memory = extractReasoning(entry.entry).content.trim()
    if (!character || !memory || !entry.name.trim()) return

    setSaving(true)
    if (compact()) {
      if (!props.chat) {
        setSaving(false)
        return
      }
      const latest = chatStore.getState().details[props.chat._id]?.chat || props.chat
      await chatStore.editChat(
        props.chat._id,
        {
          contextCompactions: saveContextCompaction(latest, character._id, {
            messageId: props.messageId,
            summary: memory,
            focus: compactionFocus().trim(),
          }),
        },
        { onSuccess: props.close }
      )
      setSaving(false)
      return
    }
    const characterState = characterStore.getState()
    const latestCharacter =
      characterState.chatChars.map[character._id] ||
      characterState.characters.map[character._id] ||
      character
    const book = latestCharacter.characterBook || {
      ...emptyBook(),
      name: `${character.name} Memories`,
      description: `Memories created from ${character.name}'s chats.`,
    }
    const memoryEntry = {
      ...entry,
      name: entry.name.trim(),
      entry: memory,
      keywords: entry.keywords.map((keyword) => keyword.trim()).filter(Boolean),
    }

    await characterStore.editPartialCharacter(
      character._id,
      {
        characterBook: {
          ...book,
          entries: (book.entries || []).concat(memoryEntry),
        },
      },
      props.close
    )
    setSaving(false)
  }

  return (
    <Modal
      show={props.show}
      close={props.close}
      title={
        <span class="flex items-center gap-2">
          <BookPlus /> {props.editContext ? 'Saved Chat Context' : 'Create Memory'} for{' '}
          {props.character?.name || 'character'}
        </span>
      }
      maxWidth="half"
      maxHeight
      footer={
        <div class="flex w-full items-center gap-2">
          <Button schema="secondary" onClick={props.close} disabled={saving()}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={actionsDisabled() || !extractReasoning(entry.entry).content.trim()}
          >
            {saving()
              ? 'Saving...'
              : compact()
              ? existing()
                ? 'Save Context Changes'
                : 'Use as Chat Context'
              : 'Add Memory'}
          </Button>
          <Show when={compact() && existing()}>
            <Button
              schema="red"
              class="ml-auto"
              disabled={actionsDisabled()}
              onClick={async () => {
                if (!props.chat || !props.character) return
                setSaving(true)
                const latest = chatStore.getState().details[props.chat._id]?.chat || props.chat
                await chatStore.editChat(
                  props.chat._id,
                  {
                    contextCompactions: removeContextCompaction(
                      latest,
                      props.character._id,
                      props.messageId
                    ),
                  },
                  { onSuccess: props.close }
                )
                setSaving(false)
              }}
            >
              Delete
            </Button>
          </Show>
        </div>
      }
    >
      <div class="flex min-h-full flex-col gap-3">
        <Select
          label="Save to"
          value={destination()}
          disabled={actionsDisabled() || props.editContext}
          items={[
            ...(props.canSaveCharacter
              ? [{ label: 'Character memory book', value: 'character' }]
              : []),
            { label: 'Chat context (compact history)', value: 'chat' },
          ]}
          onChange={(item) => {
            setDestination(item.value)
            setEntry('entry', item.value === 'chat' ? existing()?.summary || '' : '')
            if (item.value === 'chat' && existing()) setCompactionFocus(existing()?.focus || '')
          }}
        />
        <Show when={compact()}>
          <div class="text-sm">
            Replaces this participant's context through the selected message. Original messages stay
            in the chat. Earlier entries stay available for review. The latest entry on the active
            branch is used for this participant.
          </div>
        </Show>
        <Show when={!compact()}>
          <TextInput
            label="Entry Name"
            value={entry.name}
            required
            onChange={(event) => setEntry('name', event.currentTarget.value)}
          />
          <div class="flex shrink-0 items-center gap-3">
            <label for="create-memory-suggest-keywords" class="cursor-pointer">
              Suggest Keywords
            </label>
            <Toggle
              fieldName="create-memory-suggest-keywords"
              value={suggestKeywords()}
              onChange={setSuggestKeywords}
            />
          </div>
          <TextInput
            prelabel="Keywords"
            placeholder="Comma separated words. E.g.: place, person, event"
            value={entry.keywords.join(',')}
            onChange={(event) => setEntry('keywords', event.currentTarget.value.split(','))}
          />
          <div class="flex flex-row gap-4">
            <TextInput
              prelabel="Priority"
              type="number"
              value={entry.priority}
              onChange={(event) => setEntry('priority', +event.currentTarget.value)}
            />
            <TextInput
              prelabel="Weight"
              type="number"
              value={entry.weight}
              onChange={(event) => setEntry('weight', +event.currentTarget.value)}
            />
          </div>
        </Show>
        <TextInput
          prelabel="Focus"
          placeholder="Optional guidance for what the memory should emphasize"
          value={focus()}
          onChange={(event) => setFocus(event.currentTarget.value)}
        />
        <div>
          <Button
            onClick={() => props.generate(focus(), !compact() && suggestKeywords(), compact())}
            disabled={actionsDisabled()}
          >
            {compact() && existing() ? 'Regenerate' : 'Generate'}
          </Button>
        </div>
        <div class="flex shrink-0 grow flex-col">
          <div class="pb-1">Memory</div>
          <Thinking text={response().thoughts.join('\n\n')} />
          <Show
            when={!props.loading}
            fallback={
              <div
                class="form-field text-900 rendered-markdown min-h-[160px] flex-1 overflow-auto rounded-md border border-[var(--bg-600)] px-4 py-2"
                innerHTML={Purify.sanitize(markdown.makeHtml(entry.entry || 'Compiling memory...'))}
              />
            }
          >
            <TextInput
              isMultiline
              textarea={{ 'aria-label': 'Memory' }}
              value={entry.entry}
              placeholder="Memory entry"
              parentClass="flex min-h-[160px] shrink-0 grow flex-col"
              class="min-h-[160px] flex-1"
              required
              resizable
              onChange={(event) => setEntry('entry', event.currentTarget.value)}
            />
          </Show>
        </div>
        <Show when={props.loading}>
          <div class="text-600 text-sm">Compiling the conversation from this perspective…</div>
        </Show>
        <Show when={!compact()}>
          <div class="flex shrink-0 items-center gap-3">
            <label for="create-memory-enabled" class="cursor-pointer">
              Add Memory as Enabled
            </label>
            <Toggle
              fieldName="create-memory-enabled"
              value={entry.enabled}
              onChange={(enabled) => setEntry('enabled', enabled)}
            />
          </div>
        </Show>
      </div>
    </Modal>
  )
}
