import '../Character/components/characters.css'
import { Show, createSignal } from 'solid-js'
import { createDraggable } from '@thisbeyond/solid-dnd'
import {
  Copy,
  Download,
  Edit,
  FolderInput,
  GripHorizontal,
  MapPin,
  MoreHorizontal,
  Star,
  Trash,
} from 'lucide-solid'
import { AppSchema } from '/common/types'
import Button from '/web/shared/Button'
import { DropMenu } from '/web/shared/DropMenu'
import { getAssetUrl } from '/web/shared/util'

export function PlaceEntry(props: {
  place: AppSchema.Place
  view: 'list' | 'cards' | 'folders'
  selecting: boolean
  selected: boolean
  busy: boolean
  select: () => void
  edit: () => void
  favorite: () => void
  download: () => void
  duplicate: () => void
  remove: () => void
  move: () => void
}) {
  const drag = createDraggable(props.place._id, props.place)
  const [menu, setMenu] = createSignal(false)
  const card = () => props.view === 'cards'
  const actions = () => (
    <>
      <button
        type="button"
        class="icon-button"
        disabled={props.busy}
        aria-label={`${props.place.favorite ? 'Unfavorite' : 'Favorite'} place ${props.place.name}`}
        onClick={props.favorite}
      >
        <Star size={16} classList={{ 'fill-[var(--text-900)]': props.place.favorite }} />
      </button>
      <button
        type="button"
        class="icon-button"
        aria-label={`Download place ${props.place.name}`}
        onClick={props.download}
      >
        <Download size={16} />
      </button>
      <button
        type="button"
        class="icon-button"
        aria-label={`Edit place ${props.place.name}`}
        onClick={props.edit}
      >
        <Edit size={16} />
      </button>
      <button
        type="button"
        class="icon-button"
        disabled={props.busy}
        aria-label={`Duplicate place ${props.place.name}`}
        onClick={props.duplicate}
      >
        <Copy size={16} />
      </button>
      <button
        type="button"
        class="icon-button"
        disabled={props.busy}
        aria-label={`Delete place ${props.place.name}`}
        onClick={props.remove}
      >
        <Trash size={16} />
      </button>
    </>
  )
  return (
    <article
      class={
        card()
          ? 'bg-800 flex flex-col rounded-lg border border-[var(--bg-700)]'
          : 'charlist select-none items-center rounded-md border border-[var(--bg-800)] px-2 hover:border-[var(--bg-600)]'
      }
    >
      <Show when={props.selecting}>
        <label class="flex items-center gap-2 p-1 text-sm">
          <input
            type="checkbox"
            aria-label={`Select place ${props.place.name}`}
            checked={props.selected}
            onChange={props.select}
          />
          <Show when={card()}>Select</Show>
        </label>
      </Show>
      <Show when={!card() && !props.selecting}>
        <div
          ref={(ref) => drag(ref)}
          class="charlist__grab cursor-grab"
          style={{ 'touch-action': 'none' }}
          title="Drag to move place to a folder"
        >
          <GripHorizontal size={20} color="var(--bg-500)" />
        </div>
      </Show>
      <button
        type="button"
        onClick={props.edit}
        class={
          card()
            ? 'flex w-full flex-col text-left'
            : 'charlist__content ellipsis flex min-w-0 items-center gap-2 text-left'
        }
        aria-label={`Open place ${props.place.name}`}
      >
        <Show
          when={props.place.avatar}
          fallback={
            <div
              class={
                card()
                  ? 'bg-700 flex h-32 w-full items-center justify-center rounded-t-lg'
                  : 'bg-700 flex h-8 w-8 shrink-0 items-center justify-center rounded-full'
              }
            >
              <MapPin size={card() ? 28 : 20} />
            </div>
          }
        >
          <img
            src={getAssetUrl(props.place.avatar!)}
            alt=""
            class={
              card()
                ? 'h-32 w-full rounded-t-lg object-cover'
                : 'h-8 w-8 shrink-0 rounded-full object-cover'
            }
          />
        </Show>
        <div class={card() ? 'w-full p-2' : 'flex min-w-0 flex-col py-1'}>
          <div class="truncate">{props.place.name}</div>
          <Show when={props.place.description}>
            <div class={card() ? 'text-600 line-clamp-3 text-sm' : 'text-600 truncate text-sm'}>
              {props.place.description}
            </div>
          </Show>
        </div>
      </button>
      <div class={card() ? 'flex items-center justify-between gap-2 p-2' : 'charlist__options'}>
        <div class="hidden items-center gap-2 sm:flex">{actions()}</div>
        <button
          type="button"
          class="icon-button sm:hidden"
          aria-label={`Actions for place ${props.place.name}`}
          onClick={() => setMenu(true)}
        >
          <MoreHorizontal size={20} />
        </button>
        <Show when={card()}>
          <button
            type="button"
            class="icon-button hidden sm:block"
            aria-label={`Move place ${props.place.name} to folder`}
            onClick={props.move}
          >
            <FolderInput size={16} />
          </button>
        </Show>
        <DropMenu show={menu()} close={() => setMenu(false)} horz="left" vert="down">
          <div class="flex flex-col gap-2 p-2">
            <Button
              size="sm"
              onClick={() => {
                setMenu(false)
                props.favorite()
              }}
            >
              {props.place.favorite ? 'Unfavorite' : 'Favorite'}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setMenu(false)
                props.download()
              }}
            >
              Download
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setMenu(false)
                props.edit()
              }}
            >
              Edit
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setMenu(false)
                props.duplicate()
              }}
            >
              Duplicate
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setMenu(false)
                props.move()
              }}
            >
              Move to folder
            </Button>
            <Button
              size="sm"
              schema="red"
              onClick={() => {
                setMenu(false)
                props.remove()
              }}
            >
              Delete
            </Button>
          </div>
        </DropMenu>
      </div>
    </article>
  )
}
