import { Show, createSignal } from 'solid-js'
import { ImagePlus, Settings } from 'lucide-solid'
import { AppSchema } from '/common/types'
import { PlaceInput, toPlaceInput } from '/common/places'
import Modal from '/web/shared/Modal'
import Button from '/web/shared/Button'
import TextInput from '/web/shared/TextInput'
import TagInput from '/web/shared/TagInput'
import FileInput from '/web/shared/FileInput'
import { Toggle } from '/web/shared/Toggle'
import { imageStore, toastStore } from '/web/store'
import { getAssetUrl } from '/web/shared/util'
import Tabs, { useTabs } from '/web/shared/Tabs'
import { VariableInstances } from '/web/shared/VariableInstances'
import { VisitedBy } from './VisitedBy'

export function PlaceEditor(props: {
  place?: AppSchema.Place
  initialFolder: string
  tags: string[]
  busy: boolean
  onVisitChange: (place: AppSchema.Place) => void
  close: () => void
  save: (value: PlaceInput, id?: string) => void
}) {
  const [value, setValue] = createSignal<PlaceInput>(
    props.place
      ? toPlaceInput(props.place)
      : {
          name: '',
          description: '',
          keywords: [],
          folder: props.initialFolder,
          tags: [],
          favorite: false,
        }
  )
  const hasKeywords = () => value().keywords?.some((keyword) => keyword.trim()) === true
  const tabs = useTabs(['General', 'Variables', 'Visited by'])
  const [visitsBusy, setVisitsBusy] = createSignal(false)
  const update = (patch: Partial<PlaceInput>) => setValue((prev) => ({ ...prev, ...patch }))
  const generateImage = () => {
    imageStore.openImageGen({
      prompt:
        value().imagePrompt || [value().name, value().description].filter(Boolean).join('\n\n'),
      handler: {
        text: 'Use for Place',
        schema: 'primary',
        onClick: (image) => {
          if (!image?.reel.state.image) {
            toastStore.warn('Generate or select an image first')
            return
          }
          update({ avatar: image.reel.state.image, imagePrompt: image.prompt })
          imageStore.closeImageGen()
        },
      },
    })
  }

  return (
    <Modal
      title={props.place ? `Editing: ${props.place.name}` : 'Create Place'}
      ariaLabel={props.place ? 'Edit place' : 'Create place'}
      show
      close={props.close}
      maxWidth="half"
      onSubmit={(event) => {
        event.preventDefault()
        if (visitsBusy() || !hasKeywords()) return
        props.save(value(), props.place?._id)
      }}
      footer={
        <>
          <Button schema="secondary" onClick={props.close}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={props.busy || visitsBusy() || !value().name.trim() || !hasKeywords()}
          >
            {props.place ? 'Update' : 'Create'}
          </Button>
        </>
      }
    >
      <Tabs tabs={tabs.tabs()} selected={tabs.selected} select={tabs.select} class="mb-3" />
      <div class="flex flex-col gap-4" classList={{ hidden: tabs.current() !== 'General' }}>
        <TextInput
          fieldName="name"
          label="Name"
          required
          value={value().name}
          onChange={(e) => update({ name: e.currentTarget.value })}
        />
        <TextInput
          fieldName="description"
          label="Description"
          isMultiline
          value={value().description}
          onChange={(e) => update({ description: e.currentTarget.value })}
          helperText="Location details included in the current scene and recalled by characters who have visited."
        />
        <TextInput
          fieldName="keywords"
          label="Keywords"
          required
          value={(value().keywords || []).join(',')}
          placeholder="harbor, lighthouse, red docks"
          helperText="Comma-separated triggers for recalling this place after a visit. Uses memory-book matching, including * and ? wildcards."
          onChange={(event) => update({ keywords: event.currentTarget.value.split(',') })}
        />
        <Show when={value().avatar}>
          <img
            src={getAssetUrl(value().avatar!)}
            alt="Place preview"
            class="h-40 w-full rounded-lg object-cover"
          />
        </Show>
        <TextInput
          fieldName="avatar"
          label="Image URL"
          value={value().avatar || ''}
          onChange={(e) => update({ avatar: e.currentTarget.value })}
        />
        <div class="flex flex-wrap gap-2">
          <Button onClick={generateImage} disabled={props.busy}>
            <ImagePlus size={16} /> Generate Image
          </Button>
          <Button
            schema="secondary"
            onClick={() => imageStore.imageSettings(true)}
            disabled={props.busy}
          >
            <Settings size={16} /> Image Settings
          </Button>
        </div>
        <div class="flex gap-2">
          <FileInput
            fieldName="placeImage"
            accept="image/png,image/jpeg,image/webp"
            onUpdate={(files) => files[0] && update({ avatar: files[0].content })}
          >
            Upload image
          </FileInput>
          <Show when={value().avatar}>
            <Button schema="secondary" onClick={() => update({ avatar: '' })}>
              Remove image
            </Button>
          </Show>
        </div>
        <TagInput
          fieldName="tags"
          label="Tags"
          availableTags={props.tags}
          value={value().tags || []}
          onSelect={(tags) => update({ tags })}
        />
        <TextInput
          fieldName="folder"
          label="Folder"
          value={value().folder || '/'}
          onChange={(e) => update({ folder: e.currentTarget.value })}
          helperText="Use / for root or a path such as /Cities/Harbors/."
        />
        <Toggle
          fieldName="favorite"
          label="Favorite"
          value={!!value().favorite}
          onChange={(favorite) => update({ favorite })}
        />
      </div>
      <div classList={{ hidden: tabs.current() !== 'Variables' }}>
        <VariableInstances
          value={value().variables}
          update={(variables) => update({ variables })}
        />
      </div>
      <div classList={{ hidden: tabs.current() !== 'Visited by' }}>
        <VisitedBy
          placeId={props.place?._id}
          active={tabs.current() === 'Visited by'}
          disabled={props.busy}
          onChange={props.onVisitChange}
          onBusyChange={setVisitsBusy}
        />
      </div>
    </Modal>
  )
}
