import { describe, expect, it } from 'vitest'
import { toNormalizedRects } from './rects'

describe('toNormalizedRects', () => {
  const container = { left: 100, top: 50, width: 400, height: 800 }

  it('converts client rects to 0-1 fractions of the container', () => {
    const result = toNormalizedRects([{ left: 200, top: 250, width: 100, height: 20 }], container)
    expect(result).toEqual([{ x: 0.25, y: 0.25, width: 0.25, height: 0.025 }])
  })

  it('skips zero-sized rects', () => {
    const result = toNormalizedRects(
      [
        { left: 100, top: 50, width: 0, height: 10 },
        { left: 100, top: 50, width: 10, height: 0 },
        { left: 100, top: 50, width: 10, height: 10 },
      ],
      container,
    )
    expect(result).toHaveLength(1)
  })

  it('returns an empty array for a zero-sized container', () => {
    expect(toNormalizedRects([{ left: 0, top: 0, width: 10, height: 10 }], { left: 0, top: 0, width: 0, height: 100 })).toEqual([])
  })
})
