// A planta em 3D (Three.js). Este módulo só é importado quando alguém clica em "Explorar planta": o
// Three.js não entra no pacote inicial. O .glb vem de scripts/blender/build_plans.py (os nomes dos nós
// são o contrato: nivelN, casca, vidros, mobilia, amb_<ambiente>).
// - câmera em 3/4 com OrbitControls limitado (não passa do chão nem entra na maquete), inércia suave,
//   pinça para aproximar e um dedo para girar
// - sol direcional com sombra suave, posicionado por src/explore/sun.ts; a cor da luz e do fundo vai do
//   âmbar à hora azul, e as luminárias acendem quando o sol baixa
// - desenha só quando algo muda (câmera, luz, mobília): parado, não gasta bateria
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import gsap from 'gsap'
import type { Plan, Room } from './data'
import { lightAt, sunAt } from './sun'

export type LevelMode = 'all' | '0' | '1'
export type Spot = { el: HTMLElement; room: Room; level: number }
export type SceneApi = {
  setFurnished(on: boolean): void
  setLevels(mode: LevelMode): void
  setHour(h: number): boolean
  roomAt(x: number, y: number): Room | null
  resize(): void
  dispose(): void
}
const EXPLODE = 6.2

export async function createScene(canvas: HTMLCanvasElement, url: string, plan: Plan, spots: Spot[], opts: { reduced: boolean; hour: number; lift: number; force: boolean; onFirstMove: () => void }): Promise<SceneApi> {
  const small = matchMedia('(max-width: 760px)').matches
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: !opts.force })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 2 : 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1.02
  const scene = new THREE.Scene()
  const bg = new THREE.Color('#d3c9bc')
  scene.background = bg
  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 400)

  const loader = new GLTFLoader()
  loader.setMeshoptDecoder(MeshoptDecoder)
  const gltf = await loader.loadAsync(url)
  const model = gltf.scene
  scene.add(model)
  const levels = plan.levels.map((_, i) => model.getObjectByName(`nivel${i}`)!)
  const baseY = plan.levels.map((l) => l.z)
  const furniture: THREE.Object3D[] = []
  const lamps: THREE.MeshStandardMaterial[] = []
  const maxAniso = renderer.capabilities.getMaxAnisotropy()
  model.traverse((o) => {
    if (o.name.startsWith('mobilia')) furniture.push(o)
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    const mat = m.material as THREE.MeshStandardMaterial
    const glass = mat.transparent || /^(vidro|agua)/.test(mat.name)
    m.castShadow = !glass
    m.receiveShadow = !mat.transparent
    if (mat.transparent) mat.depthWrite = false
    if (mat.map) mat.map.anisotropy = Math.min(8, maxAniso)
    if (mat.aoMap) mat.aoMapIntensity = 0.95
    if (/^luz/.test(mat.name)) lamps.push(mat)
  })

  // chão: só recebe a sombra, na cor do fundo
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.ShadowMaterial({ opacity: 0.22 }))
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.225
  ground.receiveShadow = true
  scene.add(ground)

  const hemi = new THREE.HemisphereLight('#ffffff', '#d2cabb', 1)
  const sun = new THREE.DirectionalLight('#ffffff', 3)
  sun.castShadow = true
  sun.shadow.mapSize.setScalar(small ? 1536 : 2048)
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.03
  sun.shadow.radius = 5
  scene.add(hemi, sun, sun.target)

  // luz dos interiores: um ponto quente no meio de cada sala, cozinha e suíte; acende quando o sol baixa
  const glow: { light: THREE.PointLight; power: number }[] = []
  plan.levels.forEach((lv, i) =>
    lv.rooms
      .filter((r) => ['sala', 'cozinha', 'suite'].includes(r.kind))
      .forEach((r) => {
        const [x0, y0, x1, y1] = r.rect
        const reach = Math.hypot(x1 - x0, y1 - y0)
        const light = new THREE.PointLight('#ffb669', 0, reach * 1.15, 1.6)
        light.position.set((x0 + x1) / 2, 2.1, -(y0 + y1) / 2)
        light.visible = false
        levels[i].add(light)
        glow.push({ light, power: 14 + reach * 2.2 })
      }),
  )

  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.dampingFactor = 0.07
  controls.rotateSpeed = 0.6
  controls.zoomSpeed = 0.7
  controls.minPolarAngle = 0.12
  controls.maxPolarAngle = 1.28
  controls.screenSpacePanning = false
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }

  let dirty = true
  let mode: LevelMode = 'all'
  const box = new THREE.Box3()
  const center = new THREE.Vector3()
  const size = new THREE.Vector3()
  let radius = 10
  const bounds = () => {
    box.makeEmpty()
    levels.forEach((l) => l.visible && box.expandByObject(l))
    box.getCenter(center)
    box.getSize(size)
    radius = Math.hypot(size.x, size.z) / 2
  }
  const fitDistance = () => {
    const v = THREE.MathUtils.degToRad(camera.fov) / 2
    const hfov = Math.atan(Math.tan(v) * camera.aspect)
    return (radius / Math.sin(Math.min(v, hfov))) * (camera.aspect < 1 ? 1.16 : 0.92)
  }
  // 3/4 a partir do sudoeste (a fachada do poente à frente), como o poster
  const VIEW = new THREE.Vector3(-0.56, 0.98, 0.94).normalize()
  const frameCamera = (animate: boolean) => {
    bounds()
    const d = fitDistance()
    const target = new THREE.Vector3(center.x, box.min.y + size.y * 0.3, center.z)
    controls.minDistance = d * 0.32
    controls.maxDistance = d * 1.5
    const to = target.clone().addScaledVector(VIEW, d)
    if (!animate) {
      controls.target.copy(target)
      camera.position.copy(to)
    } else {
      gsap.to(controls.target, { x: target.x, y: target.y, z: target.z, duration: 0.9, ease: 'power2.inOut' })
      gsap.to(camera.position, { x: to.x, y: to.y, z: to.z, duration: 0.9, ease: 'power2.inOut', onUpdate: () => void (dirty = true) })
    }
    // o alvo não sai de cima da maquete
    const lim = box.clone()
    controls.addEventListener('change', () => controls.target.clamp(lim.min, lim.max))
    dirty = true
  }
  const fitShadow = () => {
    const c = sun.shadow.camera
    const r = radius + 4
    c.left = c.bottom = -r
    c.right = c.top = r
    c.near = 1
    c.far = r * 4 + 40
    c.updateProjectionMatrix()
    sun.target.position.copy(center)
  }

  let hour = opts.hour
  const applyLight = () => {
    const s = sunAt(hour)
    const l = lightAt(s.el)
    // abaixo do horizonte a luz direcional some; a direção fica rasante para a sombra não saltar
    const el = Math.max(s.el, 3) * (Math.PI / 180)
    const az = s.az * (Math.PI / 180)
    sun.position.copy(center).add(new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(radius * 2 + 20))
    sun.color.set(l.sun)
    sun.intensity = l.sunI
    sun.shadow.radius = 3 + 5 * (1 - Math.min(1, Math.max(0, s.el) / 30))
    hemi.color.set(l.sky)
    hemi.groundColor.set(l.ground)
    hemi.intensity = l.hemiI
    bg.set(l.bg)
    ;(ground.material as THREE.ShadowMaterial).opacity = 0.24 * Math.min(1, Math.max(0, (s.el - 2) / 9)) // rasante, a sombra no chão some
    lamps.forEach((m) => (m.emissiveIntensity = 0.3 + 3 * l.lamp))
    glow.forEach((g) => {
      g.light.visible = l.lamp > 0.01
      g.light.intensity = g.power * l.lamp
    })
    dirty = true
    return l.night
  }

  const setLevelY = (animate: boolean) => {
    levels.forEach((l, i) => {
      l.visible = mode === 'all' || mode === String(i)
      const y = mode === 'all' ? baseY[i] + (i ? EXPLODE : 0) : mode === String(i) ? 0 : baseY[i]
      if (animate && l.visible) gsap.to(l.position, { y, duration: 0.8, ease: 'power2.inOut', onUpdate: () => void (dirty = true) })
      else l.position.y = y
    })
  }

  // ---- ambiente sob o cursor: o raio cruza o plano de cada nível visível (de cima para baixo)
  const ray = new THREE.Raycaster()
  const hit = new THREE.Vector3()
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  const roomAt = (x: number, y: number): Room | null => {
    const r = canvas.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera)
    for (let i = levels.length - 1; i >= 0; i--) {
      if (!levels[i].visible) continue
      plane.constant = -levels[i].position.y
      if (!ray.ray.intersectPlane(plane, hit)) continue
      const px = hit.x - levels[i].position.x
      const py = -(hit.z - levels[i].position.z)
      const room = plan.levels[i].rooms.find((q) => px >= q.rect[0] && px <= q.rect[2] && py >= q.rect[1] && py <= q.rect[3])
      if (room) return room
    }
    return null
  }

  // ---- hotspots: botões DOM que seguem o centro de cada ambiente
  const v3 = new THREE.Vector3()
  const placeSpots = () => {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    for (const s of spots) {
      const lv = levels[s.level]
      const [x0, y0, x1, y1] = s.room.rect
      v3.set(lv.position.x + (x0 + x1) / 2, lv.position.y + 1.25, lv.position.z - (y0 + y1) / 2).project(camera)
      const on = lv.visible && v3.z < 1
      s.el.style.visibility = on ? 'visible' : 'hidden'
      if (on) s.el.style.transform = `translate3d(${((v3.x + 1) / 2) * w}px, ${((1 - v3.y) / 2) * h}px, 0)`
    }
  }

  const resize = () => {
    const w = canvas.clientWidth || innerWidth
    const h = canvas.clientHeight || innerHeight
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    // a maquete fica acima da barra de controles: o quadro é deslocado para cima
    camera.setViewOffset(w, h, 0, Math.round(h * opts.lift), w, h)
    camera.updateProjectionMatrix()
    dirty = true
  }

  setLevelY(false)
  resize()
  frameCamera(false)
  fitShadow()
  applyLight()
  let moved = false
  controls.addEventListener('start', () => {
    if (!moved) opts.onFirstMove()
    moved = true
  })
  // entrada: a câmera desce de um pouco mais alto e mais longe
  if (!opts.reduced) {
    const to = camera.position.clone()
    camera.position.sub(controls.target).multiplyScalar(1.28).add(controls.target)
    camera.position.y += radius * 0.35
    gsap.to(camera.position, { x: to.x, y: to.y, z: to.z, duration: 1.6, ease: 'power3.out', onUpdate: () => void (dirty = true) })
  }
  let raf = 0
  let frames = 0
  const loop = () => {
    raf = requestAnimationFrame(loop)
    if (controls.update() || dirty) {
      dirty = false
      renderer.render(scene, camera)
      placeSpots()
      frames++
      canvas.dataset.frames = String(frames)
    }
  }
  loop()

  return {
    setFurnished(on) {
      furniture.forEach((f) => {
        gsap.killTweensOf(f.scale)
        if (opts.reduced) {
          f.visible = on
          dirty = true
          return
        }
        if (on) f.visible = true
        // os móveis sobem do piso (e descem para sumir)
        gsap.fromTo(f.scale, { y: on ? 0.001 : 1 }, { y: on ? 1 : 0.001, duration: 0.55, ease: on ? 'power3.out' : 'power2.in', onUpdate: () => void (dirty = true), onComplete: () => void ((f.visible = on), (dirty = true)) })
      })
    },
    setLevels(m) {
      mode = m
      setLevelY(!opts.reduced)
      // enquadra de novo depois que os níveis chegam ao lugar
      gsap.delayedCall(opts.reduced ? 0 : 0.82, () => {
        frameCamera(!opts.reduced)
        fitShadow()
        applyLight()
      })
      dirty = true
    },
    setHour(h) {
      hour = h
      return applyLight()
    },
    roomAt,
    resize,
    dispose() {
      cancelAnimationFrame(raf)
      controls.dispose()
      scene.traverse((o) => {
        const m = o as THREE.Mesh
        if (!m.isMesh) return
        m.geometry.dispose()
        const mat = m.material as THREE.MeshStandardMaterial
        mat.map?.dispose()
        mat.aoMap?.dispose()
        mat.dispose()
      })
      renderer.dispose()
    },
  }
}
