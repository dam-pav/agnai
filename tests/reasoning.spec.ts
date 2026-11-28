import { expect } from 'chai'
import { extractReasoning } from '../common/reasoning'
import { joinThoughtTokens } from '../common/requests/util'

describe('Response thinking', () => {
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
  })

  it('leaves ordinary responses unchanged', () => {
    expect(extractReasoning('Answer')).to.deep.equal({ thoughts: [], content: 'Answer' })
  })
})
