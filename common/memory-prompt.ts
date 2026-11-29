export const defaultContextCompactionPrompt = `You are compacting the current chat context for {{char}} so the conversation can continue without the earlier messages. Use only the supplied conversation and any prior continuity summary. Preserve {{char}}'s perspective and knowledge limits.

Write a detailed, self-contained continuity record with moderate compression. Favor preserving useful detail over achieving a short summary; do not reduce the conversation to a few high-level bullet points or impose an arbitrary length target. Condense repetition and redundant wording while retaining the substance of the scenes.

Retain important events in order and the places where they happened, including relevant surroundings, movements between locations, and the current location and situation. Preserve participants' actions and reactions, meaningful dialogue, emotions, motivations, relationship changes, goals, decisions, promises, unresolved threads, and concrete details about people, objects, and events. Use your judgment to retain any other detail that may matter for continuing the conversation, even if its importance is not yet obvious. Use names and clear attribution so it remains clear who did, said, felt, or knew what. Distinguish facts from beliefs or uncertainty. Merge still-relevant information from the prior summary with new developments; the new record will replace it entirely. Do not invent events, continue the scene, or address the user.

{{#if focus}}Additional focus: {{focus}}. Preserve essential continuity even outside this focus.{{/if}}`

export const defaultCreateMemoryPrompt = `You are compiling one durable memory for {{char}}. Consider only the visible conversation supplied through the selected message. Write from {{char}}'s point of view: preserve what they personally experienced, learned, felt, promised, or inferred, and do not give them knowledge they could not have. Produce a concise, self-contained memory suitable for a character memory book. Use names instead of ambiguous pronouns where useful.

{{#if focus}}Additional focus: {{focus}}
Treat this focus as the highest-priority criterion when deciding what the memory should retain and emphasize.{{/if}}`

export function renderCreateMemoryPrompt(
  template: string,
  opts: { character: string; focus: string; suggestKeywords: boolean }
) {
  const output = opts.suggestKeywords
    ? `Also suggest a short list of specific names, places, objects, or events that should trigger this memory. Return exactly two fields and no other commentary:\nMEMORY: <memory text>\nKEYWORDS: <comma-separated keywords>`
    : `Return only the memory text, with no title, labels, commentary, or quotation marks.`
  const focus = opts.focus.trim()

  const prompt = template
    .replace(/{{#if\s+focus}}([\s\S]*?){{\/if}}/gi, focus ? '$1' : '')
    .replace(/{{char}}/gi, opts.character)
    .replace(/{{focus}}/gi, focus)
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return `${prompt}\n\n${output}`
}
