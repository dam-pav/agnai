import { Component, createMemo, Show } from 'solid-js'
import Purify from 'dompurify'
import { markdown } from './markdown'

const Thinking: Component<{ text: string }> = (props) => {
  const html = createMemo(() => Purify.sanitize(markdown.makeHtml(props.text)))

  return (
    <Show when={!!props.text.trim()}>
      <details class="my-2 min-w-0 shrink-0">
        <summary class="text-600 cursor-pointer py-2 text-sm">Thinking</summary>
        <div
          class="text-600 overflow-x-auto break-words rounded-md border border-[var(--bg-500)] px-3 py-2"
          innerHTML={html()}
        />
      </details>
    </Show>
  )
}

export default Thinking
