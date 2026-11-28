import './init'
import { expect } from 'chai'
import { formatCharacter } from '../common/characters'
import { AppSchema } from '../common/types'
import { assertValid } from '../common/valid'
import { personaValidator } from '../srv/api/chat/common'
import { build, template, toChar, toChat } from './util'

function character(name: string) {
  return toChar(name, {
    persona: {
      kind: 'attributes',
      attributes: { appearance: [`${name} wears blue`], mind: [`${name} secret`] },
      privateAttributes: ['mind'],
    },
  })
}

describe('Private personality attributes', () => {
  for (const kind of ['attributes', 'wpp', 'sbf', 'boostyle'] as const) {
    it(`filters private attributes from ${kind} while preserving the owner's persona`, () => {
      const { persona } = character('Alice')
      const original = JSON.stringify(persona)
      expect(formatCharacter('Alice', persona, kind)).to.include('Alice secret')
      const publicText = formatCharacter('Alice', persona, kind, false)
      expect(publicText).to.include('Alice wears blue')
      expect(publicText).not.to.include('Alice secret')
      expect(JSON.stringify(persona)).to.equal(original)
    })
  }

  it('treats existing attributes as public by default', () => {
    const { persona } = character('Alice')
    delete persona.privateAttributes
    expect(formatCharacter('Alice', persona, undefined, false)).to.include('Alice secret')
    expect(() => assertValid(personaValidator, persona)).not.to.throw()
  })

  it('supports a private plain text persona', () => {
    const persona: AppSchema.Persona = {
      kind: 'text',
      attributes: { text: ['Alice secret'] },
      privateAttributes: ['text'],
    }
    expect(formatCharacter('Alice', persona)).to.equal('Alice secret')
    expect(formatCharacter('Alice', persona, undefined, false)).to.equal('')
    expect(() => assertValid(personaValidator, persona)).not.to.throw()
  })

  it('includes private attributes only for the character receiving each prompt', async () => {
    const alice = character('Alice')
    const bob = character('Bob')
    const chat = toChat(alice, {}, [alice, bob])
    for (const [owner, other] of [
      [alice, bob],
      [bob, alice],
    ]) {
      const result = await build([], {
        char: alice,
        replyAs: owner,
        chat,
        characters: { [alice._id]: alice, [bob._id]: bob },
      })
      expect(result.parts.persona).to.include(`${owner.name} secret`)
      const others = result.parts.allPersonas.join('\n')
      expect(others).to.include(`${other.name} wears blue`)
      expect(others).not.to.include(`${other.name} secret`)
    }
  })

  it('filters chat overrides and impersonated characters in all personality placeholders', async () => {
    const alice = character('Alice')
    const bob = character('Bob')
    const user = character('User')
    const chat = toChat(
      alice,
      {
        overrides: {
          kind: 'attributes',
          attributes: { appearance: ['override visible'], mind: ['override secret'] },
          privateAttributes: ['mind'],
        },
      },
      [alice, bob]
    )
    const result = await build([], {
      char: alice,
      replyAs: bob,
      chat,
      impersonate: user,
      characters: { [alice._id]: alice, [bob._id]: bob },
    })
    expect(result.parts.allPersonas.join('\n')).to.include('override visible')
    expect(result.parts.allPersonas.join('\n')).not.to.include('secret')
    expect(result.parts.impersonality).to.include('User wears blue')
    expect(result.parts.impersonality).not.to.include('User secret')
    const ownResult = await build([], { char: alice, replyAs: alice, chat })
    expect(ownResult.parts.persona).to.include('override secret')
  })

  it('filters private attributes in custom participant loops', async () => {
    const alice = character('Alice')
    const bob = character('Bob')
    const chat = toChat(alice, {}, [alice, bob])
    const result = await template('{{#each bots}}{{.persona}}{{/each}}', {
      char: alice,
      replyAs: bob,
      chat,
      characters: { [alice._id]: alice, [bob._id]: bob },
    })
    expect(result.parsed).to.include('Alice wears blue')
    expect(result.parsed).not.to.include('Alice secret')
  })
})
