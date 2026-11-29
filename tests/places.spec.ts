import { expect } from 'chai'
import './init'
import { AppSchema } from '/common/types'
import {
  placeContext,
  getPlaceMemoryBook,
  presentCharacterIds,
  visitPlace,
  toPlaceInput,
  exportPlaces,
  importPlaces,
  getPlaceVisitorOptions,
} from '/common/places'
import { build, toChar, toChat, toBotMsg } from './util'

const host = toChar('Host')
const guest = toChar('Visitor')
const at = '2026-01-01T00:00:00.000Z'
const place = (id: string, visits?: Record<string, string>): AppSchema.Place => ({
  _id: id,
  kind: 'place',
  userId: 'owner',
  name: id,
  description: `Private details of ${id}`,
  createdAt: at,
  updatedAt: at,
  visits,
})

describe('Places', () => {
  it('records only participants currently present, including active temporary characters', () => {
    const active = toChar('temp-active', { favorite: true })
    const absent = toChar('temp-absent', { favorite: false })
    const deleted = toChar('temp-deleted', { deletedAt: at })
    const chat = toChat(host, {
      characters: { [host._id]: true, [guest._id]: false },
      tempCharacters: { [active._id]: active, [absent._id]: absent, [deleted._id]: deleted },
    })
    const visited = visitPlace(place('Harbor'), presentCharacterIds(chat), at)
    expect(Object.keys(visited.visits!)).to.have.members([host._id, active._id])
    expect(place('Harbor').visits).to.equal(undefined)
  })

  it('preserves the first visit when a participant returns', () => {
    const original = place('Harbor', { [host._id]: at })
    const later = '2026-02-01T00:00:00.000Z'
    const visited = visitPlace(original, [host._id, guest._id], later)
    expect(visited.visits).to.deep.equal({ [host._id]: at, [guest._id]: later })
    expect(original.visits).to.deep.equal({ [host._id]: at })
  })

  it('includes the current location once and recalls only the speaker’s visited places', () => {
    const chat = toChat(host, { currentPlaceId: 'Harbor' })
    const places = [
      place('Harbor', { [host._id]: at }),
      place('Forest', { [host._id]: at }),
      place('Vault', { [guest._id]: at }),
    ]
    const context = placeContext(chat, places)
    expect(context).to.include('Current location: Harbor').and.not.include('Forest')
    expect(context).not.to.include('Vault')
    expect(context.match(/Private details of Harbor/g)).to.have.length(1)
    expect(
      getPlaceMemoryBook(chat, host._id, places)?.entries.map((entry) => entry.name)
    ).to.deep.equal(['Forest'])
    expect(
      getPlaceMemoryBook(chat, guest._id, places)?.entries.map((entry) => entry.name)
    ).to.deep.equal(['Vault'])
  })

  it('retains recall across chats and with no current location', () => {
    const book = getPlaceMemoryBook(toChat(host), host._id, [place('Harbor', { [host._id]: at })])
    expect(book?.entries[0].entry).to.include('Previously visited place: Harbor')
    expect(book?.entries[0].keywords).to.deep.equal(['Harbor'])
  })

  it('does not expose an unvisited or deleted location', () => {
    const chat = toChat(host, { currentPlaceId: 'deleted' })
    expect(placeContext(chat, [place('Vault')])).to.equal('')
    expect(getPlaceMemoryBook(chat, host._id, [place('Vault')])).to.equal(undefined)
  })

  it('includes places alongside variables with an overridden scenario and custom template', async () => {
    const chat = toChat(host, { currentPlaceId: 'Harbor', overrides: host.persona })
    const prompt = await build([], {
      char: host,
      replyAs: host,
      chat,
      resolvedScenario: 'Override scenario',
      variableContext: 'The weather is cold.',
      settings: { gaslight: 'Write the next reply. {{history}} {{post}}' },
      places: [place('Harbor'), place('Vault')],
    })
    expect(prompt.parts.scenario).to.equal('Override scenario')
    expect(prompt.parts.placeContext).to.include('Current location: Harbor')
    expect(prompt.template.parsed)
      .to.include('The weather is cold.')
      .and.include('Private details of Harbor')
      .and.not.include('Private details of Vault')
  })
})

describe('Place register configuration', () => {
  const variables = [
    {
      id: 'temperature',
      classId: 'weather',
      name: 'Temperature',
      initial: 15,
      classSnapshot: {
        name: 'Weather',
        revision: 1,
        min: -50,
        max: 50,
        precision: 0,
        bands: [{ id: 'cold', min: -50, max: 0, text: 'The place is freezing.' }],
        modifiers: [{ id: 'warm', name: 'Warm', condition: 'The sun rises.', delta: 1 }],
      },
      bands: [],
      modifiers: [],
    },
  ]

  it('preserves variable attachments and overrides through edits and JSON export/import', () => {
    const original = { ...place('Harbor'), variables }
    expect(toPlaceInput(original).variables).to.deep.equal(variables)
    const imported = importPlaces(JSON.parse(JSON.stringify(exportPlaces([original]))))
    expect(imported[0].variables).to.deep.equal(variables)
    expect(toPlaceInput({ ...original, variables: [] }).variables).to.deep.equal([])
    expect(toPlaceInput(place('Legacy'))).not.to.have.property('variables')
  })

  it('rejects invalid variable attachments before saving or importing', () => {
    for (const invalid of [
      null,
      {},
      [null],
      [{ ...variables[0], initial: 100 }],
      [{ ...variables[0], classSnapshot: undefined }],
      [variables[0], variables[0]],
    ]) {
      const input = { ...place('Harbor'), variables: invalid }
      expect(() => toPlaceInput(input)).to.throw()
      expect(() => importPlaces([input])).to.throw()
    }
  })

  it('exports configuration without participant knowledge and assigns no imported identity', () => {
    const original = {
      ...place('Harbor', { [host._id]: at }),
      favorite: true,
      tags: ['coast'],
      folder: '/Cities/',
      avatar: 'https://example.com/harbor.png',
      imagePrompt: 'A wide view of the harbor at dusk',
      keywords: ['harbor', 'lighthouse'],
    }
    const exported = exportPlaces([original])
    expect(exported.places[0]).not.to.have.property('visits')
    expect(exported.places[0]).not.to.have.property('_id')
    const imported = importPlaces(JSON.parse(JSON.stringify(exported)))
    expect(imported).to.deep.equal([
      {
        name: original.name,
        description: original.description,
        favorite: true,
        tags: ['coast'],
        folder: '/Cities/',
        avatar: original.avatar,
        imagePrompt: original.imagePrompt,
        keywords: original.keywords,
      },
    ])
  })

  it('restricts edits to configuration while retaining meaningful tag and folder values', () => {
    const input = toPlaceInput({
      ...place('Harbor', { [host._id]: at }),
      name: '  Harbor  ',
      tags: [' coast ', 'coast', ''],
      folder: ' Cities // Harbors ',
    })
    expect(input).to.deep.equal({
      name: 'Harbor',
      description: 'Private details of Harbor',
      keywords: ['Harbor'],
      tags: ['coast'],
      folder: '/Cities/Harbors/',
    })
  })

  it('rejects unrelated imports, unsupported versions, and invalid place configuration before saving', () => {
    for (const value of [
      { kind: 'character', name: 'Alice', description: '' },
      { format: 'agnai-places', version: 2, places: [place('Harbor')] },
      { format: 'agnai-places', version: 1, places: [{ name: 'Harbor', description: 123 }] },
      { format: 'agnai-places', version: 1, places: [{ name: ' ', description: '' }] },
      {
        format: 'agnai-places',
        version: 1,
        places: [{ name: 'Harbor', description: '', keywords: [] }],
      },
      {
        format: 'agnai-places',
        version: 1,
        places: [{ name: 'Harbor', description: '', keywords: [' ', ''] }],
      },
      {
        format: 'agnai-places',
        version: 1,
        places: [{ name: 'Harbor', description: '', keywords: 'harbor' }],
      },
    ]) {
      expect(() => importPlaces(value)).to.throw()
    }
  })
})

describe('Place visitor options', () => {
  it('resolves library and temporary visitors without duplicates and retains unavailable history', () => {
    const temp = toChar('temp-place-visitor')
    const deleted = toChar('temp-deleted-place-visitor', { deletedAt: at })
    const chat = toChat(host, {
      _id: 'visitor-chat',
      name: 'Harbor chat',
      tempCharacters: {
        [host._id]: { ...host, name: 'Duplicate temporary name' },
        [temp._id]: temp,
        [deleted._id]: deleted,
      },
    })
    const options = getPlaceVisitorOptions([host], [chat], {
      [host._id]: at,
      [temp._id]: at,
      missing: at,
    })
    expect(options.map((char) => char._id)).to.have.members([
      host._id,
      temp._id,
      deleted._id,
      'missing',
    ])
    expect(options.find((char) => char._id === host._id)?.name).to.equal(host.name)
    expect(options.find((char) => char._id === temp._id)).to.include({
      chatId: chat._id,
      chatName: chat.name,
      name: temp.name,
      unavailable: false,
    })
    expect(options.find((char) => char._id === deleted._id)?.unavailable).to.equal(true)
    expect(options.find((char) => char._id === 'missing')?.unavailable).to.equal(true)
  })
})

describe('Place keyword recall', () => {
  const remembered = { ...place('Harbor', { [host._id]: at }), keywords: ['lighthouse', 'harbor*'] }
  const chat = toChat(host)
  const opts = { chat, char: host, replyAs: host, places: [remembered] }

  it('recalls a visited place only when a keyword matches, using memory-book matching', async () => {
    const unrelated = await build([toBotMsg(host, 'Let us talk about the weather.')], opts)
    expect(unrelated.template.parsed).not.to.include(remembered.description)
    const matched = await build([toBotMsg(host, 'I remember the LIGHTHOUSE.')], opts)
    expect(matched.parts.memory).to.include(remembered.description)
    expect(matched.parts.placeContext).to.equal(undefined)
    const wildcard = await build([toBotMsg(host, 'The harborfront looks familiar.')], opts)
    expect(wildcard.parts.memory).to.include(remembered.description)
    const partial = await build([toBotMsg(host, 'The alighthouse is a different word.')], opts)
    expect(partial.parts.memory).not.to.include(remembered.description)
  })

  it('does not grant another participant knowledge even when its keywords match', async () => {
    const prompt = await build([toBotMsg(host, 'Remember the lighthouse?')], {
      ...opts,
      replyAs: guest,
    })
    expect(prompt.template.parsed).not.to.include(remembered.description)
  })

  it('obeys memory history depth and budget while always including the current location', async () => {
    const history = [
      toBotMsg(host, 'The lighthouse was beautiful.'),
      toBotMsg(host, 'Let us discuss the weather.'),
    ]
    const shallow = await build(history, { ...opts, settings: { memoryDepth: 1 } })
    expect(shallow.parts.memory).not.to.include(remembered.description)
    const deep = await build(history, { ...opts, settings: { memoryDepth: 2 } })
    expect(deep.parts.memory).to.include(remembered.description)
    const limited = await build([history[0]], { ...opts, settings: { memoryContextLimit: 1 } })
    expect(limited.parts.memory).not.to.include(remembered.description)
    const current = await build([], {
      ...opts,
      chat: { ...chat, currentPlaceId: remembered._id },
      settings: { memoryContextLimit: 1 },
    })
    expect(current.parts.placeContext).to.include(remembered.description)
    expect(current.parts.memory).not.to.include(remembered.description)
  })

  it('does not trigger recall from conversation the character did not witness', async () => {
    const attendance = {
      ...chat,
      createdAt: at,
      characterPresence: { [host._id]: [{ joinedAt: '2026-01-01T00:00:10.000Z' }] },
    }
    const prompt = await build(
      [
        toBotMsg(host, 'Private lighthouse discussion', { createdAt: '2026-01-01T00:00:05.000Z' }),
        toBotMsg(host, 'The weather is nice', { createdAt: '2026-01-01T00:00:15.000Z' }),
      ],
      { ...opts, chat: attendance }
    )
    expect(prompt.parts.memory).not.to.include(remembered.description)
  })

  it('uses the place name as a keyword for legacy records and preserves keyword configuration', () => {
    expect(toPlaceInput(place('Old Harbor')).keywords).to.deep.equal(['Old Harbor'])
    const keywords = [' lighthouse ', 'Lighthouse', ' harbor ', '', ' ']
    const input = toPlaceInput({ ...place('Harbor'), keywords })
    expect(input.keywords).to.deep.equal(['lighthouse', 'harbor'])
    expect(keywords).to.deep.equal([' lighthouse ', 'Lighthouse', ' harbor ', '', ' '])
  })
})
