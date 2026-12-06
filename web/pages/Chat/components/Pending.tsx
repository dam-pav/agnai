import { Component, Show } from 'solid-js'
import Message from './Message'
import { PresetContext } from '/web/store/preset-context'
import { ChatContext } from '/web/store/context'
import { responseStore } from '/web/store'
import { Copy } from '/web/shared/Copy'
import Button from '/web/shared/Button'
import { extractReasoning } from '/common/reasoning'

export const PendingMessages: Component<{
  ctx: ChatContext
  impersonateId?: string
  userId?: string
  handle: string
  isPaneOpen: boolean
  preset: PresetContext
}> = (props) => {
  const response = responseStore((s) => ({
    waiting: s.waiting,
    partial: s.partial,
    retrying: s.retrying,
    failedResponses: s.failedResponses,
  }))

  return (
    <>
      <Show when={response.failedResponses?.[props.ctx.chat?._id || '']}>
        {(failed) => (
          <div class="flex flex-col gap-3 rounded border border-[var(--bg-500)] p-3">
            <div role="alert">
              <div>Response could not be saved.</div>
              <div class="whitespace-pre-wrap break-words">{failed().error}</div>
            </div>
            <div class="flex items-center gap-3">
              <Show when={failed().text}>
                <Copy text={failed().text}>Copy response</Copy>
              </Show>
              <Button
                schema="secondary"
                onClick={() => {
                  const next = { ...response.failedResponses }
                  delete next[props.ctx.chat?._id || '']
                  responseStore.setState({ failedResponses: next })
                }}
              >
                Dismiss
              </Button>
            </div>
            <pre class="whitespace-pre-wrap font-[inherit]">
              {extractReasoning(failed().text, { tags: props.preset.current?.reasoning }).content}
            </pre>
            <Show when={failed().rawOutput}>
              {(rawOutput) => (
                <details>
                  <summary class="cursor-pointer">Raw model output</summary>
                  <Copy text={rawOutput()}>Copy raw output</Copy>
                  <pre class="whitespace-pre-wrap break-words">{rawOutput()}</pre>
                </details>
              )}
            </Show>
          </div>
        )}
      </Show>
      <Show when={props.ctx.flags.debug && false}>
        <div class="flex flex-col">
          <div>
            Retrying: <code>{(!!response.retrying).toString()}</code>
          </div>
          <div>
            Waiting: <code>{(!!response.waiting).toString()}</code>
          </div>
          <div>
            Chat ID:{' '}
            <code>
              {(!!response.waiting && response.waiting.chatId === props.ctx.chat?._id).toString()}
            </code>
          </div>
        </div>
      </Show>
      <Show
        when={
          !response.retrying &&
          !!response.waiting &&
          response.waiting.chatId === props.ctx.chat?._id
        }
      >
        <Message
          index={-1}
          messageId={'partial-response'}
          content={response.partial?.tokens || ''}
          last={true}
          onRemove={noop}
          swipe={false}
          confirmSwipe={noop}
          partial={response.partial}
          cancelSwipe={noop}
          discardSwipe={noop}
          handle={props.ctx.allBots[response.waiting?.characterId || '']?.name || '...'}
          tts={false}
          characterId={response.waiting?.characterId}
          userId={response.waiting?.userId}
          sendMessage={noop}
          isPaneOpen={props.isPaneOpen}
          preset={props.preset}
          canUseAttachments={false}
          editing={false}
        ></Message>
      </Show>
    </>
  )
}

function noop() {}
