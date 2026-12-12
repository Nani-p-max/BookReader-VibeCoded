import { Component, useEffect, useMemo, useRef, useState } from 'react'
import type { MutableRefObject, ReactNode } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  clampCameraAngle,
  computeLanternFlicker,
  computeSceneState,
  DIOGENES_LANTERN_UV,
  getSceneStatuePositions,
  pointerToCameraAngles,
  STATUE_ASPECT,
  toWebGlUv,
} from './lanternMath'
import {
  LANTERN_HALO_FRAGMENT_SHADER,
  LANTERN_HALO_VERTEX_SHADER,
  LIGHT_BEAM_FRAGMENT_SHADER,
  LIGHT_BEAM_VERTEX_SHADER,
  MOSS_FOG_FRAGMENT_SHADER,
  MOSS_FOG_VERTEX_SHADER,
  STATUE_FRAGMENT_SHADER,
  STATUE_VERTEX_SHADER,
} from './lanternShader'

export interface LanternScene3DProps {
  ignitionRef: MutableRefObject<number>
  scrollProgressRef: MutableRefObject<number>
  pointerRef: MutableRefObject<{ x: number; y: number }>
  isActive: boolean
  isCompact: boolean
  onWebGLFailure: () => void
}

interface ErrorBoundaryProps {
  onError: () => void
  children: ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
}

class WebGLErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch() {
    this.props.onError()
  }

  render() {
    if (this.state.hasError) return null
    return this.props.children
  }
}

interface FolioSpec {
  id: string
  pos: [number, number, number]
  rot: [number, number, number]
  size: [number, number]
  phase: number
}

const FLOATING_FOLIOS: FolioSpec[] = [
  { id: 'f1', pos: [-2.15, 0.72, -2.1], rot: [0.08, 0.34, -0.06], size: [0.68, 0.96], phase: 0.2 },
  { id: 'f2', pos: [-1.35, -0.62, -2.85], rot: [-0.06, 0.24, 0.05], size: [0.62, 0.88], phase: 1.4 },
  { id: 'f3', pos: [0.18, 0.96, -3.4], rot: [0.1, -0.14, 0.04], size: [0.74, 1.04], phase: 2.6 },
  { id: 'f4', pos: [2.15, 0.84, -2.35], rot: [0.06, -0.36, -0.04], size: [0.64, 0.9], phase: 3.8 },
  { id: 'f5', pos: [2.42, -0.52, -3.15], rot: [-0.08, -0.28, 0.06], size: [0.72, 1.0], phase: 5.0 },
]

function createPlaceholderTexture(): THREE.DataTexture {
  const data = new Uint8Array([0, 0, 0, 0])
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat)
  tex.needsUpdate = true
  return tex
}

function FloatingFolio({
  spec,
  onRegister,
}: {
  spec: FolioSpec
  onRegister: (group: THREE.Group | null) => void
}) {
  const [boxGeom, edgeGeom] = useMemo(() => {
    const box = new THREE.BoxGeometry(spec.size[0], spec.size[1], 0.018)
    const edges = new THREE.EdgesGeometry(box)
    return [box, edges]
  }, [spec.size])

  useEffect(() => {
    return () => {
      boxGeom.dispose()
      edgeGeom.dispose()
    }
  }, [boxGeom, edgeGeom])

  return (
    <group ref={onRegister} position={spec.pos} rotation={spec.rot} renderOrder={0}>
      <mesh geometry={boxGeom}>
        <meshStandardMaterial
          color="#0a0b0d"
          roughness={0.42}
          metalness={0.25}
          transparent
          opacity={0.84}
        />
      </mesh>
      <lineSegments geometry={edgeGeom}>
        <lineBasicMaterial color="#dce2e8" transparent opacity={0.22} />
      </lineSegments>
    </group>
  )
}

function SceneRig({
  ignitionRef,
  scrollProgressRef,
  pointerRef,
  isCompact,
  onWebGLFailure,
}: Omit<LanternScene3DProps, 'isActive'>) {
  const [diogenesTex, setDiogenesTex] = useState<THREE.Texture | null>(null)
  const [socratesTex, setSocratesTex] = useState<THREE.Texture | null>(null)
  const placeholderTex = useMemo(() => createPlaceholderTexture(), [])

  const diogenesMeshRef = useRef<THREE.Mesh | null>(null)
  const socratesMeshRef = useRef<THREE.Mesh | null>(null)
  const haloMeshRef = useRef<THREE.Mesh | null>(null)
  const beamGroupRef = useRef<THREE.Group | null>(null)
  const floorMeshRef = useRef<THREE.Mesh | null>(null)
  const floorMatRef = useRef<THREE.MeshStandardMaterial | null>(null)
  const gridMatRef = useRef<THREE.LineBasicMaterial | null>(null)

  const statueMatRef = useRef<THREE.ShaderMaterial | null>(null)
  const socratesMatRef = useRef<THREE.ShaderMaterial | null>(null)
  const haloMatRef = useRef<THREE.ShaderMaterial | null>(null)
  const beamMatRef = useRef<THREE.ShaderMaterial | null>(null)
  const fogMatRef = useRef<THREE.ShaderMaterial | null>(null)
  const lanternLightRef = useRef<THREE.PointLight | null>(null)
  const folioRefs = useRef<(THREE.Group | null)[]>([])

  const lanternWebGlUv = useMemo(() => toWebGlUv(DIOGENES_LANTERN_UV), [])

  // Reusable colors for smooth Scene 4 oxblood (#7A0E16) background flood
  const blackColor = useMemo(() => new THREE.Color('#000000'), [])
  const oxbloodColor = useMemo(() => new THREE.Color('#7A0E16'), [])
  const floorObsidianColor = useMemo(() => new THREE.Color('#070809'), [])
  const floorOxbloodColor = useMemo(() => new THREE.Color('#2B060A'), [])
  const scratchBg = useMemo(() => new THREE.Color('#000000'), [])
  const scratchFloor = useMemo(() => new THREE.Color('#070809'), [])

  // Diogenes full-figure framing
  const baseCamZ = isCompact ? 5.8 : 5.65
  const baseCamY = isCompact ? 0.08 : 0.0
  const planeHeight = isCompact ? 2.25 : 3.22
  const planeWidth = planeHeight * STATUE_ASPECT
  const planeY = isCompact ? 0.62 : 0.06
  const floorY = isCompact ? -0.5 : -1.54
  const bottomFade = isCompact ? 0.06 : 0.055

  // Socrates framing (sculpture occupies lower 65.4% of 576x1024 frame)
  const socHeight = isCompact ? 2.75 : 4.25
  const socWidth = socHeight * STATUE_ASPECT
  const socBaseY = isCompact ? 0.72 : 0.48

  const lanternLocalOffsetX = (lanternWebGlUv.x - 0.5) * planeWidth
  const lanternLocalOffsetY = (lanternWebGlUv.y - 0.5) * planeHeight

  // Load both /assets/diogenes.webp and /assets/socrates.webp cleanly
  useEffect(() => {
    let active = true
    const loader = new THREE.TextureLoader()

    const configureTex = (texture: THREE.Texture) => {
      texture.colorSpace = THREE.SRGBColorSpace
      texture.generateMipmaps = true
      texture.minFilter = THREE.LinearMipmapLinearFilter
      texture.magFilter = THREE.LinearFilter
      texture.anisotropy = isCompact ? 1 : 4
      texture.needsUpdate = true
    }

    loader.load(
      '/assets/diogenes.webp',
      (texture) => {
        if (!active) {
          texture.dispose()
          return
        }
        configureTex(texture)
        setDiogenesTex(texture)
      },
      undefined,
      () => {
        if (active) onWebGLFailure()
      },
    )

    loader.load(
      '/assets/socrates.webp',
      (texture) => {
        if (!active) {
          texture.dispose()
          return
        }
        configureTex(texture)
        setSocratesTex(texture)
      },
      undefined,
      () => {
        if (active) onWebGLFailure()
      },
    )

    return () => {
      active = false
    }
  }, [isCompact, onWebGLFailure])

  useEffect(() => {
    return () => {
      diogenesTex?.dispose()
      socratesTex?.dispose()
      placeholderTex.dispose()
    }
  }, [diogenesTex, placeholderTex, socratesTex])

  // Diogenes shader uniforms
  const statueUniforms = useMemo(
    () => ({
      uMap: { value: placeholderTex as THREE.Texture },
      uLanternUv: { value: new THREE.Vector2(lanternWebGlUv.x, lanternWebGlUv.y) },
      uPointerUv: { value: new THREE.Vector2(lanternWebGlUv.x, lanternWebGlUv.y) },
      uIgnition: { value: 0 },
      uFlicker: { value: 0 },
      uRevealRadius: { value: 0.01 },
      uBottomFade: { value: bottomFade },
      uOpacity: { value: 1 },
      uAspect: { value: STATUE_ASPECT },
    }),
    [bottomFade, lanternWebGlUv, placeholderTex],
  )

  // Socrates shader uniforms (lit from inward/left lantern direction, lower edge fades into black)
  const socratesUniforms = useMemo(
    () => ({
      uMap: { value: placeholderTex as THREE.Texture },
      uLanternUv: { value: new THREE.Vector2(0.24, 0.68) },
      uPointerUv: { value: new THREE.Vector2(0.35, 0.55) },
      uIgnition: { value: 1 },
      uFlicker: { value: 1 },
      uRevealRadius: { value: 2.0 },
      uBottomFade: { value: 0.26 },
      uOpacity: { value: 0 },
      uAspect: { value: STATUE_ASPECT },
    }),
    [placeholderTex],
  )

  useEffect(() => {
    const mat = statueMatRef.current
    if (mat) {
      mat.uniforms.uMap.value = diogenesTex ?? placeholderTex
      mat.uniforms.uBottomFade.value = bottomFade
      mat.needsUpdate = true
    }
  }, [bottomFade, diogenesTex, placeholderTex])

  useEffect(() => {
    const mat = socratesMatRef.current
    if (mat) {
      mat.uniforms.uMap.value = socratesTex ?? placeholderTex
      mat.needsUpdate = true
    }
  }, [placeholderTex, socratesTex])

  // Lantern halo & 3D volumetric beam uniforms
  const haloUniforms = useMemo(
    () => ({
      uIgnition: { value: 0 },
      uFlicker: { value: 0 },
    }),
    [],
  )

  const beamUniforms = useMemo(
    () => ({
      uIgnition: { value: 0 },
      uFlicker: { value: 0 },
    }),
    [],
  )

  // Darkroom charcoal / oxblood backdrop uniforms
  const fogUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uIgnition: { value: 0 },
      uOxbloodMix: { value: 0 },
      uLanternScreen: { value: new THREE.Vector2(0.72, 0.68) },
    }),
    [],
  )

  // Subtle architectural floor lines
  const floorGridGeometry = useMemo(() => {
    const pts: number[] = []
    const halfW = 7.5
    const halfD = 5.5
    for (let x = -halfW; x <= halfW; x += 1.5) {
      pts.push(x, 0, -halfD, x, 0, halfD)
    }
    for (let z = -halfD; z <= halfD; z += 1.5) {
      pts.push(-halfW, 0, z, halfW, 0, z)
    }
    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    return geom
  }, [])

  useEffect(() => {
    return () => {
      floorGridGeometry.dispose()
    }
  }, [floorGridGeometry])

  const smoothPointer = useRef({ x: 0, y: 0 })
  const orbitRadiusRef = useRef(baseCamZ + 0.34)

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    const t = state.clock.elapsedTime
    const ignition = diogenesTex ? ignitionRef.current : 0
    const flicker = computeLanternFlicker(t, ignition)
    const sceneState = computeSceneState(scrollProgressRef.current)

    // Smooth pointer damping
    const lerpFactor = 1 - Math.exp(-dt * 5.5)
    smoothPointer.current.x += (pointerRef.current.x - smoothPointer.current.x) * lerpFactor
    smoothPointer.current.y += (pointerRef.current.y - smoothPointer.current.y) * lerpFactor

    // Spherical 3D orbit camera anchored on (0, baseCamY, 0), strictly <= 6 degrees
    const { yaw, pitch } = pointerToCameraAngles(smoothPointer.current.x, smoothPointer.current.y)
    const idleDrift = Math.sin(t * 0.22) * 0.014 * ignition
    const azimuth = clampCameraAngle(-yaw + idleDrift)
    const elevation = clampCameraAngle(pitch)

    const targetZ = baseCamZ + (1 - ignition) * 0.34 + sceneState.cameraZOffset
    orbitRadiusRef.current += (targetZ - orbitRadiusRef.current) * lerpFactor
    const r = orbitRadiusRef.current

    const cam = state.camera
    cam.position.set(
      Math.sin(azimuth) * r,
      baseCamY + Math.sin(elevation) * r * 0.65,
      Math.cos(azimuth) * Math.cos(elevation) * r,
    )
    cam.lookAt(0, baseCamY, 0)

    // Scene 4 oxblood flood on background & obsidian floor
    scratchBg.lerpColors(blackColor, oxbloodColor, sceneState.oxbloodMix)
    state.scene.background = scratchBg

    if (floorMeshRef.current && floorMatRef.current) {
      const floorOpacity = 1 - sceneState.oxbloodMix
      floorMeshRef.current.visible = floorOpacity > 0.02
      floorMatRef.current.opacity = floorOpacity
      scratchFloor.lerpColors(floorObsidianColor, floorOxbloodColor, sceneState.oxbloodMix * 0.85)
      floorMatRef.current.color.copy(scratchFloor)
    }
    if (gridMatRef.current) {
      gridMatRef.current.opacity = 0.045 * (1 - sceneState.oxbloodMix * 0.8)
    }

    // Diogenes & Socrates framing across Scenes 1 -> 5 (separates cleanly on mobile Scene 5)
    const {
      diogenesX: dioX,
      socratesX: socX,
      finaleScale,
    } = getSceneStatuePositions(sceneState, isCompact)

    if (diogenesMeshRef.current) {
      diogenesMeshRef.current.position.set(dioX, planeY, 0)
      diogenesMeshRef.current.scale.set(finaleScale, finaleScale, 1)
      diogenesMeshRef.current.visible = sceneState.diogenesOpacity > 0.005
    }

    // Socrates mesh rising in Scene 3 and pairing in Scene 5
    const socY = socBaseY - (1 - sceneState.socratesRise) * 0.85
    if (socratesMeshRef.current) {
      socratesMeshRef.current.position.set(socX, socY, 0.02)
      socratesMeshRef.current.scale.set(finaleScale, finaleScale, 1)
      socratesMeshRef.current.visible = Boolean(socratesTex) && sceneState.socratesOpacity > 0.005
    }

    // Lantern halo & volumetric beam stay strictly pinned to Diogenes' raised lantern hand
    // and fade cleanly to 0 during Scenes 2, 3, and 4 so no light cone ever wanders across the screen.
    const dioLanternX = dioX + lanternLocalOffsetX * finaleScale
    const dioLanternY = planeY + lanternLocalOffsetY * finaleScale
    const dioBeamStrength =
      sceneState.diogenesOpacity *
      (1 - sceneState.lanternPush) *
      (1 - sceneState.oxbloodMix) *
      ignition

    if (haloMeshRef.current) {
      haloMeshRef.current.position.set(dioLanternX, dioLanternY, 0.08)
      haloMeshRef.current.scale.set(1, 1, 1)
      haloMeshRef.current.visible = dioBeamStrength > 0.01
    }
    if (beamGroupRef.current) {
      beamGroupRef.current.position.set(dioLanternX, dioLanternY, 0.04)
      beamGroupRef.current.rotation.z = dioX >= 0 ? -0.34 : 0.24
      beamGroupRef.current.visible = dioBeamStrength > 0.01
    }
    if (lanternLightRef.current) {
      const scene1Weight = 1 - Math.min(1, sceneState.progress)
      const lightX = dioLanternX * scene1Weight
      const lightY = dioLanternY * scene1Weight + 0.55 * (1 - scene1Weight)
      const lightZ = 0.65 * scene1Weight + 1.35 * (1 - scene1Weight)
      lanternLightRef.current.position.set(lightX, lightY, lightZ)
      lanternLightRef.current.intensity = flicker * 6.5 * (1 - sceneState.oxbloodMix * 0.8)
    }

    // Subtle 3D parallax drift on floating background folio slabs (hidden in oxblood flood)
    for (let i = 0; i < FLOATING_FOLIOS.length; i++) {
      const group = folioRefs.current[i]
      const spec = FLOATING_FOLIOS[i]
      if (group && spec) {
        group.position.y = spec.pos[1] + Math.sin(t * 0.45 + spec.phase) * 0.06
        group.rotation.y = spec.rot[1] + Math.sin(t * 0.25 + spec.phase) * 0.04
        group.visible = ignition > 0.04 && sceneState.oxbloodMix < 0.65
      }
    }

    // Update shader uniforms via refs
    const statueMat = statueMatRef.current
    if (statueMat) {
      statueMat.uniforms.uIgnition.value = ignition
      statueMat.uniforms.uFlicker.value = flicker
      statueMat.uniforms.uOpacity.value = sceneState.diogenesOpacity
      statueMat.uniforms.uRevealRadius.value = 0.02 + Math.pow(ignition, 0.72) * 1.65
      ;(statueMat.uniforms.uPointerUv.value as THREE.Vector2).set(
        0.5 + smoothPointer.current.x * 0.38,
        0.55 + smoothPointer.current.y * 0.36,
      )
    }

    const socratesMat = socratesMatRef.current
    if (socratesMat) {
      socratesMat.uniforms.uIgnition.value = 1
      socratesMat.uniforms.uFlicker.value = computeLanternFlicker(t + 1.1, 1)
      socratesMat.uniforms.uOpacity.value = sceneState.socratesOpacity
      ;(socratesMat.uniforms.uPointerUv.value as THREE.Vector2).set(
        0.35 + smoothPointer.current.x * 0.35,
        0.55 + smoothPointer.current.y * 0.35,
      )
    }

    const haloMat = haloMatRef.current
    if (haloMat) {
      haloMat.uniforms.uIgnition.value = dioBeamStrength
      haloMat.uniforms.uFlicker.value = flicker
    }

    const beamMat = beamMatRef.current
    if (beamMat) {
      beamMat.uniforms.uIgnition.value = dioBeamStrength
      beamMat.uniforms.uFlicker.value = flicker
    }

    const fogMat = fogMatRef.current
    if (fogMat) {
      fogMat.uniforms.uTime.value = t
      fogMat.uniforms.uIgnition.value = ignition
      fogMat.uniforms.uOxbloodMix.value = sceneState.oxbloodMix
      const calmCenter = Math.min(1, sceneState.progress)
      ;(fogMat.uniforms.uLanternScreen.value as THREE.Vector2).set(
        (isCompact ? 0.57 : 0.68) * (1 - calmCenter) + 0.5 * calmCenter,
        0.68 * (1 - calmCenter) + 0.55 * calmCenter,
      )
    }
  })

  return (
    <>
      <color attach="background" args={['#000000']} />

      {/* Real 3D studio lighting */}
      <ambientLight intensity={0.14} color="#dce2e8" />
      <pointLight
        ref={lanternLightRef}
        position={[1.04 + lanternLocalOffsetX, planeY + lanternLocalOffsetY, 0.65]}
        color="#ffffff"
        intensity={0}
        distance={10}
        decay={1.8}
      />

      {/* Darkroom charcoal / oxblood backdrop */}
      <mesh position={[0, 0, -4.4]} renderOrder={-2}>
        <planeGeometry args={[16, 11, 1, 1]} />
        <shaderMaterial
          ref={fogMatRef}
          vertexShader={MOSS_FOG_VERTEX_SHADER}
          fragmentShader={MOSS_FOG_FRAGMENT_SHADER}
          uniforms={fogUniforms}
          depthWrite={false}
        />
      </mesh>

      {/* Reflective 3D obsidian studio floor + subtle architectural grid */}
      <mesh
        ref={floorMeshRef}
        position={[0, floorY, -1.0]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={-1}
      >
        <planeGeometry args={[18, 14]} />
        <meshStandardMaterial
          ref={floorMatRef}
          color="#070809"
          roughness={0.32}
          metalness={0.58}
          transparent
          opacity={1}
        />
      </mesh>
      {!isCompact && (
        <lineSegments
          position={[0, floorY + 0.004, -1.0]}
          geometry={floorGridGeometry}
          renderOrder={-1}
        >
          <lineBasicMaterial ref={gridMatRef} color="#ffffff" transparent opacity={0.045} />
        </lineSegments>
      )}

      {/* 3D floating folio slabs in deep background parallax */}
      {!isCompact &&
        FLOATING_FOLIOS.map((spec, index) => (
          <FloatingFolio
            key={spec.id}
            spec={spec}
            onRegister={(group) => {
              folioRefs.current[index] = group
            }}
          />
        ))}

      {/* Exact undistorted Diogenes photograph plane */}
      <mesh ref={diogenesMeshRef} position={[isCompact ? 0 : 1.04, planeY, 0]} renderOrder={1}>
        <planeGeometry args={[planeWidth, planeHeight, 1, 1]} />
        <shaderMaterial
          ref={statueMatRef}
          vertexShader={STATUE_VERTEX_SHADER}
          fragmentShader={STATUE_FRAGMENT_SHADER}
          uniforms={statueUniforms}
          transparent
          depthWrite={false}
        />
      </mesh>

      {/* Exact undistorted Socrates photograph plane (rises in Scene 3, pairs in Scene 5) */}
      <mesh
        ref={socratesMeshRef}
        position={[isCompact ? 0 : 1.16, socBaseY, 0.02]}
        visible={false}
        renderOrder={1}
      >
        <planeGeometry args={[socWidth, socHeight, 1, 1]} />
        <shaderMaterial
          ref={socratesMatRef}
          vertexShader={STATUE_VERTEX_SHADER}
          fragmentShader={STATUE_FRAGMENT_SHADER}
          uniforms={socratesUniforms}
          transparent
          depthWrite={false}
        />
      </mesh>

      {/* Pure-white lantern core halo */}
      <mesh
        ref={haloMeshRef}
        position={[1.04 + lanternLocalOffsetX, planeY + lanternLocalOffsetY, 0.08]}
        renderOrder={2}
      >
        <planeGeometry args={[0.78, 0.78, 1, 1]} />
        <shaderMaterial
          ref={haloMatRef}
          vertexShader={LANTERN_HALO_VERTEX_SHADER}
          fragmentShader={LANTERN_HALO_FRAGMENT_SHADER}
          uniforms={haloUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* Real 3D volumetric white lantern light cone */}
      <group
        ref={beamGroupRef}
        position={[1.04 + lanternLocalOffsetX, planeY + lanternLocalOffsetY, 0.04]}
        rotation={[0.08, 0, -0.34]}
      >
        <mesh position={[0, -1.85, 0]} renderOrder={2}>
          <coneGeometry args={[1.55, 3.7, isCompact ? 18 : 32, 1, true]} />
          <shaderMaterial
            ref={beamMatRef}
            vertexShader={LIGHT_BEAM_VERTEX_SHADER}
            fragmentShader={LIGHT_BEAM_FRAGMENT_SHADER}
            uniforms={beamUniforms}
            transparent
            depthWrite={false}
            side={THREE.DoubleSide}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      </group>
    </>
  )
}

export default function LanternScene3D({
  ignitionRef,
  scrollProgressRef,
  pointerRef,
  isActive,
  isCompact,
  onWebGLFailure,
}: LanternScene3DProps) {
  return (
    <WebGLErrorBoundary onError={onWebGLFailure}>
      <div className="lantern-canvas-wrap" aria-hidden="true">
        <Canvas
          dpr={isCompact ? [1, 1.5] : [1, 2]}
          frameloop={isActive ? 'always' : 'never'}
          camera={{
            fov: 35,
            position: [0, isCompact ? 0.08 : 0, isCompact ? 5.8 : 5.65],
            near: 0.1,
            far: 30,
          }}
          gl={{
            antialias: !isCompact,
            alpha: false,
            powerPreference: 'high-performance',
            toneMapping: THREE.NeutralToneMapping,
            toneMappingExposure: 1.0,
          }}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener(
              'webglcontextlost',
              (event) => {
                event.preventDefault()
                onWebGLFailure()
              },
              false,
            )
          }}
        >
          <SceneRig
            ignitionRef={ignitionRef}
            scrollProgressRef={scrollProgressRef}
            pointerRef={pointerRef}
            isCompact={isCompact}
            onWebGLFailure={onWebGLFailure}
          />
        </Canvas>
      </div>
    </WebGLErrorBoundary>
  )
}
