import { For, Show, createMemo, createResource } from 'solid-js'
import { ChevronDown } from 'lucide-solid'
import { AppSchema } from '/common/types'
import { getChatPlaces, recordImpersonatedPlaceVisit } from '/web/store/data/places'
import { characterStore, chatStore } from '/web/store'

export function CurrentPlace(props: { chat: AppSchema.Chat; isOwner: boolean }) {
  const characters = characterStore((s) => ({
    impersonating: s.impersonating,
    impersonatingChatId: s.impersonatingChatId,
  }))
  const visitKey = createMemo(() => {
    const characterId = characters.impersonating?._id
    if (
      !props.chat.currentPlaceId ||
      !characterId ||
      characters.impersonatingChatId !== props.chat._id
    )
      return false
    return JSON.stringify([props.chat._id, props.chat.currentPlaceId, characterId])
  })
  const [visit] = createResource(visitKey, async (key) => {
    const [chatId, currentPlaceId, characterId] = JSON.parse(key) as string[]
    await recordImpersonatedPlaceVisit({ ...props.chat, _id: chatId, currentPlaceId }, characterId)
  })
  const [places] = createResource(
    () => [props.chat._id, props.chat.currentPlaceId] as const,
    ([id]) => getChatPlaces(id)
  )
  return (
    <div class="relative w-24 shrink-0 overflow-hidden rounded-xl sm:w-40">
      <select
        id="current-chat-place"
        aria-label="Current location"
        title={places.error ? 'Could not load places.' : 'Current location'}
        class="form-field h-[40px] w-full min-w-0 cursor-pointer appearance-none truncate rounded-xl border-0 bg-[var(--hl-700)] py-2 pl-3 pr-8 text-sm text-white shadow-none"
        style={{ color: !props.chat.currentPlaceId ? 'rgb(255 255 255 / 0.7)' : undefined }}
        disabled={!props.isOwner || places.loading || !!places.error}
        value={props.chat.currentPlaceId || ''}
        onChange={(event) =>
          chatStore.editChat(
            props.chat._id,
            { currentPlaceId: event.currentTarget.value },
            { quiet: true }
          )
        }
      >
        <option class="text-white" value="" selected={!props.chat.currentPlaceId}>
          No place
        </option>
        <For each={places()}>
          {(place) => (
            <option
              class="text-white"
              value={place._id}
              selected={props.chat.currentPlaceId === place._id}
            >
              {place.name}
            </option>
          )}
        </For>
      </select>
      <div class="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-white">
        <ChevronDown />
      </div>
      <Show when={places.error}>
        <span class="sr-only" role="alert">
          Could not load places.
        </span>
      </Show>
      <Show when={visit.error}>
        <span class="sr-only" role="alert">
          Could not record the impersonated character's visit.
        </span>
      </Show>
    </div>
  )
}
