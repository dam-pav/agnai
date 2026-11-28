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
function fixture() {
  const saved: any[] = []
  const emitted: any[] = []
  const signal = new AbortController()
  const dependencies: Record<string, any> = {
    '../create': {
      getStore: () => ({
        getState: () => ({ waiting: { signal, phase: 'streaming' } }),
        setState: () => {},
      }),
    },
    '/common/prompt': { registerTemplateLocator: () => {} },
    '/common/chat-variables': variables,
    '/common/reasoning': reasoning,
    '/common/requests/util': requests,
    '/common/guidance/json-schema': schema,
    '/common/util': { inline: () => '', round: Math.round },
    '../socket': { localEmit: (event: any) => emitted.push(event) },
    './messages': {
      msgsApi: { editMessageProps: async (_msg: any, update: any) => saved.push(update) },
    },
    'iconv-lite': { enableStreamingAPI: () => {} },
  }
  const source = readFileSync(resolve(__dirname, '../web/store/data/bot-generate.ts'), 'utf8')
  const compiled = ts.transpileModule(source + '\nexport const testTick = handleStreamTick\n', {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText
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
    opts: { kind: 'retry', signal },
    req: {
      request: {
        chat: { _id: 'chat' },
        settings: { streamResponse: true },
        replacing: { _id: 'message', msg: 'Previous answer' },
        replyAs: { _id: 'alice', name: 'Alice' },
      },
      entities: { chat: {}, settings: {} },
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
    tick: (state: string, response: string) => exports.testTick(input, { state, response }),
  }
}

describe('Structured response thinking', () => {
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

  it('leaves structured replies without thinking unchanged', async () => {
    const app = fixture()
    await app.tick('done', '{"Alice\'s response":"Hello"}')
    expect(app.saved[0].msg).to.equal('Hello')
    expect(app.saved[0].json.values.response).to.equal('Hello')
  })
})
