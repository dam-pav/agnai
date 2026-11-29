import { For, Show, createEffect, createMemo, createResource, createSignal } from 'solid-js'
import {
  DragDropProvider,
  DragDropSensors,
  DragOverlay,
  createDroppable,
  useDragDropContext,
} from '@thisbeyond/solid-dnd'
import {
  FolderInput,
  GripHorizontal,
  Image,
  Import,
  LayoutList,
  MapPin,
  Plus,
  RefreshCcw,
  SortAsc,
  SortDesc,
} from 'lucide-solid'
import { useSearchParams } from '@solidjs/router'
import { AppSchema } from '/common/types'
import { PlaceInput, exportPlaces, importPlaces, placeFolder, toPlaceInput } from '/common/places'
import { getPlaces, savePlace, deletePlace, updatePlaces } from '../store/data/places'
import { pageStore, toastStore } from '../store'
import { Page } from '../Layout'
import Button from '../shared/Button'
import PageHeader from '../shared/PageHeader'
import TextInput from '../shared/TextInput'
import Select from '../shared/Select'
import TagSelect from '../shared/TagSelect'
import Modal, { HelpModal } from '../shared/Modal'
import FileInput, { FileInputResult } from '../shared/FileInput'
import { ManualPaginate, usePagination } from '../shared/Paginate'
import { prepareJsonHref, setComponentPageTitle, storage } from '../shared/util'
import { isMobile } from '../shared/hooks'
import { PlaceEditor } from './Places/PlaceEditor'
import { PlaceEntry } from './Places/PlaceEntry'

type View = 'list' | 'cards' | 'folders'
type Sort = 'modified' | 'visited' | 'created' | 'name'
type Cache = {
  view: View
  sort: Sort
  direction: 'asc' | 'desc'
  folders: string[]
  filter: string[]
  hidden: string[]
}
const cacheKey = 'agnai-placelist-cache'
const defaults: Cache = {
  view: 'folders',
  sort: 'modified',
  direction: 'desc',
  folders: [],
  filter: [],
  hidden: ['archived'],
}
function getCache(): Cache {
  try {
    return { ...defaults, ...JSON.parse(storage.localGetItem(cacheKey) || '{}') }
  } catch {
    return defaults
  }
}

export default function Places() {
  setComponentPageTitle('Places')
  return (
    <DragDropProvider>
      <DragDropSensors />
      <PlacesRegister />
    </DragDropProvider>
  )
}

function PlacesRegister() {
  const cached = getCache()
  const mobile = isMobile()
  const [places, { refetch, mutate }] = createResource(getPlaces)
  const [query, setQuery] = useSearchParams()
  const [search, setSearch] = createSignal('')
  const [view, setView] = createSignal<View>(
    mobile && cached.view === 'folders' ? 'list' : cached.view
  )
  const [sort, setSort] = createSignal<Sort>(cached.sort)
  const [direction, setDirection] = createSignal(cached.direction)
  const [tagFilter, setTagFilter] = createSignal<string[]>(cached.filter)
  const [hiddenTags, setHiddenTags] = createSignal<string[]>(cached.hidden)
  const [extraFolders, setExtraFolders] = createSignal<string[]>(cached.folders)
  const [multi, setMulti] = createSignal(false)
  const [selected, setSelected] = createSignal<string[]>([])
  const [editor, setEditor] = createSignal<{ place?: AppSchema.Place }>()
  const [importing, setImporting] = createSignal(false)
  const [pendingImport, setPendingImport] = createSignal<PlaceInput[]>([])
  const [importError, setImportError] = createSignal('')
  const [moving, setMoving] = createSignal<{ ids: string[]; path: string }>()
  const [busy, setBusy] = createSignal(false)
  const [dragging, setDragging] = createSignal<AppSchema.Place>()
  const folder = () => placeFolder(query.folder || '/')
  const [, { onDragStart, onDragEnd }] = useDragDropContext()!

  createEffect(() => {
    if (query.create !== 'true') return
    setEditor({})
    setQuery({ create: undefined }, { replace: true })
  })

  createEffect(() =>
    storage.localSetItem(
      cacheKey,
      JSON.stringify({
        view: view(),
        sort: sort(),
        direction: direction(),
        folders: extraFolders(),
        filter: tagFilter(),
        hidden: hiddenTags(),
      })
    )
  )

  const tags = createMemo(() =>
    [...new Set((places() || []).flatMap((place) => place.tags || []))].sort()
  )
  const folders = createMemo(() => {
    const paths = new Set<string>(['/', ...extraFolders()])
    for (const place of places() || []) paths.add(placeFolder(place.folder || '/'))
    for (const path of [...paths]) {
      const parts = path.split('/').filter(Boolean)
      while (parts.length > 1) {
        parts.pop()
        paths.add(placeFolder(parts.join('/')))
      }
    }
    return [...paths].sort()
  })
  const sorted = createMemo(() => {
    const needle = search().trim().toLowerCase()
    const field = sort()
    const sortable = (place: AppSchema.Place) =>
      field === 'name'
        ? place.name.toLowerCase()
        : field === 'created'
        ? place.createdAt
        : field === 'modified'
        ? place.updatedAt
        : Object.values(place.visits || {})
            .sort()
            .at(-1) || ''
    return (places() || [])
      .filter((place) => place.name.toLowerCase().includes(needle))
      .filter(
        (place) => !tagFilter().length || place.tags?.some((tag) => tagFilter().includes(tag))
      )
      .filter((place) => !place.tags?.some((tag) => hiddenTags().includes(tag)))
      .filter((place) => view() !== 'folders' || placeFolder(place.folder || '/') === folder())
      .sort((a, b) => {
        const left = sortable(a),
          right = sortable(b)
        return (
          (left > right ? 1 : left < right ? -1 : a._id.localeCompare(b._id)) *
          (direction() === 'asc' ? 1 : -1)
        )
      })
  })
  const favorites = createMemo(() => sorted().filter((place) => place.favorite))
  const regular = createMemo(() => sorted().filter((place) => !place.favorite))
  const pager = usePagination({ name: 'place-list', items: regular, pageSize: 50 })
  const nextView = (): View =>
    view() === 'list' ? 'cards' : view() === 'cards' && !mobile ? 'folders' : 'list'
  const nextViewLabel = () =>
    nextView() === 'list' ? 'List View' : nextView() === 'cards' ? 'Cards View' : 'Folder View'

  async function run(action: () => Promise<void>) {
    if (busy()) return
    setBusy(true)
    try {
      await action()
      await refetch()
    } catch (error: any) {
      toastStore.error(error.message)
    } finally {
      setBusy(false)
    }
  }
  function confirmDelete(ids: string[]) {
    pageStore.openConfirm({
      message:
        ids.length === 1
          ? 'Delete this place and its visit history?'
          : `Delete ${ids.length} places and their visit history?`,
      onConfirm: () =>
        run(async () => {
          for (const id of ids) await deletePlace(id)
          setSelected((prev) => prev.filter((id) => !ids.includes(id)))
        }),
    })
  }
  async function download(list: AppSchema.Place[]) {
    const link = document.createElement('a')
    link.href = await prepareJsonHref(exportPlaces(list))
    link.download =
      list.length === 1 ? `${list[0].name.replace(/[^a-z0-9_-]/gi, '_')}.place.json` : 'places.json'
    link.click()
  }
  function save(value: PlaceInput, id?: string) {
    run(async () => {
      const saved = await savePlace(value, id)
      // Update the register from the save response before dismissing the editor.
      mutate((prev = []) => [saved, ...prev.filter((place) => place._id !== saved._id)])
      if (view() === 'folders') setQuery({ folder: placeFolder(saved.folder || '/') })
      pager.setPage(1)
      setEditor(undefined)
    })
  }
  function duplicate(place: AppSchema.Place) {
    run(async () => {
      await savePlace({ ...toPlaceInput(place), name: `${place.name} (copy)` })
    })
  }
  function toggleSelected(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }
  function bulkArchive(archive: boolean) {
    run(async () => {
      for (const place of (places() || []).filter((p) => selected().includes(p._id))) {
        const tags = (place.tags || []).filter((tag) => tag !== 'archived')
        await savePlace(
          { ...toPlaceInput(place), tags: archive ? [...tags, 'archived'] : tags },
          place._id
        )
      }
    })
  }
  function chooseFiles(files: FileInputResult[]) {
    setImportError('')
    setPendingImport([])
    try {
      const entries = files.flatMap(({ content }) => {
        const encoded = content.slice(content.indexOf(',') + 1)
        const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))
        return importPlaces(JSON.parse(new TextDecoder().decode(bytes)))
      })
      setPendingImport(entries)
    } catch (error: any) {
      setImportError(error.message)
    }
  }
  function importSelected() {
    run(async () => {
      for (const place of pendingImport()) await savePlace(place)
      setImporting(false)
      setPendingImport([])
    })
  }
  function moveTo(path: string, ids: string[]) {
    run(async () => {
      const normalized = placeFolder(path)
      await updatePlaces(ids, { folder: normalized })
      setExtraFolders((prev) => [...new Set([...prev, normalized])])
      setQuery({ folder: normalized })
      setMoving(undefined)
    })
  }
  onDragStart(({ draggable }) => setDragging(draggable.data as AppSchema.Place))
  onDragEnd(({ draggable, droppable }) => {
    setDragging(undefined)
    if (!droppable || busy()) return
    if (droppable.id === 'place-new-folder') setMoving({ ids: [String(draggable.id)], path: '' })
    else moveTo(String(droppable.data.path), [String(draggable.id)])
  })

  const entry = (place: AppSchema.Place) => (
    <PlaceEntry
      place={place}
      view={view()}
      busy={busy()}
      selecting={multi()}
      selected={selected().includes(place._id)}
      select={() => toggleSelected(place._id)}
      edit={() => setEditor({ place })}
      favorite={() => run(() => updatePlaces([place._id], { favorite: !place.favorite }))}
      download={() => download([place])}
      duplicate={() => duplicate(place)}
      remove={() => confirmDelete([place._id])}
      move={() => setMoving({ ids: [place._id], path: place.folder || '/' })}
    />
  )

  return (
    <Page>
      <PageHeader
        title="Places"
        subtitle={
          <div class="flex gap-2 text-base">
            <Button
              size="sm"
              ariaLabel="Import places"
              disabled={busy()}
              onClick={() => {
                setImportError('')
                setPendingImport([])
                setImporting(true)
              }}
            >
              <Import />
              <span class="hidden sm:inline">Import</span>
            </Button>
            <Button size="sm" ariaLabel="Create place" onClick={() => setEditor({})}>
              <Plus />
              <span class="hidden sm:inline">Create</span>
            </Button>
            <Button size="sm" class="!h-[32px]" onClick={() => setMulti(true)}>
              Select
            </Button>
            <Button
              size="sm"
              ariaLabel="Refresh places"
              disabled={busy() || places.loading}
              onClick={() => refetch()}
            >
              <RefreshCcw />
            </Button>
          </div>
        }
      />
      <div class="ma mb-2 flex justify-between gap-2">
        <div class="flex flex-wrap">
          <div class="m-1 ml-0 mr-1">
            <TextInput
              fieldName="search"
              placeholder="Search by name..."
              onChange={(e) => setSearch(e.currentTarget.value)}
            />
          </div>
          <div class="flex flex-wrap">
            <Select
              class="m-1 ml-0 bg-[var(--bg-600)]"
              fieldName="sortBy"
              items={[
                { value: 'modified', label: 'Last Modified' },
                { value: 'visited', label: 'Latest Recorded Visit' },
                { value: 'created', label: 'Created' },
                { value: 'name', label: 'Name' },
              ]}
              value={sort()}
              onChange={(item) => setSort(item.value as Sort)}
            />
            <div class="mr-1 py-1">
              <Button
                schema="secondary"
                class="rounded-xl"
                ariaLabel="Reverse sort order"
                onClick={() => setDirection(direction() === 'asc' ? 'desc' : 'asc')}
              >
                {direction() === 'asc' ? <SortAsc /> : <SortDesc />}
              </Button>
            </div>
          </div>
          <TagSelect
            model={{
              filter: tagFilter(),
              hidden: hiddenTags(),
              tags: [...new Set(['archived', ...tags()])].map((tag) => ({
                tag,
                count: (places() || []).filter((place) => place.tags?.includes(tag)).length,
              })),
              reset: () => {
                setTagFilter([])
                setHiddenTags(['archived'])
              },
              toggle: (tag) => {
                if (tagFilter().includes(tag)) {
                  setTagFilter((prev) => prev.filter((value) => value !== tag))
                  setHiddenTags((prev) => [...prev, tag])
                } else if (hiddenTags().includes(tag))
                  setHiddenTags((prev) => prev.filter((value) => value !== tag))
                else setTagFilter((prev) => [...prev, tag])
              },
            }}
          />
        </div>
        <div class="py-1">
          <Button
            schema="secondary"
            ariaLabel={nextViewLabel()}
            onClick={() => setView(nextView())}
          >
            <span class="hidden sm:block">{nextViewLabel()}</span>
            {nextView() === 'list' ? <LayoutList /> : <Image />}
          </Button>
        </div>
      </div>
      <Show when={multi()}>
        <div class="py-1">
          <div class="text-500 text-xs font-bold">Selected: {selected().length || 'None'}</div>
          <div class="flex flex-wrap items-center gap-2 text-base">
            <Button
              size="sm"
              schema="error"
              disabled={busy() || !selected().length}
              onClick={() => confirmDelete(selected())}
            >
              Delete
            </Button>
            <Button
              size="sm"
              disabled={busy() || !selected().length}
              onClick={() => bulkArchive(true)}
            >
              Archive
            </Button>
            <Button
              size="sm"
              disabled={busy() || !selected().length}
              onClick={() => bulkArchive(false)}
            >
              Unarchive
            </Button>
            <Button
              size="sm"
              disabled={!selected().length}
              onClick={() =>
                download((places() || []).filter((place) => selected().includes(place._id)))
              }
            >
              Download
            </Button>
            <Button
              size="sm"
              disabled={busy() || !selected().length}
              onClick={() => setMoving({ ids: selected(), path: '' })}
            >
              <FolderInput size={16} />
              Move
            </Button>
            <Button
              size="sm"
              schema="secondary"
              onClick={() => {
                setMulti(false)
                setSelected([])
              }}
            >
              Done
            </Button>
          </div>
        </div>
      </Show>
      <div class="flex justify-center pb-2">
        <ManualPaginate pager={pager} />
      </div>
      <Show when={places.error}>
        <p role="alert">Could not load places: {places.error?.message}</p>
        <Button onClick={() => refetch()}>Retry</Button>
      </Show>
      <div class="flex w-full gap-2">
        <Show when={view() === 'folders'}>
          <aside
            class="flex w-32 shrink-0 flex-col gap-1 overflow-y-auto sm:w-[200px]"
            aria-label="Place folders"
          >
            <HelpModal title="Folders Guide" cta={<Button size="pill">Folders Guide</Button>}>
              <div class="flex flex-col gap-2">
                <p>Drag the grip beside a place to a folder to move it.</p>
                <p>Drop a place on + New Folder to create a folder.</p>
                <p>
                  Use the Folder field when editing a place, or Select and Move to move several
                  places.
                </p>
              </div>
            </HelpModal>
            <NewFolderDrop busy={busy()} open={() => setMoving({ ids: [], path: '' })} />
            <For each={folders()}>
              {(path) => (
                <FolderDrop
                  path={path}
                  selected={folder() === path}
                  select={() => setQuery({ folder: path })}
                />
              )}
            </For>
          </aside>
        </Show>
        <section class="min-w-0 flex-1" aria-label="Places register">
          <Show when={places.loading && !places()}>
            <p>Loading places…</p>
          </Show>
          <Show when={places() && !sorted().length}>
            <div class="mt-16 flex flex-wrap justify-center text-xl">
              No places found.&nbsp;
              <button type="button" class="link" onClick={() => setEditor({})}>
                Create a place
              </button>
              &nbsp;or adjust your filters.
            </div>
          </Show>
          <Show when={favorites().length}>
            <h2 class="text-xl font-bold">Favorites</h2>
            <div
              class={
                view() === 'cards'
                  ? 'grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2 py-2'
                  : 'flex flex-col gap-1'
              }
            >
              <For each={favorites()}>{entry}</For>
            </div>
            <Show when={pager.items().length}>
              <hr class="my-2 border-[var(--bg-800)]" />
            </Show>
          </Show>
          <div
            class={
              view() === 'cards'
                ? 'grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2 py-2'
                : 'flex flex-col gap-1'
            }
          >
            <For each={pager.items()}>{entry}</For>
          </div>
        </section>
      </div>
      <div class="flex justify-center pb-5 pt-2">
        <ManualPaginate pager={pager} />
      </div>
      <Show when={editor()}>
        {(state) => (
          <PlaceEditor
            place={state().place}
            initialFolder={view() === 'folders' ? folder() : '/'}
            tags={tags()}
            busy={busy()}
            close={() => setEditor(undefined)}
            save={save}
            onVisitChange={(saved) =>
              mutate((prev = []) => prev.map((place) => (place._id === saved._id ? saved : place)))
            }
          />
        )}
      </Show>
      <Modal
        title="Import Places"
        ariaLabel="Import places"
        show={importing()}
        close={() => setImporting(false)}
        maxWidth="half"
        footer={
          <>
            <Button schema="secondary" onClick={() => setImporting(false)}>
              Cancel
            </Button>
            <Button disabled={busy() || !pendingImport().length} onClick={importSelected}>
              Import {pendingImport().length || ''}
            </Button>
          </>
        }
      >
        <p>Choose place JSON files. Imported places start with no recorded visits.</p>
        <FileInput
          fieldName="placeImport"
          accept="application/json,.json"
          multiple
          onUpdate={chooseFiles}
        >
          Choose files
        </FileInput>
        <Show when={importError()}>
          <p role="alert">{importError()}</p>
        </Show>
        <For each={pendingImport()}>
          {(place) => (
            <div class="flex items-center gap-2 py-1">
              <MapPin size={16} />
              {place.name}
            </div>
          )}
        </For>
      </Modal>
      <Show when={moving()}>
        {(state) => (
          <Modal
            title={state().ids.length ? 'Move Places to Folder' : 'New Folder'}
            ariaLabel="Place folder"
            show
            close={() => setMoving(undefined)}
            maxWidth="half"
            onSubmit={(event) => {
              event.preventDefault()
              moveTo(state().path, state().ids)
            }}
            footer={
              <>
                <Button schema="secondary" onClick={() => setMoving(undefined)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy() || !state().path.trim()}>
                  Save
                </Button>
              </>
            }
          >
            <TextInput
              fieldName="placeFolder"
              label="Folder path"
              value={state().path}
              placeholder="/Cities/Harbors/"
              onChange={(e) => setMoving({ ...state(), path: e.currentTarget.value })}
            />
          </Modal>
        )}
      </Show>
      <Show when={dragging()}>
        <DragOverlay>
          <div class="bg-900 flex items-center gap-2 rounded-md border border-[var(--bg-500)] p-2">
            <GripHorizontal size={16} />
            {dragging()?.name}
          </div>
        </DragOverlay>
      </Show>
    </Page>
  )
}

function FolderDrop(props: { path: string; selected: boolean; select: () => void }) {
  const drop = createDroppable(`place-folder:${props.path}`, { path: props.path })
  const depth = () => props.path.split('/').filter(Boolean).length
  return (
    <button
      type="button"
      ref={(ref) => drop(ref)}
      onClick={props.select}
      class="my-1 flex w-full items-center gap-1 text-left"
      aria-current={props.selected ? 'location' : undefined}
      style={{ 'padding-left': `${Math.max(0, depth() - 1) * 8}px` }}
      classList={{
        'text-[var(--hl-300)]': props.selected || drop.isActiveDroppable,
        underline: drop.isActiveDroppable,
      }}
    >
      <span>{props.selected ? '•' : '○'}</span>
      <span class="truncate">{props.path === '/' ? 'root' : props.path.slice(1, -1)}</span>
    </button>
  )
}
function NewFolderDrop(props: { busy: boolean; open: () => void }) {
  const drop = createDroppable('place-new-folder')
  return (
    <button
      type="button"
      ref={(ref) => drop(ref)}
      class="text-500 text-left"
      classList={{
        'text-[var(--hl-500)]': drop.isActiveDroppable,
        underline: drop.isActiveDroppable,
      }}
      disabled={props.busy}
      onClick={props.open}
    >
      + New Folder
    </button>
  )
}
