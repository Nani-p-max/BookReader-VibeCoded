/**
 * Pure math, constants, and capability helpers for the BookwormLens 3D lantern stage.
 */

export const PALETTE = {
  black: '#000000',
  alabaster: '#F5F4F0',
  ash: '#A8A8A4',
  whiteLight: '#FFFFFF',
  silverLight: '#DCE2E8',
  mist: '#14181A',
  oxblood: '#8C1620',
} as const

/** Maximum camera turn in degrees so 2.5D statue planes never reveal flatness. */
export const MAX_CAMERA_ANGLE_DEG = 6
export const MAX_CAMERA_ANGLE_RAD = (MAX_CAMERA_ANGLE_DEG * Math.PI) / 180

/** Lantern centre in image coordinates (75.8% from left, 26.6% from top). */
export const DIOGENES_LANTERN_UV = { x: 0.758, y: 0.266 } as const

/** Opening ignition duration in milliseconds (strictly under 2.5s). */
export const OPENING_DURATION_MS = 2300

/** Exact natural aspect ratio of both statue WebP cutouts (576 x 1024). */
export const STATUE_ASPECT = 576 / 1024

/**
 * Converts top-left image UV coordinates (`y = 0` at top) to WebGL texture
 * UV coordinates (`y = 1` at top when `flipY = true`).
 */
export function toWebGlUv(point: { x: number; y: number }): { x: number; y: number } {
  return {
    x: Math.min(1, Math.max(0, point.x)),
    y: Math.min(1, Math.max(0, 1 - point.y)),
  }
}

/** Clamps any camera angle in radians strictly within [-6°, +6°]. */
export function clampCameraAngle(radians: number): number {
  if (!Number.isFinite(radians)) return 0
  return Math.min(MAX_CAMERA_ANGLE_RAD, Math.max(-MAX_CAMERA_ANGLE_RAD, radians))
}

/**
 * Maps normalized pointer coordinates (`nx`, `ny` in `[-1, 1]`) to subtle
 * camera yaw and pitch angles, strictly clamped within `±6°`.
 */
export function pointerToCameraAngles(
  nx: number,
  ny: number,
): { yaw: number; pitch: number } {
  const cx = Number.isFinite(nx) ? Math.min(1, Math.max(-1, nx)) : 0
  const cy = Number.isFinite(ny) ? Math.min(1, Math.max(-1, ny)) : 0

  const maxYaw = (5.2 * Math.PI) / 180
  const maxPitch = (2.8 * Math.PI) / 180

  return {
    yaw: clampCameraAngle(-cx * maxYaw),
    pitch: clampCameraAngle(cy * maxPitch),
  }
}

/**
 * Computes the opening ignition envelope `[0, 1]` for `elapsedMs`.
 * - `0..180ms`: dark beat before spark
 * - `180..1100ms`: rapid warm spark ignition
 * - `1100..durationMs`: smooth studio bloom to 1.0
 */
export function computeOpeningProgress(
  elapsedMs: number,
  durationMs: number = OPENING_DURATION_MS,
): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0
  if (durationMs <= 0 || elapsedMs >= durationMs) return 1

  const beatMs = Math.min(180, durationMs * 0.08)
  if (elapsedMs <= beatMs) return 0

  const sparkEndMs = Math.min(durationMs * 0.52, Math.max(beatMs + 1, 1100))
  if (elapsedMs <= sparkEndMs) {
    const t = (elapsedMs - beatMs) / (sparkEndMs - beatMs)
    // Ease-out cubic spark up to 0.72
    const eased = 1 - Math.pow(1 - t, 3)
    return 0.72 * eased
  }

  const t = (elapsedMs - sparkEndMs) / (durationMs - sparkEndMs)
  // Smooth ease-in-out bloom from 0.72 to 1.0
  const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
  return 0.72 + 0.28 * eased
}

/**
 * Organic multi-sine lantern flame flicker centered near 1.0 (±7%) scaled
 * by the current ignition envelope `[0, 1]`.
 */
export function computeLanternFlicker(timeSec: number, ignition: number): number {
  const clampedIgnition = Number.isFinite(ignition)
    ? Math.min(1, Math.max(0, ignition))
    : 0
  if (clampedIgnition <= 0) return 0

  const t = Number.isFinite(timeSec) ? timeSec : 0
  const wave =
    Math.sin(t * 5.7) * 0.036 +
    Math.sin(t * 11.3 + 1.4) * 0.022 +
    Math.sin(t * 19.1 + 0.6) * 0.012

  return clampedIgnition * (1 + wave)
}

/**
 * Safely detects WebGL2 or WebGL support in the current browser environment,
 * releasing the probe context immediately. Returns `false` in SSR/jsdom.
 */
export function detectWebGLSupport(): boolean {
  if (typeof document === 'undefined') return false
  try {
    const canvas = document.createElement('canvas')
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ??
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ??
      canvas.getContext('experimental-webgl')
    if (!gl) return false

    const loseExt =
      typeof (gl as WebGLRenderingContext).getExtension === 'function'
        ? (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context')
        : null
    loseExt?.loseContext()
    return true
  } catch {
    return false
  }
}

export interface SceneState {
  progress: number
  diogenesOpacity: number
  diogenesX: number
  socratesOpacity: number
  socratesRise: number
  socratesX: number
  lanternPush: number
  oxbloodMix: number
  finaleMix: number
  cameraZOffset: number
  highlightSweep: number
  noteReveal: number
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x >= edge1 ? 1 : 0
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

function bell(center: number, radius: number, x: number): number {
  const d = Math.abs(x - center) / radius
  if (d >= 1) return 0
  const inv = 1 - d
  return inv * inv * (3 - 2 * inv)
}

/**
 * Computes continuous 3D scene choreography across all 5 scroll scenes:
 * `0` = Lantern, `1` = Look it up, `2` = Keep it, `3` = Yours, `4` = Begin.
 */
export function computeSceneState(scrollProgress: number): SceneState {
  const p = Number.isFinite(scrollProgress)
    ? Math.min(4, Math.max(0, scrollProgress))
    : 0

  // Diogenes: 1.0 in Scene 1, dims to 0.12 as camera pushes into lantern light,
  // 0 across Scenes 3–4, returns to 1.0 on the left in Scene 5.
  const diogenesScene1 = 1 - smoothstep(0.35, 1.0, p) * 0.88
  const diogenesFadeOut = 1 - smoothstep(1.05, 1.65, p)
  const diogenesReturn = smoothstep(3.35, 3.95, p)
  const diogenesOpacity = clamp01(diogenesScene1 * diogenesFadeOut + diogenesReturn)

  const diogenesShift = smoothstep(2.2, 2.8, p)
  const diogenesX = 1.04 + (-1.32 - 1.04) * diogenesShift

  // Socrates: hidden until Scene 3, rises from dark, fades during Scene 4 oxblood,
  // returns on the right in Scene 5.
  const socratesIn = smoothstep(1.25, 1.95, p)
  const socratesOut = 1 - smoothstep(2.35, 2.85, p)
  const socratesBack = smoothstep(3.35, 3.95, p)
  const socratesOpacity = clamp01(socratesIn * socratesOut + socratesBack)

  const socratesRise = smoothstep(1.35, 2.05, p)
  const socratesX = 1.16 + (1.34 - 1.16) * smoothstep(3.2, 4.0, p)

  // Scene 2 camera push into the lantern light
  const lanternPush = bell(1.0, 0.72, p)

  // Scene 4 oxblood (#7A0E16) flood
  const oxbloodIn = smoothstep(2.35, 2.85, p)
  const oxbloodOut = 1 - smoothstep(3.15, 3.65, p)
  const oxbloodMix = clamp01(oxbloodIn * oxbloodOut)

  // Scene 5 dual-statue central lantern finale
  const finaleMix = smoothstep(3.45, 4.0, p)

  // Camera push-in during Scene 2
  const cameraZOffset = -1.55 * lanternPush

  // Scene 3 highlight sweep & linked note reveal (already visible as user arrives at p=2)
  const highlightSweep = smoothstep(1.55, 1.98, p)
  const noteReveal = smoothstep(1.75, 2.08, p)

  return {
    progress: p,
    diogenesOpacity,
    diogenesX,
    socratesOpacity,
    socratesRise,
    socratesX,
    lanternPush,
    oxbloodMix,
    finaleMix,
    cameraZOffset,
    highlightSweep,
    noteReveal,
  }
}

/**
 * Computes responsive horizontal positions and scale for Diogenes and Socrates.
 * On phones (`isCompact`), Scene 1 & 3 center the active statue above the copy,
 * while Scene 5 separates Diogenes (left) and Socrates (right) with zero overlap.
 */
export function getSceneStatuePositions(
  state: SceneState,
  isCompact: boolean,
): { diogenesX: number; socratesX: number; finaleScale: number } {
  if (!isCompact) {
    return {
      diogenesX: state.diogenesX,
      socratesX: state.socratesX,
      finaleScale: 1,
    }
  }

  return {
    diogenesX: state.finaleMix === 0 ? 0 : -0.68 * state.finaleMix,
    socratesX: state.finaleMix === 0 ? 0 : 0.72 * state.finaleMix,
    finaleScale: 1 - 0.16 * state.finaleMix,
  }
}

/** Maximum statue mesh sway in radians (applied to meshes, never the camera). */
export const MAX_STATUE_SWAY_RAD = (7 * Math.PI) / 180

function finiteOr0(v: number): number {
  return Number.isFinite(v) ? v : 0
}

function clampAbs(v: number, limit: number): number {
  return Math.min(limit, Math.max(-limit, v))
}

/** Gentle statue yaw/pitch toward the pointer plus a slow idle sway. */
export function computeStatueSway(
  nx: number,
  ny: number,
  timeSec: number,
): { yaw: number; pitch: number } {
  const x = finiteOr0(nx)
  const y = finiteOr0(ny)
  const t = finiteOr0(timeSec)
  return {
    yaw: clampAbs(x * 0.11 + Math.sin(t * 0.31) * 0.012, MAX_STATUE_SWAY_RAD),
    pitch: clampAbs(-y * 0.035, MAX_STATUE_SWAY_RAD * 0.5),
  }
}

/** Exponential approach of the lantern-raise boost toward a 0/1 target. */
export function approachBoost(current: number, target: number, dt: number): number {
  const c = Math.min(1, Math.max(0, finiteOr0(current)))
  if (!Number.isFinite(dt) || dt <= 0) return c
  const goal = Math.min(1, Math.max(0, finiteOr0(target)))
  const rate = goal > c ? 4.5 : 2.2
  const next = c + (goal - c) * (1 - Math.exp(-dt * rate))
  return Math.min(1, Math.max(0, next))
}
