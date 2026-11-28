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
import { characterStore } from '/web/store'
import { extractReasoning } from '/common/reasoning'
import Thinking from '/web/shared/Thinking'
import Purify from 'dompurify'

export const CreateMemoryModal: Component<{
  show: boolean
  loading: boolean
  character?: AppSchema.Character
  memory: string
  keywords: string[]
  defaultFocus?: string
  generate: (focus: string, suggestKeywords: boolean) => void
  close: () => void
}> = (props) => {
  const [saving, setSaving] = createSignal(false)
  const [focus, setFocus] = createSignal('')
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
        setFocus(props.defaultFocus || '')
        setSuggestKeywords(props.keywords.length === 0)
        setEntry({
          ...emptyEntry(),
          name: 'Chat Memory',
          entry: response().content,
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
          <BookPlus /> Create Memory for {props.character?.name || 'character'}
        </span>
      }
      maxWidth="half"
      maxHeight
      footer={
        <div class="mr-auto flex gap-2">
          <Button schema="secondary" onClick={props.close} disabled={saving()}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={actionsDisabled() || !extractReasoning(entry.entry).content.trim()}
          >
            {saving() ? 'Saving...' : 'Add Memory'}
          </Button>
        </div>
      }
    >
      <div class="flex min-h-full flex-col gap-3">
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
        <TextInput
          prelabel="Focus"
          placeholder="Optional guidance for what the memory should emphasize"
          value={focus()}
          onChange={(event) => setFocus(event.currentTarget.value)}
        />
        <div>
          <Button
            onClick={() => props.generate(focus(), suggestKeywords())}
            disabled={actionsDisabled()}
          >
            Generate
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
      </div>
    </Modal>
  )
}
