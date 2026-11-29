import './init'
import { expect } from 'chai'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { runInNewContext } from 'vm'
import ts from 'typescript'
import { resolveVariables, variableState } from '../common/chat-variables'

// Exercise browser generation preparation with real branch replay and no network requests.
function fixture() {
  const characters = ['alice', 'bob', 'carol'].map((_id) => ({
    _id,
    name: _id,
    kind: 'character' as const,
    variables: [
      {
        id: 'score',
        classId: 'score',
        name: 'Score',
        initial: 0,
        classSnapshot: {
          revision: 1,
          name: 'Score',
          min: 0,
          max: 100,
          precision: 0,
          bands: [],
          modifiers: [],
        },
      },
    ],
  }))
  const defs = resolveVariables(characters, [], 'alice')
  const messages: any[] = [{ _id: 'root', characterId: 'carol' }]
  for (const [index, after] of [20, 40].entries()) {
    const id = defs[index].id
    messages.push({
      _id: `manual-${index}`,
      parent: messages.at(-1)._id,
      ooc: true,
      userId: 'user',
      json: {
        variables: {
          values: { [id]: after },
          changes: [{ variableId: id, modifierIds: [], before: 0, after }],
        },
      },
    })
  }
  const chat = { variables: defs, characters: { alice: true, bob: true, carol: true } }
  const entities = {
    chat,
    char: characters[0],
    user: {},
    settings: {},
    chatBots: characters,
    characters: Object.fromEntries(characters.map((c) => [c._id, c])),
    variableMessages: messages,
    messages: messages.filter((msg) => !msg.ooc),
    autoReplyAs: 'carol',
  }
  const dependencies: Record<string, any> = {
    './common': { getPromptEntities: async () => entities },
    '../api': { isLoggedIn: () => false },
    '../create': { getStore: () => ({ getState: () => ({ characters: { list: characters } }) }) },
    '/web/pages/Chat/util': { getActiveBots: () => characters },
    '/web/shared/adapter': { getServiceTempConfig: () => [] },
    '/common/chat-variables': { variableState },
    '/common/prompt': { registerTemplateLocator: () => {} },
    '/common/template-parser': { parseTemplate: async (text: string) => ({ parsed: text }) },
    'iconv-lite': { enableStreamingAPI: () => {} },
  }
  const source = readFileSync(resolve(__dirname, '../web/store/data/bot-generate.ts'), 'utf8')
  const compiled = ts.transpileModule(source + '\nexports.prepare = getGenerateProps', {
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
    localStorage: {},
  })
  return {
    defs,
    messages,
    entities,
    prepare: (opts: any) => exports.prepare(opts, { chat, char: characters[0] }),
  }
}

describe('Variable adjustment branches', () => {
  for (const kind of ['request', 'send']) {
    it(`retains A and B manual values when C replies via ${kind}`, async () => {
      const app = fixture()
      const props = await app.prepare({ kind, characterId: 'carol', text: 'Hello' })
      expect(props.parent._id).to.equal('manual-1')
      expect(props.messages.map((msg: any) => msg._id)).to.deep.equal(['root'])
      const branch = app.messages.concat({
        _id: 'reply',
        parent: props.parent._id,
        characterId: 'carol',
      })
      const values = variableState(app.defs, branch, 'reply')
      expect(values[app.defs[0].id]).to.equal(20)
      expect(values[app.defs[1].id]).to.equal(40)
    })
  }

  for (const messageId of ['reply', undefined]) {
    it(`keeps manual adjustments when retrying ${
      messageId ? 'a specific' : 'the latest'
    } reply`, async () => {
      const app = fixture()
      const reply = { _id: 'reply', parent: 'manual-1', characterId: 'carol' }
      app.messages.push(reply)
      app.entities.messages.push(reply)
      const props = await app.prepare({ kind: 'retry', messageId })
      expect(props.parent._id).to.equal('manual-1')
      expect(props.variableBefore[app.defs[0].id]).to.equal(20)
      expect(props.variableBefore[app.defs[1].id]).to.equal(40)
    })
  }
})
