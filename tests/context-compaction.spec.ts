import './init'
import { expect } from 'chai'
import {
  compactChatContext,
  getContextCompactions,
  saveContextCompaction,
  removeContextCompaction,
} from '../common/context-compaction'
import { defaultContextCompactionPrompt, renderCreateMemoryPrompt } from '../common/memory-prompt'
import { build, botMsg, entities, toMsg } from './util'

const { chat, main, replyAs } = entities

function fixture() {
  const messages = [
    toMsg('Earlier history to replace'),
    botMsg('Cutoff response'),
    toMsg('New question'),
  ].map((msg, index) => ({ ...msg, _id: `message-${index}` }))
  const compactedChat = {
    ...chat,
    contextCompactions: {
      [replyAs._id]: {
        messageId: messages[1]._id,
        summary: 'Alice promised to find the lost key.',
      },
    },
  }
  return { messages, compactedChat }
}

describe('Chat context compaction', () => {
  it('replaces history through the cutoff and preserves saved messages', async () => {
    const { messages, compactedChat } = fixture()
    const original = messages.map((msg) => ({ ...msg }))
    const result = await build(messages, { chat: compactedChat })
    expect(result.template.parsed).to.include('Alice promised to find the lost key.')
    expect(result.template.parsed).to.include('New question')
    expect(result.template.parsed).not.to.include('Earlier history to replace')
    expect(result.template.parsed).not.to.include('Cutoff response')
    expect(messages).to.deep.equal(original)
  })

  it('keeps each participant’s context independent', async () => {
    const { messages, compactedChat } = fixture()
    const result = await build(messages, { chat: compactedChat, replyAs: main })
    expect(result.template.parsed).to.include('Earlier history to replace')
    expect(result.template.parsed).not.to.include('Alice promised')
  })

  it('does not leak a summary into another branch or an earlier retry', async () => {
    const { messages, compactedChat } = fixture()
    const earlier = [messages[0], toMsg('Alternate branch')]
    const result = await build(earlier, { chat: compactedChat })
    expect(result.template.parsed).to.include('Earlier history to replace')
    expect(result.template.parsed).not.to.include('Alice promised')
  })

  it('uses only the replacement summary, including when there are no newer messages', async () => {
    const { messages, compactedChat } = fixture()
    compactedChat.contextCompactions[replyAs._id].summary = 'Replacement continuity record'
    const result = await build(messages.slice(0, 2), { chat: compactedChat })
    expect(result.template.parsed).to.include('Replacement continuity record')
    expect(result.template.parsed).not.to.include('Alice promised')
    expect(result.template.parsed).not.to.include('Cutoff response')
  })

  it('restores normal context when the summary is removed or blank', () => {
    const { messages, compactedChat } = fixture()
    compactedChat.contextCompactions[replyAs._id].summary = ' '
    expect(compactChatContext(compactedChat, messages, replyAs._id).messages).to.equal(messages)
    expect(compactChatContext(chat, messages, replyAs._id).summary).to.equal('')
  })

  it('retains legacy entries and selects the latest cutoff even after an earlier edit', async () => {
    const { messages, compactedChat } = fixture()
    const later = { messageId: messages[2]._id, summary: 'Later scene', focus: 'The key' }
    const saved = {
      ...compactedChat,
      contextCompactions: saveContextCompaction(compactedChat, replyAs._id, later),
    }
    const edited = {
      ...saved,
      contextCompactions: saveContextCompaction(saved, replyAs._id, {
        messageId: messages[1]._id,
        summary: 'Edited earlier scene',
        focus: '',
      }),
    }
    expect(getContextCompactions(edited, replyAs._id)).to.have.length(2)
    expect(
      getContextCompactions(edited, replyAs._id).find(
        (entry) => entry.messageId === later.messageId
      )?.focus
    ).to.equal('The key')
    const result = await build(messages, { chat: edited })
    expect(result.template.parsed).to.include('Later scene')
    expect(result.template.parsed).not.to.include('Edited earlier scene')
    expect(compactChatContext(edited, messages.slice(0, 2), replyAs._id).summary).to.equal(
      'Edited earlier scene'
    )
    expect(getContextCompactions(compactedChat, replyAs._id)).to.have.length(1)
  })

  it('regenerates using the preceding saved context and original messages at the cutoff', async () => {
    const { messages, compactedChat } = fixture()
    const saved = {
      ...compactedChat,
      contextCompactions: saveContextCompaction(compactedChat, replyAs._id, {
        messageId: messages[2]._id,
        summary: 'Entry being regenerated',
      }),
    }
    const regenerating = {
      ...saved,
      contextCompactions: removeContextCompaction(saved, replyAs._id, messages[2]._id),
    }
    const result = await build(messages, { chat: regenerating })
    expect(result.template.parsed).to.include('Alice promised to find the lost key.')
    expect(result.template.parsed).to.include('New question')
    expect(result.template.parsed).not.to.include('Entry being regenerated')
    expect(getContextCompactions(saved, replyAs._id)).to.have.length(2)
  })

  it('removes one entry without affecting other cutoffs or participants', () => {
    const { messages, compactedChat } = fixture()
    const saved = {
      ...compactedChat,
      contextCompactions: {
        ...saveContextCompaction(compactedChat, replyAs._id, {
          messageId: messages[2]._id,
          summary: 'Newest entry',
        }),
        [main._id]: { messageId: messages[0]._id, summary: 'Other participant' },
      },
    }
    const removed = {
      ...saved,
      contextCompactions: removeContextCompaction(saved, replyAs._id, messages[2]._id),
    }
    expect(compactChatContext(removed, messages, replyAs._id).summary).to.equal(
      'Alice promised to find the lost key.'
    )
    expect(compactChatContext(removed, messages, main._id).summary).to.equal('Other participant')
  })

  it('ignores saved context from before arrival and enforces the knowledge boundary', async () => {
    const { messages, compactedChat } = fixture()
    const dated = messages.map((msg, index) => ({
      ...msg,
      createdAt: `2026-01-01T00:00:0${index}.000Z`,
    }))
    const lateChat = {
      ...compactedChat,
      createdAt: dated[0].createdAt,
      characterPresence: { [replyAs._id]: [{ joinedAt: dated[2].createdAt }] },
    }
    const result = await build(dated, { chat: lateChat })
    expect(result.template.parsed).not.to.include('Alice promised')
    expect(result.template.parsed).not.to.include('Earlier history to replace')
    expect(result.template.parsed).to.include('New question')
    expect(result.template.parsed).to.include('joined this conversation after it began')

    lateChat.contextCompactions[replyAs._id].messageId = dated[2]._id
    const compacted = await build(dated, { chat: lateChat })
    expect(compacted.template.parsed).to.include('Alice promised')
    expect(compacted.template.parsed).to.include('joined this conversation after it began')
  })

  it('instructs generation to merge prior continuity without keyword output', () => {
    const prompt = renderCreateMemoryPrompt(defaultContextCompactionPrompt, {
      character: 'Alice',
      focus: 'The missing key',
      suggestKeywords: false,
    })
    expect(prompt).to.include('current chat context for Alice')
    expect(prompt).to.include('prior summary')
    expect(prompt).to.include('The missing key')
    expect(prompt).not.to.include('KEYWORDS:')
    expect(prompt).not.to.include('{{')
  })
})
