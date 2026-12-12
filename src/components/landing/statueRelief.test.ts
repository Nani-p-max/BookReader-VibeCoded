import { describe, expect, it } from 'vitest'
import {
  buildReliefHeightmap,
  computeInteriorDistance,
  heightmapToTextureBytes,
  sampleHeightmap,
} from './statueRelief'

function disc(size: number, radius: number) {
  const alpha = new Float32Array(size * size)
  const lum = new Float32Array(size * size).fill(0.5)
  const c = (size - 1) / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (Math.hypot(x - c, y - c) <= radius) alpha[y * size + x] = 1
    }
  }
  return { alpha, lum }
}

describe('statueRelief', () => {
  it('computes interior distance for a filled square', () => {
    const w = 7
    const mask = new Uint8Array(w * w)
    for (let y = 1; y <= 5; y++) for (let x = 1; x <= 5; x++) mask[y * w + x] = 1
    const d = computeInteriorDistance(mask, w, w)
    expect(d[3 * w + 3]).toBeGreaterThan(2.5)
    expect(d[3 * w + 3]).toBeLessThan(3.5)
    expect(d[1 * w + 1]).toBe(1)
    expect(d[1 * w + 3]).toBe(1)
    expect(d[0]).toBe(0)
  })

  it('builds a bounded relief that is zero outside the silhouette', () => {
    const size = 32
    const { alpha, lum } = disc(size, 12)
    const h = buildReliefHeightmap(alpha, lum, size, size)
    let max = 0
    for (let i = 0; i < h.length; i++) {
      expect(h[i]).toBeGreaterThanOrEqual(0)
      expect(h[i]).toBeLessThanOrEqual(1)
      if (alpha[i] <= 0.5) expect(h[i]).toBe(0)
      if (h[i] > max) max = h[i]
    }
    expect(max).toBeCloseTo(1, 5)
    const center = h[16 * size + 16]
    // pixel 2px inside the edge along the row (edge near x=4)
    const nearEdge = h[16 * size + 6]
    expect(center).toBeGreaterThan(nearEdge)
  })

  it('returns zeros for empty or mismatched input', () => {
    const empty = buildReliefHeightmap(new Float32Array(16), new Float32Array(16), 4, 4)
    expect(Array.from(empty).every((v) => v === 0)).toBe(true)
    const bad = buildReliefHeightmap(new Float32Array(3), new Float32Array(3), 4, 4)
    expect(bad.length).toBe(16)
    expect(Array.from(bad).every((v) => v === 0)).toBe(true)
  })

  it('packs heightmap bytes with a vertical flip and clamping', () => {
    const bytes = heightmapToTextureBytes([0, 1, 0.5, 0.25], 2, 2, true)
    expect(Array.from(bytes)).toEqual([128, 64, 0, 255])
    const noFlip = heightmapToTextureBytes([Number.NaN, 2, -1, 0.5], 2, 2, false)
    expect(Array.from(noFlip)).toEqual([0, 255, 0, 128])
  })

  it('samples bilinearly with clamping', () => {
    const f = [0, 1, 1, 0]
    expect(sampleHeightmap(f, 2, 2, 0.5, 0.5)).toBeCloseTo(0.5, 6)
    expect(sampleHeightmap(f, 2, 2, 0, 0)).toBe(0)
    expect(sampleHeightmap(f, 2, 2, 1, 0)).toBe(1)
    expect(sampleHeightmap(f, 2, 2, -5, 9)).toBe(1)
    expect(sampleHeightmap(f, 3, 3, 0.5, 0.5)).toBe(0)
  })
})
