import { describe, expect, it } from 'vitest'
import {
  clampCameraAngle,
  computeLanternFlicker,
  computeOpeningProgress,
  computeSceneState,
  detectWebGLSupport,
  DIOGENES_LANTERN_UV,
  getSceneStatuePositions,
  MAX_CAMERA_ANGLE_RAD,
  OPENING_DURATION_MS,
  pointerToCameraAngles,
  STATUE_ASPECT,
  toWebGlUv,
} from './lanternMath'

describe('lanternMath', () => {
  it('converts top-left lantern coordinates to WebGL UV coordinates', () => {
    const uv = toWebGlUv(DIOGENES_LANTERN_UV)
    expect(uv.x).toBeCloseTo(0.758, 4)
    expect(uv.y).toBeCloseTo(0.734, 4)
  })

  it('clamps camera angles strictly within +-6 degrees', () => {
    expect(clampCameraAngle(0.5)).toBeCloseTo(MAX_CAMERA_ANGLE_RAD, 6)
    expect(clampCameraAngle(-0.5)).toBeCloseTo(-MAX_CAMERA_ANGLE_RAD, 6)
    expect(clampCameraAngle(0.03)).toBeCloseTo(0.03, 6)
    expect(clampCameraAngle(Number.NaN)).toBe(0)
  })

  it('maps pointer extremes to camera angles under 6 degrees', () => {
    const corner = pointerToCameraAngles(1, -1)
    expect(Math.abs(corner.yaw)).toBeLessThanOrEqual(MAX_CAMERA_ANGLE_RAD)
    expect(Math.abs(corner.pitch)).toBeLessThanOrEqual(MAX_CAMERA_ANGLE_RAD)

    const outOfRange = pointerToCameraAngles(10, -10)
    expect(Math.abs(outOfRange.yaw)).toBeLessThanOrEqual(MAX_CAMERA_ANGLE_RAD)
    expect(Math.abs(outOfRange.pitch)).toBeLessThanOrEqual(MAX_CAMERA_ANGLE_RAD)

    const center = pointerToCameraAngles(0, 0)
    expect(center.yaw).toBeCloseTo(0, 6)
    expect(center.pitch).toBeCloseTo(0, 6)
  })

  it('keeps opening ignition monotonic and under 2.5 seconds', () => {
    expect(OPENING_DURATION_MS).toBeLessThan(2500)
    expect(computeOpeningProgress(-50)).toBe(0)
    expect(computeOpeningProgress(100)).toBe(0)

    const samples = [0, 180, 400, 800, 1100, 1700, OPENING_DURATION_MS]
    const values = samples.map((ms) => computeOpeningProgress(ms))
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]!)
    }
    expect(values[values.length - 1]).toBe(1)
    expect(computeOpeningProgress(OPENING_DURATION_MS + 500)).toBe(1)
  })

  it('bounds lantern flicker around ignition level', () => {
    expect(computeLanternFlicker(1.5, 0)).toBe(0)
    for (let t = 0; t < 10; t += 0.17) {
      const f = computeLanternFlicker(t, 1)
      expect(f).toBeGreaterThanOrEqual(0.92)
      expect(f).toBeLessThanOrEqual(1.08)
    }
  })

  it('preserves exact 576x1024 statue aspect ratio', () => {
    expect(STATUE_ASPECT).toBeCloseTo(576 / 1024, 6)
  })

  it('detectWebGLSupport safely returns boolean in jsdom without throwing', () => {
    expect(typeof detectWebGLSupport()).toBe('boolean')
  })

  it('computes continuous scroll scene states across Scenes 1 to 5 and clamps bounds', () => {
    const s1 = computeSceneState(0)
    expect(s1.diogenesOpacity).toBe(1)
    expect(s1.socratesOpacity).toBe(0)
    expect(s1.oxbloodMix).toBe(0)
    expect(s1.diogenesX).toBeCloseTo(1.04, 3)

    const s2 = computeSceneState(1)
    expect(s2.lanternPush).toBeCloseTo(1, 3)
    expect(s2.cameraZOffset).toBeLessThan(-1.4)

    const s3 = computeSceneState(2)
    expect(s3.socratesOpacity).toBeCloseTo(1, 3)
    expect(s3.socratesRise).toBeGreaterThan(0.95)
    expect(s3.highlightSweep).toBeGreaterThan(0.5)

    const s4 = computeSceneState(3)
    expect(s4.oxbloodMix).toBe(1)
    expect(s4.diogenesOpacity).toBe(0)
    expect(s4.socratesOpacity).toBe(0)

    const s5 = computeSceneState(4)
    expect(s5.diogenesOpacity).toBe(1)
    expect(s5.socratesOpacity).toBe(1)
    expect(s5.diogenesX).toBeLessThan(0)
    expect(s5.socratesX).toBeGreaterThan(1)
    expect(s5.finaleMix).toBe(1)

    expect(computeSceneState(-1).progress).toBe(0)
    expect(computeSceneState(99).progress).toBe(4)
  })

  it('centers single statues on mobile and separates both statues in Scene 5', () => {
    const mobile1 = getSceneStatuePositions(computeSceneState(0), true)
    expect(mobile1.diogenesX).toBe(0)
    expect(mobile1.finaleScale).toBe(1)

    const mobile3 = getSceneStatuePositions(computeSceneState(2), true)
    expect(mobile3.socratesX).toBe(0)

    const mobile5 = getSceneStatuePositions(computeSceneState(4), true)
    expect(mobile5.diogenesX).toBeLessThan(-0.5)
    expect(mobile5.socratesX).toBeGreaterThan(0.5)
    expect(mobile5.finaleScale).toBeLessThan(1)
  })
})
