import { A } from '@solidjs/router'
import { For, Show, createMemo, createResource, createSignal } from 'solid-js'
import { MapPin, Plus, RefreshCcw, Trash } from 'lucide-solid'
import { getPlaces, setCharacterPlaceVisit } from '/web/store/data/places'
import Button from '/web/shared/Button'
import Select from '/web/shared/Select'
import { getAssetUrl } from '/web/shared/util'

export function VisitedPlaces(props: { characterId?: string; chatId?: string; active: boolean }) {
  const [places, { refetch, mutate }] = createResource(
    () => (props.active && props.characterId ? props.characterId : false),
    getPlaces
  )
  const [selected, setSelected] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  const visited = createMemo(() =>
    (places() || [])
      .filter((place) => !!place.visits?.[props.characterId!])
      .sort((a, b) => a.name.localeCompare(b.name))
  )
  const available = createMemo(() =>
    (places() || [])
      .filter((place) => !place.visits?.[props.characterId!])
      .sort((a, b) => a.name.localeCompare(b.name))
  )

  async function change(placeId: string, visit: boolean) {
    const characterId = props.characterId
    if (!characterId || busy()) return
    if (visit && visited().some((place) => place._id === placeId)) {
      setError('This place is already in the visited places list.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const saved = await setCharacterPlaceVisit(placeId, characterId, visit, props.chatId)
      // A response for a previously edited character must not update the current editor.
      if (props.characterId !== characterId) return
      mutate((prev = []) => prev.map((place) => (place._id === saved._id ? saved : place)))
      setSelected('')
    } catch (error: any) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="flex flex-col gap-3">
      <h2 class="font-bold">Visited places</h2>
      <p class="text-sm">
        Characters can recall these locations in chats. Adding or removing a visit saves
        immediately.
      </p>
      <Show
        when={props.characterId}
        fallback={<p>Save the character first to manage visited places.</p>}
      >
        <div class="flex flex-wrap items-center gap-2">
          <Select
            fieldName="visitedPlace"
            value={selected()}
            disabled={busy() || places.loading}
            items={[
              { value: '', label: 'Select a place…' },
              ...available().map((place) => ({ value: place._id, label: place.name })),
            ]}
            onChange={(item) => setSelected(item.value)}
          />
          <Button
            schema="secondary"
            disabled={busy() || !available().some((place) => place._id === selected())}
            onClick={() => change(selected(), true)}
          >
            <Plus size={16} />
            Add visited place
          </Button>
          <Button
            schema="secondary"
            ariaLabel="Refresh visited places"
            disabled={busy() || places.loading}
            onClick={() => refetch()}
          >
            <RefreshCcw size={16} />
          </Button>
        </div>
        <Show when={places.loading && !places()}>
          <p>Loading places…</p>
        </Show>
        <Show when={error() || places.error}>
          <p role="alert">{error() || places.error?.message}</p>
        </Show>
        <Show when={places() && !visited().length}>
          <p>No visited places recorded.</p>
        </Show>
        <Show when={places() && !available().length}>
          <p class="text-sm">
            No additional places available.{' '}
            <A class="link" href="/places">
              Manage places
            </A>
          </p>
        </Show>
        <ul class="flex flex-col gap-2" aria-label="Visited places">
          <For each={visited()}>
            {(place) => (
              <li class="flex items-center gap-3 rounded border border-[var(--bg-500)] p-3">
                <Show when={place.avatar} fallback={<MapPin class="shrink-0" size={24} />}>
                  <img
                    class="h-10 w-10 shrink-0 rounded object-cover"
                    src={getAssetUrl(place.avatar!)}
                    alt=""
                  />
                </Show>
                <div class="min-w-0 flex-1">
                  <div class="font-bold">{place.name}</div>
                  <div class="text-600 text-sm">
                    First visited {new Date(place.visits![props.characterId!]!).toLocaleString()}
                  </div>
                </div>
                <Button
                  size="sm"
                  schema="red"
                  ariaLabel={`Remove visited place ${place.name}`}
                  disabled={busy()}
                  onClick={() => change(place._id, false)}
                >
                  <Trash size={16} />
                  <span class="hidden sm:inline">Remove</span>
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}
