/**
 * Pure helpers that turn a flat statue cut-out (RGBA photograph with alpha)
 * into a sculpted relief heightmap. The heightmap displaces a subdivided plane
 * in the vertex shader and supplies surface normals in the fragment shader, so
 * the lantern light rakes across real form instead of a flat card.
 *
 * Height profile = rounded silhouette bevel (distance to the alpha edge)
 *                + broad body mass (normalised interior distance)
 *                + a little high-passed luminance for carved surface detail.
 * Height is exactly 0 outside and at the silhouette, so displaced geometry
 * never tears at the cut-out edge.
 */

export interface ReliefOptions {
  /** Distance (px) over which the silhouette edge rounds up to full bevel. */
  bevelRadius?: number
  /** Weight of the rounded bevel term. */
  bevelWeight?: number
  /** Weight of the broad interior mass term. */
  massWeight?: number
  /** Weight of the high-passed luminance carving term. */
  detailWeight?: number
  /** Number of masked 3x3 smoothing passes applied to the final field. */
  smoothPasses?: number
}

const DEFAULTS: Required<ReliefOptions> = {
  bevelRadius: 14,
  bevelWeight: 0.58,
  massWeight: 0.42,
  detailWeight: 0.16,
  smoothPasses: 2,
}

const ORTHO = 1
const DIAG = Math.SQRT2

/**
 * Two-pass chamfer distance transform. Returns, for each inside pixel
 * (`mask[i] === 1`), the approximate Euclidean distance in pixels to the
 * nearest outside pixel (image borders count as outside). Outside pixels are 0.
 */
export function computeInteriorDistance(
  mask: Uint8Array,
  width: number,
  height: number,
): Float32Array {
  const size = width * height
  const dist = new Float32Array(size)
  const INF = width + height
  for (let i = 0; i < size; i++) dist[i] = mask[i] ? INF : 0

  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= width || y >= height ? 0 : dist[y * width + x]

  // Forward pass (top-left -> bottom-right)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (dist[i] === 0) continue
      let d = dist[i]
      d = Math.min(d, at(x - 1, y) + ORTHO)
      d = Math.min(d, at(x, y - 1) + ORTHO)
      d = Math.min(d, at(x - 1, y - 1) + DIAG)
      d = Math.min(d, at(x + 1, y - 1) + DIAG)
      dist[i] = d
    }
  }

  // Backward pass (bottom-right -> top-left)
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x
      if (dist[i] === 0) continue
      let d = dist[i]
      d = Math.min(d, at(x + 1, y) + ORTHO)
      d = Math.min(d, at(x, y + 1) + ORTHO)
      d = Math.min(d, at(x + 1, y + 1) + DIAG)
      d = Math.min(d, at(x - 1, y + 1) + DIAG)
      dist[i] = d
    }
  }

  return dist
}

/** Separable box blur restricted to inside pixels (outside stays untouched). */
function maskedBoxBlur(
  src: Float32Array,
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Float32Array {
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0
      let count = 0
      for (let k = -radius; k <= radius; k++) {
        const xx = x + k
        if (xx < 0 || xx >= width) continue
        const j = y * width + xx
        if (!mask[j]) continue
        sum += src[j]
        count++
      }
      const i = y * width + x
      tmp[i] = count > 0 ? sum / count : src[i]
    }
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0
      let count = 0
      for (let k = -radius; k <= radius; k++) {
        const yy = y + k
        if (yy < 0 || yy >= height) continue
        const j = yy * width + x
        if (!mask[j]) continue
        sum += tmp[j]
        count++
      }
      const i = y * width + x
      out[i] = count > 0 ? sum / count : tmp[i]
    }
  }

  return out
}

/**
 * Builds a normalised `[0, 1]` relief heightmap from per-pixel alpha and
 * luminance (both `[0, 1]`, row-major, top row first).
 */
export function buildReliefHeightmap(
  alpha: ArrayLike<number>,
  luminance: ArrayLike<number>,
  width: number,
  height: number,
  options: ReliefOptions = {},
): Float32Array {
  const opts = { ...DEFAULTS, ...options }
  const size = width * height
  const out = new Float32Array(size)
  if (width <= 0 || height <= 0 || alpha.length < size || luminance.length < size) {
    return out
  }

  const mask = new Uint8Array(size)
  let insideCount = 0
  for (let i = 0; i < size; i++) {
    if (alpha[i] > 0.5) {
      mask[i] = 1
      insideCount++
    }
  }
  if (insideCount === 0) return out

  const dist = computeInteriorDistance(mask, width, height)
  let maxDist = 0
  for (let i = 0; i < size; i++) if (dist[i] > maxDist) maxDist = dist[i]
  maxDist = Math.max(1, maxDist)

  const lum = new Float32Array(size)
  for (let i = 0; i < size; i++) lum[i] = mask[i] ? luminance[i] : 0
  const lumFine = maskedBoxBlur(lum, mask, width, height, 1)
  const lumBroad = maskedBoxBlur(lum, mask, width, height, 6)

  const bevelR = Math.max(1, opts.bevelRadius)
  for (let i = 0; i < size; i++) {
    if (!mask[i]) continue
    const d = dist[i]
    const edge = Math.min(1, d / bevelR)
    // Rounded shoulder: steep at the silhouette, flat once fully inside.
    const bevel = Math.sqrt(1 - (1 - edge) * (1 - edge))
    const mass = Math.sqrt(d / maxDist)
    // Carving: brighter-than-surroundings reads as forward, recesses fall back.
    // Faded in with the bevel so the silhouette stays exactly at zero height.
    const detail = (lumFine[i] - lumBroad[i]) * edge
    out[i] = opts.bevelWeight * bevel + opts.massWeight * mass + opts.detailWeight * detail
  }

  let field: Float32Array = out
  for (let pass = 0; pass < opts.smoothPasses; pass++) {
    field = maskedBoxBlur(field, mask, width, height, 1)
  }

  let maxH = 0
  for (let i = 0; i < size; i++) {
    if (!mask[i]) {
      field[i] = 0
      continue
    }
    if (field[i] < 0) field[i] = 0
    if (field[i] > maxH) maxH = field[i]
  }
  if (maxH > 0) {
    for (let i = 0; i < size; i++) field[i] /= maxH
  }
  return field
}

/**
 * Packs a `[0, 1]` heightmap into single-channel bytes for a WebGL
 * `DataTexture`. With `flipY` (default) the first image row is written last so
 * it matches `TextureLoader` image textures, where `v = 1` is the top row.
 */
export function heightmapToTextureBytes(
  field: ArrayLike<number>,
  width: number,
  height: number,
  flipY = true,
): Uint8Array {
  const bytes = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const dstRow = flipY ? height - 1 - y : y
    for (let x = 0; x < width; x++) {
      const v = field[y * width + x]
      const c = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0
      bytes[dstRow * width + x] = Math.round(c * 255)
    }
  }
  return bytes
}

/**
 * Bilinearly samples a heightmap at image coordinates (`u` left->right,
 * `vTop` top->bottom, both `[0, 1]`). Used to sit the lantern halo exactly on
 * the displaced surface of the sculpted lantern.
 */
export function sampleHeightmap(
  field: ArrayLike<number>,
  width: number,
  height: number,
  u: number,
  vTop: number,
): number {
  if (width <= 0 || height <= 0 || field.length < width * height) return 0
  const cu = Number.isFinite(u) ? Math.min(1, Math.max(0, u)) : 0
  const cv = Number.isFinite(vTop) ? Math.min(1, Math.max(0, vTop)) : 0
  const fx = cu * (width - 1)
  const fy = cv * (height - 1)
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const x1 = Math.min(width - 1, x0 + 1)
  const y1 = Math.min(height - 1, y0 + 1)
  const tx = fx - x0
  const ty = fy - y0
  const a = field[y0 * width + x0]
  const b = field[y0 * width + x1]
  const c = field[y1 * width + x0]
  const d = field[y1 * width + x1]
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
}
