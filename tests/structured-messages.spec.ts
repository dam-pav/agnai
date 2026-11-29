import './init'
import { expect } from 'chai'
import { toChatMessages } from '../common/template-messages'
import { GenerateRequestV2 } from '../srv/adapter/type'
import { entities } from './util'
import { templates } from '../common/presets/templates'

function request(structured = true): GenerateRequestV2 {
  const { chat, main, user, profile } = entities
  return {
    requestId: 'structured-test',
    kind: 'retry',
    chat,
    char: main,
    replyAs: main,
    user,
    sender: profile,
    members: [],
    characters: {},
    lines: ['You: Hello'],
    history: [{ _id: 'user', role: 'user', msg: 'You: Hello', json: {} }],
    settings: {
      service: 'kobold',
      maxContextLength: 4096,
      maxTokens: 128,
      useAdvancedPrompt: 'no-validation',
      gaslight: templates.Universal,
    },
    parts: {
      persona: '',
      allPersonas: [],
      chatEmbeds: [],
      userEmbeds: [],
      post: [`${main.name}:`],
      prefill: 'A character prefill',
    },
    jsonSchema: structured
      ? {
          fields: [
            { name: 'response', type: { type: 'string' }, disabled: false },
            { name: 'warming', type: { type: 'bool' }, disabled: false },
          ],
          entities: { char: main },
        }
      : undefined,
  }
}

describe('Structured chat messages', () => {
  it('preserves participant knowledge boundaries with an explicit system prompt', async () => {
    const req = request()
    req.systemPrompt = 'Custom roleplay instructions'
    req.parts.presenceContext = 'Visitor joined later; preserve their knowledge limits.'
    req.parts.compactionContext = 'Continuity summary: Visitor arrived at the gate.'
    const { messages } = await toChatMessages(req, async (text) => text.length)
    expect(messages[0].role).to.equal('system')
    expect(messages[0].content).to.include(req.parts.presenceContext)
    expect(messages[0].content).to.include(req.parts.compactionContext)
  })

  it('separates injected context blocks from each other and the roleplay instructions', async () => {
    const req = request()
    req.parts.variableContext = '[Chat variables]\nHunger modifier → -1'
    req.parts.placeContext = 'Place knowledge: The Forest\nLush undergrowth.'
    req.parts.compactionContext = 'Continuity summary:\nThey planned to have warm tea.'
    req.settings!.gaslight =
      '<system>Write the next roleplay reply.</system>\n{{history}}\n{{post}}'
    const { messages } = await toChatMessages(req, async (text) => text.length)
    expect(messages[0].role).to.equal('system')
    expect(messages[0].content).to.equal(
      '[Chat variables]\nHunger modifier → -1\n\n' +
        'Place knowledge: The Forest\nLush undergrowth.\n\n' +
        'Continuity summary:\nThey planned to have warm tea.\n\n' +
        'Write the next roleplay reply.'
    )
  })

  it('keeps prior compacted context when generating a replacement summary', async () => {
    const req = request(false)
    req.kind = 'summary'
    req.systemPrompt = 'Compile a new continuity record.'
    req.parts.compactionContext = 'Prior continuity: Alice has the key.'
    const { messages } = await toChatMessages(req, async (text) => text.length)
    expect(messages[0].role).to.equal('system')
    expect(messages[0].content).to.include('Compile a new continuity record.')
    expect(messages[0].content).to.include('Alice has the key.')
  })

  it('ends JSON requests with a user instruction and omits plaintext assistant prefixes', async () => {
    const req = request()
    const result = await toChatMessages(req, async (text) => text.length)
    expect(result.messages.at(-1)?.role).to.equal('user')
    expect(result.messages.at(-1)?.content).to.include('JSON object matching the response schema')
    expect(JSON.stringify(result.messages)).not.to.include('A character prefill')
    expect(result.assembled.prompt).not.to.include(`${req.replyAs.name}:`)
    expect(req.parts.prefill).to.equal('A character prefill')
  })
  it('preserves custom post instructions as user instructions', async () => {
    const req = request()
    req.parts.post.unshift('Describe the weather.')
    const { messages } = await toChatMessages(req, async (text) => text.length)
    expect(messages.at(-1)?.role).to.equal('user')
    expect(messages.at(-1)?.content).to.include('Describe the weather.')
  })
  it('starts a fresh structured response when continuing an assistant turn', async () => {
    const req = request()
    req.kind = 'continue'
    req.lines = ['You: Hello', 'MainChar: Earlier reply.']
    req.history!.push({ _id: 'bot', role: 'model', msg: 'MainChar: Earlier reply.', json: {} })
    req.settings!.skipRoleMerging = true
    const { messages } = await toChatMessages(req, async (text) => text.length)
    expect(messages.at(-2)?.role).to.equal('assistant')
    expect(messages.at(-1)?.role).to.equal('user')
    expect(messages.at(-1)?.content).to.include('Continue the previous assistant reply')
  })
  it('adds a JSON instruction even when a custom template omits the post placeholder', async () => {
    const req = request()
    req.settings!.gaslight = '<system>Stay in character.</system>\n{{history}}'
    const { messages } = await toChatMessages(req, async (text) => text.length)
    expect(messages.at(-1)?.role).to.equal('user')
    expect(messages.at(-1)?.content).to.include('JSON object')
  })
  it('retains existing prefixes and prefills for ordinary prose generation', async () => {
    const req = request(false)
    const { messages } = await toChatMessages(req, async (text) => text.length)
    expect(messages.at(-1)?.role).to.equal('assistant')
    expect(messages.at(-1)?.content)
      .to.include(`${req.replyAs.name}:`)
      .and.include('A character prefill')
  })
  it('starts a fresh thinking turn without requiring a variable schema', async () => {
    const req = request(false)
    req.settings!.reasoning = {
      enabled: true,
      effort: 'medium',
      exclude: false,
      start: '<think>',
      end: '</think>',
      maxTokens: 0,
    }
    req.parts.post.unshift('Describe the weather.')
    const { messages } = await toChatMessages(req, async (text) => text.length)
    expect(messages.at(-1)?.role).to.equal('user')
    expect(messages.at(-1)?.content).to.include(`Write ${req.replyAs.name}'s next reply.`)
    expect(messages.at(-1)?.content).to.include('Describe the weather.')
    expect(messages.at(-1)?.content).to.include('Begin the answer with: A character prefill')
    expect(req.parts.prefill).to.equal('A character prefill')
    expect(req.parts.post).to.include(`${req.replyAs.name}:`)
  })
  it('asks to continue after the previous assistant turn when thinking is enabled', async () => {
    const req = request(false)
    req.kind = 'continue'
    req.settings!.reasoning = {
      enabled: true,
      effort: 'medium',
      exclude: false,
      start: '<think>',
      end: '</think>',
      maxTokens: 0,
    }
    req.parts.prefill = ''
    req.lines.push('MainChar: Earlier reply.')
    req.history!.push({ _id: 'bot', role: 'model', msg: 'MainChar: Earlier reply.', json: {} })
    req.settings!.skipRoleMerging = true
    const { messages } = await toChatMessages(req, async (text) => text.length)
    expect(messages.at(-2)?.role).to.equal('assistant')
    expect(messages.at(-2)?.content).to.include('Earlier reply.')
    expect(messages.at(-1)?.role).to.equal('user')
    expect(messages.at(-1)?.content).to.include('Continue the previous assistant reply.')
  })
})
