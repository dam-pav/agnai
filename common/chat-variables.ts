import type { JsonField, JsonOutput } from './prompt'
import type { prepareJsonSchema } from './guidance/json-schema'
import type { ResponseSchema } from './types/library'
import type { AppSchema } from './types'

export type VariableBand = { id: string; min: number; max: number; text: string }
export type VariableModifier = { id: string; name: string; condition: string; delta: number }
export type VariableDefinition = {
  name: string
  /** Omitted in older definitions; defaults to private. */
  private?: boolean
  min: number
  max: number
  precision: number
  bands: VariableBand[]
  modifiers: VariableModifier[]
}
export type VariableClass = VariableDefinition & {
  _id: string
  kind: 'variable-class'
  userId: string
  revision: number
}
export type VariableInstance = {
  id: string
  classId: string
  name: string
  initial: number
  /** Undefined inherits the class default. */
  private?: boolean
  /** Portable fallback. The library definition takes precedence when resolving new snapshots. */
  classSnapshot: VariableDefinition & { revision: number }
  /** Undefined inherits; an empty list explicitly replaces with no entries. */
  bands?: VariableBand[]
  modifiers?: VariableModifier[]
}
export type ResolvedVariable = VariableDefinition & {
  id: string
  instanceId: string
  classId: string
  revision: number
  ownerId: string
  ownerKind: 'character' | 'scenario' | 'place'
  ownerName: string
  ownerLabel?: string
  initial: number
}
export type VariableChange = {
  variableId: string
  modifierIds: string[]
  delta?: number
  before: number
  after: number
}
export type VariableResult = { values: Record<string, number>; changes: VariableChange[] }
export type VariableMessage = {
  _id: string
  parent?: string
  json?: { variables?: VariableResult }
}

const ID = /^[a-zA-Z0-9_-]{1,100}$/
export const VARIABLE_PREFIX = 'agnai_var_'

class VariableValidationError extends Error {
  readonly status = 400
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new VariableValidationError(`Chat variables: ${message}`)
}
function number(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e9
}
function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 10000
}
function entries<T extends { id: string }>(list: T[], validate: (item: T) => void) {
  check(Array.isArray(list) && list.length <= 100, 'expected at most 100 entries')
  const seen = new Set<string>()
  for (const item of list) {
    check(item && typeof item.id === 'string' && ID.test(item.id), 'invalid entry ID')
    check(!seen.has(item.id), 'duplicate entry ID')
    seen.add(item.id)
    validate(item)
  }
}
export function validateVariableDefinition(value: VariableDefinition): void {
  check(value && text(value.name), 'a name is required')
  check(
    value.private === undefined || typeof value.private === 'boolean',
    'invalid privacy setting'
  )
  check(number(value.min) && number(value.max) && value.min < value.max, 'invalid numeric bounds')
  check(
    Number.isInteger(value.precision) && value.precision >= 0 && value.precision <= 6,
    'precision must be 0–6'
  )
  const scale = 10 ** value.precision
  check(
    Math.round(value.min * scale) / scale === value.min &&
      Math.round(value.max * scale) / scale === value.max,
    'bounds must match the precision'
  )
  entries(value.bands, (band) => {
    check(
      number(band.min) &&
        number(band.max) &&
        band.min <= band.max &&
        band.min >= value.min &&
        band.max <= value.max,
      'context band is outside the bounds'
    )
    check(text(band.text), 'context band text is required')
  })
  entries(value.modifiers, (modifier) => {
    check(
      text(modifier.name) && text(modifier.condition),
      'modifier name and condition are required'
    )
    check(
      number(modifier.delta) && modifier.delta !== 0,
      'modifier adjustment must be a nonzero number'
    )
    check(
      Math.round(modifier.delta * scale) / scale === modifier.delta,
      'modifier adjustment must match the precision'
    )
  })
}
export function validateVariableInstances(value: VariableInstance[]): void {
  entries(value, (instance) => {
    check(
      instance.private === undefined || typeof instance.private === 'boolean',
      'invalid privacy override'
    )
    check(text(instance.classId) && text(instance.name), 'variable name and class are required')
    check(
      instance.classSnapshot &&
        Number.isInteger(instance.classSnapshot.revision) &&
        instance.classSnapshot.revision > 0,
      'class snapshot is required'
    )
    check(
      instance.bands === undefined || Array.isArray(instance.bands),
      'invalid context band override'
    )
    check(
      instance.modifiers === undefined || Array.isArray(instance.modifiers),
      'invalid modifier override'
    )
    validateVariableDefinition(instance.classSnapshot)
    const definition = {
      ...instance.classSnapshot,
      bands: instance.bands ?? instance.classSnapshot.bands,
      modifiers: instance.modifiers ?? instance.classSnapshot.modifiers,
    }
    validateVariableDefinition(definition)
    check(
      number(instance.initial) &&
        instance.initial >= definition.min &&
        instance.initial <= definition.max,
      'starting value is outside the bounds'
    )
    check(
      normalizeVariableValue(definition, instance.initial) === instance.initial,
      'starting value must match the precision'
    )
  })
}
export function normalizeVariableValue(
  def: Pick<VariableDefinition, 'min' | 'max' | 'precision'>,
  value: number
): number {
  check(Number.isFinite(value), 'value must be finite')
  const clamped = Math.max(def.min, Math.min(def.max, value))
  return Math.max(def.min, Math.min(def.max, Number(clamped.toFixed(def.precision))))
}
export function resolveVariables(
  owners: Array<{
    _id: string
    name: string
    kind: 'character' | 'scenario' | 'place'
    variables?: VariableInstance[]
  }>,
  classes: VariableClass[],
  mainCharacterName: string,
  previous: ResolvedVariable[] = []
): ResolvedVariable[] {
  const result: ResolvedVariable[] = []
  const seen = new Set<string>()
  for (const owner of owners) {
    validateVariableInstances(owner.variables || [])
    for (const instance of owner.variables || []) {
      const cls = classes.find((item) => item._id === instance.classId) || instance.classSnapshot
      const def = {
        ...cls,
        name: instance.name,
        private: instance.private ?? cls.private ?? true,
        bands: instance.bands ?? cls.bands,
        modifiers: instance.modifiers ?? cls.modifiers,
      }
      validateVariableDefinition(def)
      const id = `${owner.kind}:${owner._id}:${instance.id}`
      if (seen.has(id)) continue
      seen.add(id)
      result.push({
        name: def.name,
        private: def.private,
        min: def.min,
        max: def.max,
        precision: def.precision,
        bands: def.bands.map((b) => ({ ...b })),
        modifiers: def.modifiers.map((m) => ({ ...m })),
        id,
        instanceId: instance.id,
        classId: instance.classId,
        revision: cls.revision,
        ownerId: owner._id,
        ownerKind: owner.kind,
        ownerName: owner.kind === 'scenario' ? mainCharacterName : owner.name,
        ownerLabel: owner.name,
        initial: normalizeVariableValue(
          def,
          previous.find((item) => item.id === id)?.initial ?? instance.initial
        ),
      })
    }
  }
  check(result.length <= 100, 'at most 100 variables may be active')
  return result
}
/** Adopt new attachments when a participant joins, retaining the chat's saved definitions. */
export function adoptParticipantVariables(
  previous: ResolvedVariable[] = [],
  participant: { _id: string; name: string; kind: 'character'; variables?: VariableInstance[] },
  classes: VariableClass[]
): ResolvedVariable[] {
  const adopted = new Set(previous.map((def) => def.id))
  const variables = (participant.variables || []).filter(
    (instance) => !adopted.has(`character:${participant._id}:${instance.id}`)
  )
  const result = previous.concat(
    resolveVariables([{ ...participant, variables }], classes, participant.name)
  )
  check(result.length <= 100, 'at most 100 variables may be active')
  return result
}

/** Adopt a location's attachments without replacing saved definitions or past location values. */
export function adoptPlaceVariables(
  previous: ResolvedVariable[] = [],
  place: { _id: string; name: string; kind: 'place'; variables?: VariableInstance[] } | undefined,
  classes: VariableClass[]
): ResolvedVariable[] {
  if (!place) return previous
  const adopted = new Set(previous.map((def) => def.id))
  const variables = (place.variables || []).filter(
    (instance) => !adopted.has(`place:${place._id}:${instance.id}`)
  )
  const result = previous.concat(resolveVariables([{ ...place, variables }], classes, place.name))
  validateResolvedVariables(result)
  return result
}

/** Only the replying character's variables, scenarios, and the current place may be updated. */
export function participantVariables(
  defs: ResolvedVariable[],
  characterId: string,
  currentPlaceId?: string
): ResolvedVariable[] {
  return defs.filter((def) =>
    def.ownerKind === 'place'
      ? def.ownerId === currentPlaceId
      : def.ownerKind === 'scenario' || def.ownerId === characterId
  )
}
export function validateResolvedVariables(value: ResolvedVariable[]): void {
  check(Array.isArray(value) && value.length <= 100, 'invalid chat snapshot')
  const seen = new Set<string>()
  for (const variable of value) {
    validateVariableDefinition(variable)
    check(text(variable.id) && !seen.has(variable.id), 'invalid or duplicate variable ID')
    check(
      text(variable.ownerName) &&
        text(variable.ownerId) &&
        text(variable.classId) &&
        text(variable.instanceId),
      'invalid variable owner'
    )
    check(['character', 'scenario', 'place'].includes(variable.ownerKind), 'invalid owner kind')
    check(Number.isInteger(variable.revision) && variable.revision > 0, 'invalid class revision')
    check(
      number(variable.initial) &&
        normalizeVariableValue(variable, variable.initial) === variable.initial,
      'invalid starting value'
    )
    seen.add(variable.id)
  }
}
/** Read the entire selected branch, never the token-limited prompt history. */
export function variableState(
  defs: ResolvedVariable[],
  messages: VariableMessage[],
  leafId?: string
): Record<string, number> {
  let branch = messages
  if (leafId) {
    const byId = new Map(messages.map((msg) => [msg._id, msg]))
    branch = []
    const seen = new Set<string>()
    let current = byId.get(leafId)
    while (current && !seen.has(current._id)) {
      seen.add(current._id)
      branch.unshift(current)
      current = current.parent ? byId.get(current.parent) : undefined
    }
  }
  const state: Record<string, number> = Object.fromEntries(defs.map((def) => [def.id, def.initial]))
  for (const msg of branch) {
    const result = msg.json?.variables
    if (!Array.isArray(result?.changes)) continue
    for (const change of result.changes) {
      if (!change || !Array.isArray(change.modifierIds)) continue
      const def = defs.find((item) => item.id === change.variableId)
      if (!def) continue
      // Manual changes set an absolute value; generated changes replay their recorded adjustment.
      const value = change.modifierIds.length
        ? state[def.id] + (change.delta ?? change.after - change.before)
        : change.after
      if (Number.isFinite(value)) state[def.id] = normalizeVariableValue(def, value)
    }
  }
  return state
}
/** Stable names stay short enough for provider schemas without exposing display names. */
export function modifierField(variableId: string, modifierId: string): string {
  let hash = 14695981039346656037n
  for (const char of `${variableId}\0${modifierId}`) {
    hash ^= BigInt(char.codePointAt(0)!)
    hash = BigInt.asUintN(64, hash * 1099511628211n)
  }
  return VARIABLE_PREFIX + hash.toString(16).padStart(16, '0')
}
export function variableFields(defs: ResolvedVariable[]): JsonField[] {
  const fields = defs.flatMap((def) =>
    def.modifiers.map((modifier) => ({
      name: modifierField(def.id, modifier.id),
      disabled: false,
      type: {
        type: 'bool' as const,
        description: `${def.ownerName}: ${def.name}. Apply ${modifier.name} (${
          modifier.delta > 0 ? '+' : ''
        }${modifier.delta}) only when: ${modifier.condition.replace(
          /{{char}}/gi,
          () => def.ownerName
        )}`,
      },
    }))
  )
  check(
    new Set(fields.map((field) => field.name)).size === fields.length,
    'modifier field collision'
  )
  return fields
}
export function assertVariableSupport(
  service?: string,
  format?: string,
  subscriptionCapable?: boolean
): void {
  const supported =
    ['openai', 'openrouter'].includes(service || '') ||
    [
      'openai',
      'openai-chat',
      'openai-chatv2',
      'lm-studio',
      'gemini',
      'llamacpp',
      'arli',
      'vllm',
      'tabby',
    ].includes(format || '') ||
    (service === 'agnaistic' && subscriptionCapable === true)
  check(
    supported,
    'this provider does not advertise structured output support. Choose a compatible provider or disable automatic variable updates in the Variables panel.'
  )
}
export function withVariableSchema(
  schema: ResponseSchema | undefined,
  defs: ResolvedVariable[]
): ResponseSchema {
  const fields = schema?.schema || []
  check(
    !fields.some((field) => field.name.startsWith(VARIABLE_PREFIX)),
    'schema uses reserved variable field names'
  )
  return {
    response: schema?.response || '{{response}}',
    history: schema?.history || '{{response}}',
    imageCaption: schema?.imageCaption || '',
    systemPrompt: schema?.systemPrompt || '',
    jailbreak: schema?.jailbreak || '',
    schema: [...fields, ...variableFields(defs)],
  }
}
export function applyVariableModifiers(
  defs: ResolvedVariable[],
  before: Record<string, number>,
  selections: Record<string, unknown>
): VariableResult {
  check(
    selections && typeof selections === 'object' && !Array.isArray(selections),
    'invalid modifier output'
  )
  const issues = modifierSelectionIssues(defs, selections)
  check(!issues.length, issues.join('\n'))
  const values: Record<string, number> = {}
  const changes: VariableChange[] = []
  for (const def of defs) {
    const start = normalizeVariableValue(def, before[def.id] ?? def.initial)
    const selected: VariableModifier[] = []
    for (const modifier of def.modifiers) {
      const value = selections[modifierField(def.id, modifier.id)]
      if (value === true) selected.push(modifier)
    }
    const after = normalizeVariableValue(
      def,
      start + selected.reduce((sum, modifier) => sum + modifier.delta, 0)
    )
    values[def.id] = after
    if (selected.length)
      changes.push({
        variableId: def.id,
        modifierIds: selected.map((m) => m.id),
        delta: selected.reduce((sum, modifier) => sum + modifier.delta, 0),
        before: start,
        after,
      })
  }
  return { values, changes }
}

function modifierSelectionIssues(defs: ResolvedVariable[], selections: Record<string, unknown>) {
  const issues: string[] = []
  const allowed = new Set(variableFields(defs).map((field) => field.name))
  for (const key of Object.keys(selections)) {
    if (key.startsWith(VARIABLE_PREFIX) && !allowed.has(key))
      issues.push(`unknown modifier selection ${JSON.stringify(key)}`)
  }
  for (const def of defs) {
    for (const modifier of def.modifiers) {
      const key = modifierField(def.id, modifier.id)
      const label = `modifier selection for ${def.ownerName} / ${def.name} / ${modifier.name}`
      if (!Object.hasOwn(selections, key)) issues.push(`missing ${label}`)
      else if (typeof selections[key] !== 'boolean')
        issues.push(`invalid ${label} (expected true or false)`)
    }
  }
  return issues
}

/** Validate the final model output before the streaming hydrator can repair or drop fields. */
export function parseVariableOutput(
  raw: string,
  schema: NonNullable<ReturnType<typeof prepareJsonSchema>>,
  defs: ResolvedVariable[],
  completion: { hasReasoning: boolean; finishReason?: unknown }
): JsonOutput {
  const body = raw.trim()
  const hitTokenLimit =
    completion.finishReason === 'length' ||
    completion.finishReason === 'max_tokens' ||
    completion.finishReason === 'max_output_tokens' ||
    completion.finishReason === 'MAX_TOKENS'
  if (!body) {
    const message = completion.hasReasoning
      ? 'the model returned reasoning only and did not produce the JSON response'
      : 'the model did not produce a JSON response'
    check(
      false,
      hitTokenLimit ? `${message}. The provider reported an output-token limit.` : message
    )
  }
  const fenced = /^```(?:json)?\s+([\s\S]*?)\s*```$/i.exec(body)
  const json = fenced?.[1] ?? body
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    check(
      false,
      hitTokenLimit
        ? 'the provider reported an output-token limit and the JSON response is malformed or incomplete'
        : 'the model returned malformed or incomplete JSON'
    )
  }
  check(
    parsed && typeof parsed === 'object' && !Array.isArray(parsed),
    'expected a JSON object from the model'
  )
  const values = parsed as Record<string, unknown>
  const issues = modifierSelectionIssues(defs, values)
  const allowed = new Set<string>()
  for (const field of schema.schema) {
    const name = field.name
    if (name.startsWith(VARIABLE_PREFIX)) continue
    allowed.add(name)
    const isResponse = schema.aliases[name] === 'response'
    if (isResponse) allowed.add('response')
    const key = isResponse && !Object.hasOwn(values, name) ? 'response' : name
    const value = values[key]
    const label = JSON.stringify(name)
    if (!Object.hasOwn(values, key)) {
      issues.push(`missing field ${label}`)
      continue
    }
    switch (field.type.type) {
      case 'string':
        if (typeof value !== 'string') issues.push(`invalid field ${label} (expected a string)`)
        else if (isResponse && !value.trim()) issues.push(`empty field ${label}`)
        else if (
          field.type.maxLength &&
          field.type.maxLength > 0 &&
          [...value].length > field.type.maxLength
        )
          issues.push(`field ${label} exceeds ${field.type.maxLength} characters`)
        break
      case 'integer':
        if (!Number.isInteger(value)) issues.push(`invalid field ${label} (expected an integer)`)
        break
      case 'enum':
        if (typeof value !== 'string' || !field.type.enum.includes(value))
          issues.push(`invalid field ${label} (expected one of ${JSON.stringify(field.type.enum)})`)
        break
      case 'bool':
        if (typeof value !== 'boolean')
          issues.push(`invalid field ${label} (expected true or false)`)
        break
    }
  }
  for (const key of Object.keys(values)) {
    if (!key.startsWith(VARIABLE_PREFIX) && !allowed.has(key))
      issues.push(`unexpected field ${JSON.stringify(key)}`)
  }
  check(
    !issues.length,
    `the response has ${issues.length} field ${
      issues.length === 1 ? 'issue' : 'issues'
    }.\n${issues.join('\n')}`
  )
  return schema.hydrator(json)
}

export function finalizeVariableOutput(
  output: JsonOutput,
  defs: ResolvedVariable[],
  before: Record<string, number>
): JsonOutput {
  check(
    output && typeof output.response === 'string' && output.response.trim().length > 0,
    'the model response is empty'
  )
  const variables = applyVariableModifiers(defs, before, output.values)
  const values = Object.fromEntries(
    Object.entries(output.values).filter(([key]) => !key.startsWith(VARIABLE_PREFIX))
  )
  return { ...output, values, variables }
}
export function variableContext(
  defs: ResolvedVariable[],
  state: Record<string, number>,
  userName = 'You',
  automaticUpdates = true,
  characterId?: string
): string {
  if (!defs.length) return ''
  const hasEditable = defs.some(
    (def) => !characterId || def.ownerKind !== 'character' || def.ownerId === characterId
  )
  const lines = hasEditable
    ? [
        '[Chat variables]',
        'The values and active context text below are authoritative facts about the current state of their owner. Apply them when deciding what happens in this response. For the character you are portraying, this state governs their current emotions, motivations, capabilities, decisions, dialogue, and actions. When a current state conflicts with default personality traits, example dialogue, or behavior in earlier messages, the current state takes precedence; express the personality within those constraints. Reflect the consequences in what the character actually does, rather than merely mentioning the state while continuing incompatible behavior. For example, a normally fearless character who is currently very afraid and looking to flee should make choices driven by fear and escape. Scenario and place states constrain the situation and environment. Context for other characters describes their state; it does not grant knowledge of their private thoughts. These facts apply even when no modifiers are selected or automatic updates are disabled. Use the values supplied here for this response; modifier results take effect afterward.',
      ]
    : []
  if (hasEditable && !automaticUpdates) lines.push('Automatic variable updates are disabled.')
  for (const def of defs) {
    const readOnly = !!characterId && def.ownerKind === 'character' && def.ownerId !== characterId
    const value = state[def.id] ?? def.initial
    const replace = (text: string) =>
      text.replace(/{{char}}/gi, () => def.ownerName).replace(/{{user}}/gi, () => userName)
    if (!readOnly)
      lines.push(
        `${
          def.ownerKind === 'character'
            ? def.ownerName
            : `${def.ownerKind === 'place' ? 'Place' : 'Scenario'}: ${
                def.ownerLabel || def.ownerId
              }`
        } — ${def.name}: ${value} (range ${def.min} to ${def.max})`
      )
    for (const band of def.bands) {
      if (value >= band.min && value <= band.max)
        lines.push(readOnly ? replace(band.text) : `Current state: ${replace(band.text)}`)
    }
  }
  return lines.join('\n')
}

/** Public participant state is visible context, never part of another character's update schema. */
export function participantVariableContext(
  chat: Pick<
    AppSchema.Chat,
    | 'variables'
    | 'characterId'
    | 'characters'
    | 'tempCharacters'
    | 'currentPlaceId'
    | 'variableUpdatesDisabled'
  >,
  characterId: string,
  state: Record<string, number>,
  userName = 'You',
  impersonateId?: string
): string {
  const present = new Set([
    chat.characterId,
    characterId,
    impersonateId,
    ...Object.keys(chat.characters || {}).filter((id) => chat.characters?.[id]),
    ...Object.values(chat.tempCharacters || {})
      .filter((char) => !char.deletedAt && char.favorite !== false)
      .map((char) => char._id),
  ])
  const editable = new Set(
    participantVariables(chat.variables || [], characterId, chat.currentPlaceId).map(
      (def) => def.id
    )
  )
  const visible = (chat.variables || []).filter(
    (def) =>
      editable.has(def.id) ||
      (def.ownerKind === 'character' && def.private === false && present.has(def.ownerId))
  )
  return variableContext(visible, state, userName, !chat.variableUpdatesDisabled, characterId)
}
