import './init'
import { expect } from 'chai'
import {
  VariableClass,
  ResolvedVariable,
  VariableMessage,
  VariableInstance,
  normalizeVariableValue,
  validateVariableDefinition,
  validateVariableInstances,
  validateResolvedVariables,
  resolveVariables,
  adoptParticipantVariables,
  adoptPlaceVariables,
  participantVariables,
  participantVariableContext,
  variableFields,
  variableContext,
  variableState,
  modifierField,
  applyVariableModifiers,
  finalizeVariableOutput,
  withVariableSchema,
  assertVariableSupport,
} from '../common/chat-variables'
import {
  prepareJsonSchema,
  getJsonSchemaPayload,
  getJsonDialogue,
  continueJsonDialogue,
} from '../common/guidance/json-schema'
import { injectPlaceholders } from '../common/prompt'
import { parseTemplate } from '../common/template-parser'
import { getThirdPartyPayload } from '../common/requests/payloads'
import { entities } from './util'

const cls: VariableClass = {
  _id: 'temperature',
  kind: 'variable-class',
  userId: 'user',
  revision: 1,
  name: 'Temperature in Celsius',
  min: -50,
  max: 50,
  precision: 1,
  bands: [{ id: 'cold', min: -5, max: 5, text: '{{char}} is very cold' }],
  modifiers: [
    { id: 'warm', name: 'Warming', condition: '{{char}} is exposed to a heat source', delta: 3 },
    { id: 'cool', name: 'Cooling', condition: '{{char}} is exposed to cold', delta: -2 },
  ],
}
const instance: VariableInstance = {
  id: 'body-temperature',
  classId: cls._id,
  name: 'Temperature',
  initial: 0,
  classSnapshot: cls,
}
const owner = { _id: 'alice', kind: 'character' as const, name: 'Alice', variables: [instance] }
const defs = () => resolveVariables([owner], [cls], 'Alice')
const selections = (def: ResolvedVariable, warm: unknown = false, cool: unknown = false) => ({
  [modifierField(def.id, 'warm')]: warm,
  [modifierField(def.id, 'cool')]: cool,
})

describe('Chat variables', () => {
  it('inherits class privacy, supports attachment overrides, and defaults old definitions to private', () => {
    expect(defs()[0].private).to.equal(true)
    for (const classPrivate of [true, false]) {
      for (const attachmentPrivate of [undefined, true, false]) {
        const attached = { ...owner, variables: [{ ...instance, private: attachmentPrivate }] }
        const classes = [{ ...cls, private: classPrivate }]
        expect(resolveVariables([attached], classes, 'Alice')[0].private).to.equal(
          attachmentPrivate ?? classPrivate
        )
        expect(resolveVariables([attached], [], 'Alice')[0].private).to.equal(
          attachmentPrivate ?? true
        )
      }
    }
    const fallback = {
      ...owner,
      variables: [{ ...instance, classSnapshot: { ...cls, private: false } }],
    }
    expect(resolveVariables([fallback], [], 'Alice')[0].private).to.equal(false)
    const previous = resolveVariables([owner], [{ ...cls, private: false }], 'Alice')
    expect(
      resolveVariables([owner], [{ ...cls, private: true, revision: 2 }], 'Alice', previous)[0]
        .private
    ).to.equal(true)
    expect(previous[0].private).to.equal(false)
  })

  it('rejects malformed privacy flags in classes, attachments, and chat snapshots', () => {
    expect(() => validateVariableDefinition({ ...cls, private: 'false' as any })).to.throw(
      'privacy'
    )
    expect(() => validateVariableInstances([{ ...instance, private: 'false' as any }])).to.throw(
      'privacy'
    )
    expect(() => validateResolvedVariables([{ ...defs()[0], private: null as any }])).to.throw(
      'privacy'
    )
  })

  it('shows public participant and impersonated values as facts with no foreign modifiers', () => {
    const all = resolveVariables(
      [
        owner,
        ...['bob', 'impersonated', 'absent', 'temp-present', 'temp-deleted'].map((_id) => ({
          ...owner,
          _id,
          name: _id,
          variables: [
            { ...instance, private: false },
            { ...instance, id: 'hunger', name: 'Hunger', private: true },
          ],
        })),
      ],
      [cls],
      'Alice'
    )
    const chat: any = {
      characterId: 'alice',
      characters: { bob: true, impersonated: false, absent: false },
      tempCharacters: {
        'temp-present': { _id: 'temp-present', favorite: true },
        'temp-deleted': { _id: 'temp-deleted', deletedAt: '2026-01-01' },
      },
      variables: all,
    }
    const bob = all.find((def) => def.ownerId === 'bob' && def.instanceId === instance.id)!
    const context = participantVariableContext(
      chat,
      'alice',
      { [bob.id]: 3 },
      'User',
      'impersonated'
    )
    expect(context).to.include('Alice — Temperature: 0')
    expect(context).to.include('bob is very cold')
    expect(context).to.include('impersonated is very cold')
    expect(context).to.include('temp-present is very cold')
    expect(context).not.to.include('bob — Temperature')
    expect(context).not.to.include('impersonated — Temperature')
    expect(context).not.to.include('temp-present — Temperature')
    expect(context).not.to.include('read-only')
    expect(context).not.to.include('Hunger')
    expect(context).not.to.include('absent —')
    expect(context).not.to.include('temp-deleted —')
    expect(context).not.to.include('absent is very cold')
    expect(context).not.to.include('temp-deleted is very cold')
    expect(participantVariableContext({ ...chat, variables: [bob] }, 'alice', {})).to.equal(
      'bob is very cold'
    )
    expect(
      participantVariableContext({ ...chat, variables: [bob] }, 'alice', { [bob.id]: 20 })
    ).to.equal('')
    for (const def of all.filter((def) => def.ownerId !== 'alice')) {
      expect(context).not.to.include(modifierField(def.id, 'warm'))
      expect(context).not.to.include(modifierField(def.id, 'cool'))
    }
    const editable = participantVariables(all, 'alice')
    const fields = variableFields(editable).map((field) => field.name)
    expect(fields).to.deep.equal(variableFields([all[0]]).map((field) => field.name))
    expect(() =>
      applyVariableModifiers(
        editable,
        {},
        {
          ...selections(all[0]),
          ...selections(bob, true),
        }
      )
    ).to.throw('unknown modifier selection')
    const result = applyVariableModifiers(editable, {}, selections(all[0], true))
    expect(result.values).to.deep.equal({ [all[0].id]: 3 })
    expect(variableState(all, [{ _id: 'reply', json: { variables: result } }])[bob.id]).to.equal(0)
    const ownTurn = participantVariableContext(chat, 'bob', {})
    expect(ownTurn).to.include('bob — Hunger: 0')
    expect(ownTurn).not.to.include(modifierField(bob.id, 'warm'))
    expect(ownTurn).not.to.include('Alice — Temperature')
    const disabled = participantVariableContext(
      { ...chat, variableUpdatesDisabled: true },
      'alice',
      {}
    )
    expect(disabled).to.include('bob is very cold')
    expect(disabled).not.to.include(modifierField(all[0].id, 'warm'))
  })

  it('shares only the current place variables and restores their branch values on return', () => {
    const harbor = { ...owner, _id: 'harbor', kind: 'place' as const, name: 'Harbor' }
    const forest = { ...harbor, _id: 'forest', name: 'Forest' }
    const first = adoptPlaceVariables(defs(), harbor, [cls])
    const both = adoptPlaceVariables(first, forest, [cls])
    const harborId = 'place:harbor:body-temperature'
    const forestId = 'place:forest:body-temperature'
    expect(participantVariables(both, 'bob', 'harbor').map((def) => def.id)).to.deep.equal([
      harborId,
    ])
    expect(participantVariables(both, 'bob', 'forest').map((def) => def.id)).to.deep.equal([
      forestId,
    ])
    expect(participantVariables(both, 'bob')).to.deep.equal([])
    expect(
      adoptPlaceVariables(both, { ...harbor, variables: [{ ...instance, initial: 10 }] }, [cls])
    ).to.deep.equal(both)
    const messages: VariableMessage[] = [
      {
        _id: 'turn',
        json: {
          variables: {
            values: { [harborId]: 3 },
            changes: [
              { variableId: harborId, modifierIds: ['warm'], delta: 3, before: 0, after: 3 },
            ],
          },
        },
      },
    ]
    expect(variableState(participantVariables(both, 'bob', 'harbor'), messages)[harborId]).to.equal(
      3
    )
    const active = participantVariables(both, 'bob', 'harbor')
    expect(variableContext(active, {}))
      .to.include('Place: Harbor')
      .and.include('Harbor is very cold')
      .and.not.include('Forest')
    expect(variableFields(active)).to.have.length(cls.modifiers.length)
    expect(() => validateResolvedVariables(both)).not.to.throw()
  })

  it('activates a joining participant’s variables at their starting values', () => {
    const participant = { ...owner, _id: 'bob', name: 'Bob' }
    const adopted = adoptParticipantVariables(defs(), participant, [cls])
    const scoped = participantVariables(adopted, 'bob')
    expect(scoped).to.have.length(1)
    expect(scoped[0].ownerName).to.equal('Bob')
    expect(variableState(scoped, [])).to.deep.equal({ [scoped[0].id]: instance.initial })
    expect(variableFields(scoped)).to.have.length(cls.modifiers.length)
  })

  it('preserves saved definitions and branch values when a participant rejoins', () => {
    const saved = defs()
    const changed = { ...owner, variables: [{ ...instance, initial: 20 }] }
    const adopted = adoptParticipantVariables(saved, changed, [{ ...cls, revision: 2 }])
    expect(adopted).to.deep.equal(saved)
    const messages: VariableMessage[] = [
      {
        _id: 'change',
        json: {
          variables: {
            values: { [saved[0].id]: 2 },
            changes: [
              { variableId: saved[0].id, modifierIds: ['warm'], delta: 2, before: 0, after: 2 },
            ],
          },
        },
      },
    ]
    expect(variableState(adopted, messages)).to.deep.equal({ [saved[0].id]: 2 })
  })

  it('resolves inherited definitions and independent empty overrides without mutating the class', () => {
    const inherited = defs()[0]
    expect(inherited.initial).to.equal(0)
    const overridden = resolveVariables(
      [{ ...owner, variables: [{ ...instance, bands: [] }] }],
      [cls],
      'Alice'
    )[0]
    expect(overridden.bands).to.deep.equal([])
    expect(overridden.modifiers).to.deep.equal(cls.modifiers)
    inherited.bands[0].text = 'changed'
    expect(cls.bands[0].text).to.equal('{{char}} is very cold')
  })
  it('uses portable snapshots when the class is missing, and newest library definitions for new snapshots', () => {
    expect(resolveVariables([owner], [], 'Alice')[0].revision).to.equal(1)
    expect(
      resolveVariables([owner], [{ ...cls, revision: 2, modifiers: [] }], 'Alice')[0].modifiers
    ).to.deep.equal([])
  })
  it('keeps a chat’s starting value when adopting changes to an attachment', () => {
    const previous = defs()
    const next = resolveVariables(
      [{ ...owner, variables: [{ ...instance, initial: 20 }] }],
      [cls],
      'Alice',
      previous
    )
    expect(next[0].initial).to.equal(0)
    expect(
      resolveVariables([{ ...owner, variables: [{ ...instance, initial: 20 }] }], [cls], 'Alice')[0]
        .initial
    ).to.equal(20)
  })
  it('namespaces instances by owner and resolves character context to its owner', () => {
    const result = resolveVariables(
      [owner, { ...owner, _id: 'bob', name: 'Bob' }, { ...owner, _id: 'world', kind: 'scenario' }],
      [cls],
      'Main'
    )
    expect(new Set(result.map((def) => def.id)).size).to.equal(3)
    const context = variableContext(result, variableState(result, []))
    expect(context)
      .to.include('Alice is very cold')
      .and.include('Bob is very cold')
      .and.include('Main is very cold')
    expect(context).not.to.include('{{char}}')
  })
  it('limits context, modifier schemas and updates to the replying character and shared scenario', () => {
    const all = resolveVariables(
      [owner, { ...owner, _id: 'bob', name: 'Bob' }, { ...owner, _id: 'world', kind: 'scenario' }],
      [cls],
      'Alice'
    )
    const [alice, bob, scenario] = all
    const before = variableState(all, [])
    for (const character of [alice, bob]) {
      const other = character === alice ? bob : alice
      const scoped = participantVariables(all, character.ownerId)
      expect(scoped.map((def) => def.id)).to.deep.equal([character.id, scenario.id])
      const context = variableContext(scoped, before)
      expect(context).to.include(`${character.ownerName} — Temperature`)
      expect(context.split('\n')).not.to.include(
        `${other.ownerName} — Temperature: 0 (range -50 to 50)`
      )
      expect(context).not.to.include(modifierField(other.id, 'warm'))
      const schema = withVariableSchema(undefined, scoped)
      expect(schema.schema.map((field) => field.name)).not.to.include(
        modifierField(other.id, 'warm')
      )
      const result = finalizeVariableOutput(
        {
          response: 'Hello',
          history: 'Hello',
          imageCaption: '',
          values: { ...selections(character, true), ...selections(scenario) },
        },
        scoped,
        before
      )
      expect(result.variables!.values).not.to.have.property(other.id)
      const after = variableState(all, [{ _id: 'reply', json: result }])
      expect(after[character.id]).to.equal(3)
      expect(after[other.id]).to.equal(0)
    }
    expect(participantVariables([alice], 'bob')).to.deep.equal([])
    expect(participantVariables([], 'bob')).to.deep.equal([])
  })
  it('includes both endpoints and every overlapping context band', () => {
    const def = defs()[0]
    def.bands.push({ id: 'other', min: 0, max: 10, text: 'Other text' })
    expect(variableContext([def], { [def.id]: -5 })).to.include('very cold')
    expect(variableContext([def], { [def.id]: 5 }))
      .to.include('very cold')
      .and.include('Other text')
    expect(variableContext([def], { [def.id]: 5.1 })).not.to.include('very cold')
    expect(variableContext([def], {}, 'You', false)).not.to.include(modifierField(def.id, 'warm'))
  })
  it('keeps state in context and modifier conditions in the schema with their owner names', () => {
    const def = defs()[0]
    const context = variableContext([def], {})
    expect(context).to.include('Alice — Temperature: 0')
    expect(context).to.include('Current state: Alice is very cold')
    expect(context).not.to.include('agnai_var_')
    expect(context).not.to.include('exposed to a heat source')
    const field = variableFields([def])[0]
    expect(field.type.description).to.include('Alice is exposed to a heat source')
    expect(field.type.description).not.to.include('{{char}}')
  })
  it('validates malformed bounds, bands, modifier IDs, precision, and starting values', () => {
    for (const value of [
      { ...cls, min: 50 },
      { ...cls, max: Infinity },
      { ...cls, precision: 7 },
      { ...cls, bands: [{ ...cls.bands[0], min: -51 }] },
      { ...cls, modifiers: [cls.modifiers[0], cls.modifiers[0]] },
      { ...cls, modifiers: [{ ...cls.modifiers[0], delta: 0 }] },
    ])
      expect(() => validateVariableDefinition(value)).to.throw('Chat variables:')
    expect(() => validateVariableInstances([{ ...instance, initial: 51 }])).to.throw()
    expect(() => validateVariableInstances([{ ...instance, initial: 0.01 }])).to.throw()
  })
  it('preserves bounds and normalization idempotence over a broad numeric domain', () => {
    // Deterministic generated coverage without introducing a new testing dependency.
    for (let precision = 0; precision <= 6; precision++) {
      for (let value = -2000; value <= 2000; value++) {
        const def = { min: -50, max: 50, precision }
        const normalized = normalizeVariableValue(def, value / 7)
        expect(normalized).to.be.at.least(-50).and.at.most(50)
        expect(normalizeVariableValue(def, normalized)).to.equal(normalized)
      }
    }
    expect(() => normalizeVariableValue(cls, NaN)).to.throw()
  })
  it('adds selected modifiers together, rounds, clamps, and rejects incomplete or nonboolean output', () => {
    const def = defs()[0]
    expect(
      applyVariableModifiers([def], { [def.id]: 0 }, selections(def, true, true)).values[def.id]
    ).to.equal(1)
    expect(
      applyVariableModifiers([def], { [def.id]: 49 }, selections(def, true)).values[def.id]
    ).to.equal(50)
    expect(() => applyVariableModifiers([def], {}, {})).to.throw('missing modifier selection')
    expect(() => applyVariableModifiers([def], {}, selections(def, 'true'))).to.throw(
      'invalid modifier selection'
    )
    expect(() =>
      applyVariableModifiers([def], {}, { ...selections(def), agnai_var_unknown: true })
    ).to.throw('unknown modifier')
    for (let start = -50; start <= 50; start++) {
      for (const warm of [false, true])
        for (const cool of [false, true]) {
          const result = applyVariableModifiers(
            [def],
            { [def.id]: start },
            selections(def, warm, cool)
          )
          const reversed = { ...def, modifiers: def.modifiers.slice().reverse() }
          expect(
            applyVariableModifiers([reversed], { [def.id]: start }, selections(def, warm, cool))
              .values
          ).to.deep.equal(result.values)
          expect(result.values[def.id]).to.be.at.least(-50).and.at.most(50)
        }
    }
  })
  it('replays only the selected branch and does not apply retries twice', () => {
    const [def] = defs()
    const warm = applyVariableModifiers([def], {}, selections(def, true))
    const cool = applyVariableModifiers([def], {}, selections(def, false, true))
    const messages: VariableMessage[] = [
      { _id: 'root' },
      { _id: 'left', parent: 'root', json: { variables: warm } },
      { _id: 'right', parent: 'root', json: { variables: cool } },
    ]
    expect(variableState([def], messages, 'left')[def.id]).to.equal(3)
    expect(variableState([def], messages, 'right')[def.id]).to.equal(-2)
    expect(variableState([def], messages, 'root')[def.id]).to.equal(0)
    expect(
      variableState(
        [def],
        messages.map((msg) => (msg._id === 'left' ? { ...msg, json: { variables: cool } } : msg)),
        'left'
      )[def.id]
    ).to.equal(-2)
  })
  it('replays adjustments after middle deletion and preserves manual absolute settings', () => {
    const [def] = defs()
    const warm = applyVariableModifiers([def], {}, selections(def, true))
    const next = applyVariableModifiers([def], warm.values, selections(def, true))
    expect(variableState([def], [{ _id: 'next', json: { variables: next } }])[def.id]).to.equal(3)
    const manual = {
      values: { [def.id]: 10 },
      changes: [{ variableId: def.id, modifierIds: [], before: 3, after: 10 }],
    }
    expect(
      variableState(
        [def],
        [
          { _id: 'first', json: { variables: warm } },
          { _id: 'manual', json: { variables: manual } },
          { _id: 'next', json: { variables: next } },
        ]
      )[def.id]
    ).to.equal(13)
  })
  it('merges existing response schemas and removes transport fields from persisted values', () => {
    const [def] = defs()
    const merged = withVariableSchema(
      {
        response: '{{response}} ({{hp}})',
        history: '{{response}}',
        imageCaption: '',
        systemPrompt: '',
        jailbreak: '',
        schema: [{ name: 'hp', type: { type: 'integer' }, disabled: false }],
      },
      [def]
    )
    const prepared = prepareJsonSchema(merged, { char: 'Alice' }, true)!
    const output = prepared.hydrator(
      JSON.stringify({ "Alice's response": 'Hello', hp: 4, ...selections(def, true) })
    )
    const final = finalizeVariableOutput(output, [def], {})
    expect(() => finalizeVariableOutput({ ...output, response: '' }, [def], {})).to.throw(
      'model response is empty'
    )
    expect(final.response).to.equal('Hello (4)')
    expect(getJsonDialogue(final, { char: 'Alice' })).to.equal('Hello')
    const continued = continueJsonDialogue(
      output,
      'Earlier reply.',
      { char: 'Alice' },
      prepared.hydrator
    )
    expect(continued.response).to.equal('Earlier reply. Hello (4)')
    expect(finalizeVariableOutput(continued, [def], {}).variables?.values[def.id]).to.equal(3)
    expect(final.values).to.have.property('hp', 4)
    expect(final.values).to.have.property('response', 'Hello')
    expect(final.values).not.to.have.property(modifierField(def.id, 'warm'))
    expect(final.variables?.values[def.id]).to.equal(3)
    expect(
      getJsonSchemaPayload(prepared.schema, 'openai', { char: 'Alice' }).json_schema.schema
        .properties[modifierField(def.id, 'warm')].type
    ).to.equal('boolean')
  })
  it('keeps zero-valued numeric placeholders', async () => {
    const result = await parseTemplate('Value: {{json.temperature}}', {
      jsonValues: { temperature: 0 },
    })
    expect(result.parsed).to.equal('Value: 0')
  })
  it('sends valid boolean schemas for local and server provider payloads', () => {
    const [def] = defs()
    const prepared = prepareJsonSchema(
      withVariableSchema(undefined, [def]),
      { char: 'Alice' },
      true
    )!
    for (const format of ['openai-chatv2', 'tabby', 'vllm', 'llamacpp'] as const) {
      for (const jsonSchema of [
        prepared.schema,
        { fields: prepared.schema, entities: prepared.entities },
      ]) {
        const payload = getThirdPartyPayload({
          user: entities.user,
          gen: { service: 'kobold', thirdPartyFormat: format },
          jsonSchema: jsonSchema as any,
        })
        const schema =
          payload.response_format?.json_schema?.schema ||
          payload.response_format?.schema ||
          payload.json_schema ||
          payload.guided_json
        expect(schema, format).to.exist
        expect(schema.properties[modifierField(def.id, 'warm')].type, format).to.equal('boolean')
        expect(schema.properties["Alice's response"].maxLength, format).not.to.equal(0)
      }
    }
  })
  it('injects variable context even into custom templates and includes it in the system section', async () => {
    const { chat, main, user, profile } = entities
    const result = await injectPlaceholders('{{history}}', {
      opts: {
        chat,
        char: main,
        replyAs: main,
        sender: profile,
        user,
        members: [],
        settings: { maxContextLength: 1000 },
      },
      parts: {
        variableContext: variableContext(defs(), {}, 'User', false),
        persona: '',
        allPersonas: [],
        post: [],
        userEmbeds: [],
        chatEmbeds: [],
      },
      lastMessage: '',
      characters: {},
      jsonValues: {},
      lines: ['User: Hello'],
      encoder: async (text) => text.length,
    })
    expect(result.parsed).to.include('Alice is very cold')
    const system = result.sections.strictSystem.join('')
    expect(system).to.include('Alice — Temperature: 0')
    expect(system).to.include('Current state: Alice is very cold')
    expect(system).not.to.include(modifierField(defs()[0].id, 'warm'))
  })
  it('requires structured-output support for automatic updates', () => {
    expect(() => assertVariableSupport('novel')).to.throw('structured output')
    expect(() => assertVariableSupport('openai')).not.to.throw()
    expect(() => assertVariableSupport(undefined, 'gemini')).not.to.throw()
    expect(() => assertVariableSupport('agnaistic', undefined, true)).not.to.throw()
  })
})
