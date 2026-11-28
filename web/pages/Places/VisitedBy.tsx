import { For, Show, createMemo, createResource, createSignal } from 'solid-js'
import { Plus, RefreshCcw, Trash, UserRound } from 'lucide-solid'
import { AppSchema } from '/common/types'
import { PlaceVisitor } from '/common/places'
import { getPlaceVisitors, setCharacterPlaceVisit } from '/web/store/data/places'
import Button from '/web/shared/Button'
import Select from '/web/shared/Select'
import { getAssetUrl } from '/web/shared/util'

export function VisitedBy(props: {
  placeId?: string
  active: boolean
  disabled: boolean
  onChange: (place: AppSchema.Place) => void
  onBusyChange: (busy: boolean) => void
}) {
  const [data, { refetch, mutate }] = createResource(
    () => (props.active && props.placeId ? props.placeId : false),
    getPlaceVisitors
  )
  const [selected, setSelected] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  const visited = createMemo(() =>
    (data()?.characters || []).filter((char) => !!data()?.place.visits?.[char._id])
  )
  const available = createMemo(() =>
    (data()?.characters || []).filter(
      (char) => !char.unavailable && !data()?.place.visits?.[char._id]
    )
  )
  const label = (char: PlaceVisitor) =>
    char.chatName ? `${char.name} (${char.chatName})` : char.name

  async function change(character: PlaceVisitor, visit: boolean) {
    const placeId = props.placeId
    if (!placeId || busy() || props.disabled) return
    if (visit && data()?.place.visits?.[character._id]) {
      setError('This character is already in the visitor list.')
      return
    }
    setBusy(true)
    props.onBusyChange(true)
    setError('')
    try {
      const saved = await setCharacterPlaceVisit(placeId, character._id, visit, character.chatId)
      if (props.placeId !== placeId) return
      mutate((prev) => (prev ? { ...prev, place: saved } : prev))
      props.onChange(saved)
      setSelected('')
    } catch (error: any) {
      setError(error.message)
    } finally {
      setBusy(false)
      props.onBusyChange(false)
    }
  }

  return (
    <section class="flex flex-col gap-3">
      <h2 class="font-bold">Visited by</h2>
      <p class="text-sm">
        These characters can recall this place. Visit changes save immediately and also appear in
        each character’s Places tab.
      </p>
      <Show when={props.placeId} fallback={<p>Save the place first to manage its visitors.</p>}>
        <div class="flex flex-wrap items-center gap-2">
          <Select
            fieldName="placeVisitor"
            disabled={props.disabled || busy() || data.loading}
            value={selected()}
            items={[
              { value: '', label: 'Select a character…' },
              ...available().map((char) => ({ value: char._id, label: label(char) })),
            ]}
            onChange={(item) => setSelected(item.value)}
          />
          <Button
            schema="secondary"
            disabled={
              props.disabled ||
              busy() ||
              data.loading ||
              !available().some((char) => char._id === selected())
            }
            onClick={() => {
              const char = available().find((char) => char._id === selected())
              if (char) change(char, true)
            }}
          >
            <Plus size={16} />
            Add visitor
          </Button>
          <Button
            schema="secondary"
            ariaLabel="Refresh visitors"
            disabled={props.disabled || busy() || data.loading}
            onClick={() => refetch()}
          >
            <RefreshCcw size={16} />
          </Button>
        </div>
        <Show when={data.loading && !data()}>
          <p>Loading visitors…</p>
        </Show>
        <Show when={error() || data.error}>
          <p role="alert">{error() || data.error?.message}</p>
        </Show>
        <Show when={data() && !visited().length}>
          <p>No visits recorded.</p>
        </Show>
        <Show when={data() && !available().length}>
          <p class="text-sm">No additional characters available.</p>
        </Show>
        <ul class="flex flex-col gap-2" aria-label="Place visitors">
          <For each={visited()}>
            {(char) => (
              <li class="flex items-center gap-3 rounded border border-[var(--bg-500)] p-3">
                <Show when={char.avatar} fallback={<UserRound size={24} class="shrink-0" />}>
                  <img
                    class="h-10 w-10 shrink-0 rounded object-cover"
                    src={getAssetUrl(char.avatar!)}
                    alt=""
                  />
                </Show>
                <div class="min-w-0 flex-1">
                  <div class="font-bold">{label(char)}</div>
                  <div class="text-600 text-sm">
                    First visited {new Date(data()!.place.visits![char._id]).toLocaleString()}
                  </div>
                  <Show when={char.unavailable}>
                    <div class="text-600 text-sm">Character no longer available</div>
                  </Show>
                </div>
                <Button
                  size="sm"
                  schema="red"
                  ariaLabel={`Remove visitor ${char.name}`}
                  disabled={props.disabled || busy()}
                  onClick={() => change(char, false)}
                >
                  <Trash size={16} />
                  <span class="hidden sm:inline">Remove</span>
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}
