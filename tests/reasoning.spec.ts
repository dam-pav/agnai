import { expect } from 'chai'
import { extractReasoning, preserveReasoning } from '../common/reasoning'
import { joinThoughtTokens } from '../common/requests/util'

describe('Response thinking', () => {
  it('preserves thinking when an edited structured response replaces the dialogue', () => {
    const saved = preserveReasoning('<think>Original plan</think>Old answer', 'Edited answer')
    expect(extractReasoning(saved)).to.deep.equal({
      thoughts: ['Original plan'],
      content: 'Edited answer',
    })
    expect(preserveReasoning(saved, 'Formatted edited answer')).to.equal(
      '<think>Original plan</think>Formatted edited answer'
    )
    expect(preserveReasoning(saved, 'Edited again')).to.equal(
      '<think>Original plan</think>Edited again'
    )
  })

  it('keeps multiple stored thought sections and supports empty edited answers', () => {
    const saved = preserveReasoning('<think>First</think>Old<think>Second</think>', '')
    expect(extractReasoning(saved)).to.deep.equal({ thoughts: ['First', 'Second'], content: '' })
  })

  it('does not duplicate thinking already present in the edited response', () => {
    const edited = '<think>Edited plan</think>Edited answer'
    expect(preserveReasoning('<think>Original</think>Old', edited)).to.equal(edited)
    expect(preserveReasoning('Old answer', 'Edited answer')).to.equal('Edited answer')
  })

  it('keeps an unfinished streamed thought separate from the answer', () => {
    expect(extractReasoning('<think>Still thinking')).to.deep.equal({
      thoughts: ['Still thinking'],
      content: '',
    })
  })

  it('keeps separate reasoning deltas available before and after answer tokens arrive', () => {
    expect(extractReasoning({ thoughts: 'Plan', tokens: '' })).to.deep.equal({
      thoughts: ['Plan'],
      content: '',
    })
    expect(extractReasoning({ thoughts: 'Plan', tokens: 'Answer' })).to.deep.equal({
      thoughts: ['Plan'],
      content: 'Answer',
    })
  })

  it('preserves thinking when generation stops before the answer', () => {
    const saved = joinThoughtTokens('', 'Interrupted thought')
    expect(extractReasoning(saved)).to.deep.equal({
      thoughts: ['Interrupted thought'],
      content: '',
    })
  })

  it('retains multiple thought sections and the surrounding answer', () => {
    expect(
      extractReasoning('Before<think>First</think>Middle<think>Second</think>After')
    ).to.deep.equal({ thoughts: ['First', 'Second'], content: 'Before\nMiddle\nAfter' })
  })

  it('recognizes custom delimiters and standard provider delimiters', () => {
    const opts = {
      tags: {
        start: '[thinking]',
        end: '[/thinking]',
        enabled: true,
        exclude: false,
        effort: 'low' as const,
        maxTokens: 1024,
      },
    }
    expect(extractReasoning('[thinking]Plan[/thinking]Answer', opts)).to.deep.equal({
      thoughts: ['Plan'],
      content: 'Answer',
    })
    expect(extractReasoning('<think>Plan</think>Answer', opts)).to.deep.equal({
      thoughts: ['Plan'],
      content: 'Answer',
    })
    expect(
      extractReasoning(
        preserveReasoning('[thinking]Plan[/thinking]Answer', 'Edited answer', opts.tags),
        opts
      )
    ).to.deep.equal({ thoughts: ['Plan'], content: 'Edited answer' })
  })

  it('leaves ordinary responses unchanged', () => {
    expect(extractReasoning('Answer')).to.deep.equal({ thoughts: [], content: 'Answer' })
  })
})
