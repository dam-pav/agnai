import './init'
import { expect } from 'chai'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { runInNewContext } from 'vm'
import ts from 'typescript'
import * as variables from '../common/chat-variables'
import * as reasoning from '../common/reasoning'
import * as requests from '../common/requests/util'
import * as schema from '../common/guidance/json-schema'

// Run the real stream/save handlers with browser stores and persistence replaced.
function fixture(options: { saveError?: string; kind?: string; invalidModifiers?: boolean } = {}) {
  const saved: any[] = []
  const emitted: any[] = []
  const signal = new AbortController()
  const state: any = {
    waiting: { signal, phase: 'streaming', chatId: 'chat', characterId: 'alice' },
  }
  const save = async (update: any) => {
    if (options.saveError) return { error: options.saveError }
    saved.push(update)
    return { result: {} }
  }
  const dependencies: Record<string, any> = {
    '../create': {
      getStore: () => ({
        getState: () => state,
        setState: (update: any) => Object.assign(state, update),
      }),
    },
    '/common/prompt': { registerTemplateLocator: () => {} },
    '/common/chat-variables': variables,
    '/common/reasoning': reasoning,
    '/common/requests/util': requests,
    '/common/guidance/json-schema': schema,
    '/common/util': { inline: () => '', round: Math.round },
    '../socket': {
      localEmit: (event: any) => {
        emitted.push(event)
        if (event.type === 'message-partial') state.partial = { tokens: event.partial }
      },
    },
    './messages': {
      msgsApi: {
        editMessageProps: async (_msg: any, update: any) => save(update),
        createMessage: save,
      },
    },
    'iconv-lite': { enableStreamingAPI: () => {} },
  }
  const source = readFileSync(resolve(__dirname, '../web/store/data/bot-generate.ts'), 'utf8')
  const compiled = ts.transpileModule(
    source +
      '\nexport const testTick = handleStreamTick\nexport const testRetain = retainFailedResponse\n',
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }
  ).outputText
  const exports: any = {}
  runInNewContext(compiled, {
    exports,
    require: (name: string) => dependencies[name] || {},
    console: { log: () => {} },
    Date,
  })
  const prepared = schema.prepareJsonSchema(
    {
      schema: [],
      response: '{{response}}',
      history: '{{response}}',
      imageCaption: '',
      systemPrompt: '',
      jailbreak: '',
    },
    { char: { name: 'Alice' } },
    true
  )!
  const input = {
    opts: { kind: options.kind || 'retry', signal },
    req: {
      request: {
        chat: { _id: 'chat' },
        settings: { streamResponse: true },
        replacing: { _id: 'message', msg: 'Previous answer' },
        continuing:
          options.kind === 'continue' ? { _id: 'message', msg: 'Previous answer' } : undefined,
        replyAs: { _id: 'alice', name: 'Alice' },
      },
      entities: {
        chat: {
          variables: options.invalidModifiers
            ? [
                {
                  id: 'fear',
                  ownerKind: 'character',
                  ownerId: 'alice',
                  name: 'Fear',
                  initial: 0,
                  min: 0,
                  max: 100,
                  precision: 0,
                  modifiers: [{ id: 'scared', condition: 'A frightening event occurs', delta: 1 }],
                },
              ]
            : [],
        },
        settings: {},
      },
      props: { variableBefore: {}, replyAs: { name: 'Alice' } },
      schema: prepared,
    },
    active: { chat: { _id: 'chat' } },
    meta: {},
    sanitize: (text: string) => text,
    jsonCall: true,
  }
  return {
    saved,
    emitted,
    state,
    recover: (error: unknown) => exports.testRetain(input.opts, error),
    tick: (state: string, response: string) => exports.testTick(input, { state, response }),
  }
}

describe('Structured response thinking', () => {
  for (const kind of ['request', 'retry', 'continue']) {
    it(`retains the final reply when saving a ${kind} returns an error`, async () => {
      const app = fixture({ kind, saveError: 'Database unavailable' })
      await app.tick('partial', '<think>Plan</think>{"Alice\'s response":"Beginning')
      let failed = false
      try {
        await app.tick('done', '<think>Plan</think>{"Alice\'s response":"Beginning and ending"}')
      } catch (error) {
        failed = true
        app.recover(error)
      }
      expect(failed).to.equal(true)
      // Generation cleanup must not remove the independently retained draft.
      app.state.waiting = undefined
      app.state.partial = undefined
      app.state.retrying = undefined
      expect(app.state.failedResponses.chat.text).to.include('Beginning and ending')
      expect(app.state.failedResponses.chat.text).to.include('<think>Plan</think>')
      expect(app.state.failedResponses.chat.error).to.include('Database unavailable')
      expect(app.saved).to.have.length(0)
    })
  }

  it('retains the dialogue when modifier validation fails without saving invalid changes', async () => {
    const app = fixture({ invalidModifiers: true })
    let failed = false
    try {
      await app.tick('done', '<think>Plan</think>{"Alice\'s response":"A complete answer"}')
    } catch (error) {
      failed = true
      app.recover(error)
    }
    expect(failed).to.equal(true)
    expect(app.state.failedResponses.chat.text).to.equal('<think>Plan</think>A complete answer')
    expect(app.state.failedResponses.chat.error).to.include('modifier selection')
    expect(app.saved).to.have.length(0)
  })

  it('keeps thinking when a structured reply is saved', async () => {
    const app = fixture()
    await app.tick('done', '<think>Consider the reply</think>{"Alice\'s response":"Hello"}')
    expect(app.saved[0].msg).to.equal('<think>Consider the reply</think>Hello')
    expect(app.saved[0].json.values.response).to.equal('Hello')
  })

  it('hydrates partial JSON without including inline thinking in the answer', async () => {
    const app = fixture()
    await app.tick('partial', '<think>Consider the reply</think>{"Alice\'s response":"Hello"}')
    expect(reasoning.extractReasoning(app.emitted[0].partial)).to.deep.equal({
      thoughts: ['Consider the reply'],
      content: 'Hello',
    })
    expect(app.emitted[0].json.values.response).to.equal('Hello')
  })

  it('keeps visible text growing across every JSON stream boundary after thinking', async () => {
    // Enumerate every cut, including escapes, Unicode escapes, and trailing
    // modifier keys/booleans. The original text is an independent prefix oracle.
    const fragments = ['Hello', ' "quoted"', '\\path', '\nnext line', '\t', '\u0001', ' ❄']
    const app = fixture()
    for (const left of fragments) {
      for (const right of fragments) {
        const answer = left + right
        const wire = JSON.stringify({ "Alice's response": answer, modifier: false })
        let previous = ''
        for (let end = 1; end <= wire.length; end++) {
          await app.tick('partial', '<think>Consider the reply</think>' + wire.slice(0, end))
          const shown = reasoning.extractReasoning(app.emitted.at(-1).partial)
          expect(shown.thoughts).to.deep.equal(['Consider the reply'])
          // extractReasoning trims the displayed answer, so compare trimmed prefixes.
          expect(answer.trim().startsWith(shown.content), wire.slice(0, end)).to.equal(true)
          expect(shown.content.startsWith(previous), wire.slice(0, end)).to.equal(true)
          previous = shown.content
        }
        expect(previous).to.equal(answer.trim())
      }
    }
  })

  it('leaves structured replies without thinking unchanged', async () => {
    const app = fixture()
    await app.tick('done', '{"Alice\'s response":"Hello"}')
    expect(app.saved[0].msg).to.equal('Hello')
    expect(app.saved[0].json.values.response).to.equal('Hello')
  })
})
