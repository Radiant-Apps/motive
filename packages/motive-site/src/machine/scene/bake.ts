import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  Camera,
  CustomBlending,
  DoubleSide,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoBlending,
  OneFactor,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from "three"
import { groove, type Cut } from "../layout.js"
import { reach, region, type Channel, type Relief } from "../relief.js"
import { baseHeight, grooveGlsl, shapes, stairs } from "./glsl.js"

/** Direction to the key light, shared by the bake and the live shadow map. */
export const keyDirection = new Vector3(-0.62, 1, -0.2).normalize()
/** Half the ground square that the page shadow covers. The table is a little below the last deck. */
export const groundHalf = 40
export const groundY = -1.4

export interface Bake {
  /** All eight passes have been submitted. Only then can a frame sample the light maps. */
  readonly ready: Promise<void>
  /** Normal x and z, height, and the mask of machined edges. */
  readonly relief: Texture
  /** Sky visibility and soft key visibility on the relief. */
  readonly light: Texture
  /** The same two terms on the table, for the deck that stands on it. */
  readonly ground: Texture | undefined
  /** Underside and top of the span, and its coverage. */
  readonly span: Texture
  readonly dispose: () => void
}

function target(size: number, depthBuffer = false) {
  return new WebGLRenderTarget(size, size, {
    type: HalfFloatType,
    format: RGBAFormat,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer,
    generateMipmaps: false,
  })
}

const screen = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * .5 + .5;
  gl_Position = vec4(position.xy, 0., 1.);
}`

/** Lay each run flat as a ribbon that carries its own lateral offset. */
function ribbons(runs: ReadonlyArray<readonly Channel[]>, half: number, columns: number): BufferGeometry {
  const position: number[] = []
  const lateral: number[] = []
  const tangent: number[] = []
  const index: number[] = []
  for (const run of runs) {
    const first = position.length / 3
    for (const p of run)
      for (let c = 0; c < columns; c++) {
        const u = half * ((2 * c) / (columns - 1) - 1)
        position.push(p.x - p.tz * u, p.y, p.z + p.tx * u)
        lateral.push(u)
        tangent.push(p.tx, p.tz, p.slope)
      }
    for (let i = 0; i < run.length - 1; i++)
      for (let c = 0; c < columns - 1; c++) {
        const a = first + i * columns + c
        index.push(a, a + 1, a + columns, a + 1, a + columns + 1, a + columns)
      }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3))
  geometry.setAttribute("lateral", new BufferAttribute(new Float32Array(lateral), 1))
  geometry.setAttribute("tangent3", new BufferAttribute(new Float32Array(tangent), 3))
  geometry.setIndex(index)
  return geometry
}

const ribbonVertex = /* glsl */ `
attribute float lateral;
attribute vec3 tangent3;
varying float vU;
varying float vFloor;
varying vec3 vT;
void main() {
  vU = lateral;
  vFloor = position.y;
  vT = tangent3;
  gl_Position = vec4((position.xz - (${region.min.toFixed(1)})) / ${region.size.toFixed(1)} * 2. - 1., 0., 1.);
}`

/** March a ray through the relief, the staircase and the span. */
export const march = /* glsl */ `
uniform sampler2D uRelief;
uniform sampler2D uSpan;
bool blocked(vec3 p) {
  if (p.y < ${groundY.toFixed(1)}) return true;
  vec2 uv = plan(p.xz);
  if (!inside(uv)) return false;
  if (p.y < 0.) return max(abs(p.x), abs(p.z)) < 15.;
  float h = textureLod(uRelief, uv, 0.).z;
  if (p.y < max(h, stairs(p.xz))) return true;
  vec4 s = textureLod(uSpan, uv, 0.);
  return s.w > .5 && p.y > s.x && p.y < s.y;
}
`

const gather = /* glsl */ `
varying vec2 vUv;
uniform vec3 uKey;
uniform float uPass;
uniform float uGround;
${shapes}
${stairs}
${march}
vec2 hammersley(float i, float n) {
  float x = 0., b = .5, k = i;
  for (int j = 0; j < 8; j++) { x += mod(k, 2.) * b; k = floor(k * .5); b *= .5; }
  return vec2((i + .5) / n, x);
}
void frame(vec3 n, out vec3 t, out vec3 b) {
  float s = n.z >= 0. ? 1. : -1.;
  float a = -1. / (s + n.z);
  float c = n.x * n.y * a;
  t = vec3(1. + s * n.x * n.x * a, s * c, -s * n.x);
  b = vec3(c, s + n.y * n.y * a, -n.y);
}
void main() {
  vec3 p, n;
  if (uGround > .5) {
    p = vec3((vUv * 2. - 1.) * ${groundHalf.toFixed(1)}, ${groundY.toFixed(1)}).xzy;
    n = vec3(0, 1, 0);
  } else {
    vec4 r = texture2D(uRelief, vUv);
    n = normalize(vec3(r.x, sqrt(max(1e-4, 1. - dot(r.xy, r.xy))), r.y));
    p = vec3(vUv * ${region.size.toFixed(1)} + (${region.min.toFixed(1)}), r.z).xzy;
  }
  vec3 from = p + n * .035;
  vec3 t, b;
  frame(n, t, b);
  float sky = 0., key = 0.;
  const float total = 64.;
  for (float i = 0.; i < 8.; i++) {
    vec2 h = hammersley(uPass * 8. + i, total);
    float a = 2. * PI * h.y, r = sqrt(h.x);
    vec3 d = t * (r * cos(a)) + b * (r * sin(a)) + n * sqrt(1. - h.x);
    float open = 1., s = .05;
    for (int k = 0; k < 13; k++) {
      if (blocked(from + d * s)) { open = smoothstep(2., 9., s); break; }
      s *= 1.46;
    }
    sky += open;
  }
  vec3 kt, kb;
  frame(uKey, kt, kb);
  for (float i = 0.; i < 6.; i++) {
    vec2 h = hammersley(uPass * 6. + i, 48.);
    float a = 2. * PI * h.y + .7, r = sqrt(h.x) * .15;
    vec3 d = normalize(uKey + kt * (r * cos(a)) + kb * (r * sin(a)));
    float open = 1., s = .04 + .1 * fract(h.x * 17. + h.y);
    for (int k = 0; k < 40; k++) {
      vec3 q = from + d * s;
      if (q.y > 9.2) break;
      if (blocked(q)) { open = 0.; break; }
      s += .05 + s * .055;
    }
    key += open;
  }
  gl_FragColor = vec4(sky / total, key / 48., 0., 1.);
}`

export interface BakeOptions {
  readonly size: number
  /** Light is baked at half the relief's resolution times this. */
  readonly scale: number
  readonly ground: boolean
  readonly bridge?: Cut | undefined
  readonly stair: Vector4
  readonly stairStep: Vector2
  /** Resolves when the next pass may have the GPU. */
  readonly turn: () => Promise<void>
  readonly stopped: () => boolean
  readonly passesPerTurn: number
}
/**
 * Mill one deck's relief and light it once. The channels are drawn as ribbons with a depth
 * test, so where two cuts meet the deeper one wins, as it would on the machine.
 */
export function bake(
  renderer: WebGLRenderer,
  { deck, channels }: Relief,
  { size, scale, bridge, stair, stairStep, turn, ...options }: BakeOptions,
): Bake {
  const camera = new Camera()
  const scene = new Scene()
  const quad = new BufferGeometry()
  quad.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
  const mesh = new Mesh<BufferGeometry, ShaderMaterial>(quad)
  mesh.frustumCulled = false
  scene.add(mesh)
  function draw(to: WebGLRenderTarget, geometry: BufferGeometry, material: ShaderMaterial, clear = true) {
    mesh.geometry = geometry
    mesh.material = material
    renderer.setRenderTarget(to)
    if (clear) renderer.clear()
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
  }
  const { autoClear } = renderer
  const { x, y, z } = keyDirection
  renderer.autoClear = false
  renderer.setClearColor(0, 0)

  const cut = target(size, true)
  const relief = target(size)
  // Bevels are finer than a pixel in the wide view, so their normals need filtering.
  relief.texture.generateMipmaps = true
  relief.texture.minFilter = LinearMipmapLinearFilter
  relief.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  const spanMap = target(bridge ? size / 2 : 1)
  const light = target((size / 2) * scale)
  const ground = target(options.ground ? 512 : 1)

  const millGeometry = ribbons(channels, reach, 9)
  const mill = new ShaderMaterial({
    side: DoubleSide,
    blending: NoBlending,
    vertexShader: ribbonVertex,
    fragmentShader: /* glsl */ `
      varying float vU;
      varying float vFloor;
      varying vec3 vT;
      ${grooveGlsl}
      void main() {
        float d = abs(vU);
        float h = vFloor + grooveRise(d);
        vec2 t = normalize(vT.xy);
        vec2 g = t * vT.z + vec2(-t.y, t.x) * sign(vU) * grooveSlope(d);
        gl_FragColor = vec4(g, h, 1.);
        gl_FragDepth = clamp(h / 16., 0., 1.);
      }`,
  })
  draw(cut, millGeometry, mill)

  const bridgeRun = (bridge?.track.stations ?? [])
    .slice(...(bridge ? [bridge.from, bridge.to].map((at) => Math.round(at / bridge.track.step)) : []))
    .map(({ x, y, z, tx, ty, tz }): Channel => {
      const flat = Math.hypot(tx, tz)
      return { x, y, z, tx: tx / flat, tz: tz / flat, slope: ty / flat }
    })
  const bridgeGeometry = ribbons([bridgeRun], 1.04, 2)
  const bridgeMaterial = new ShaderMaterial({
    side: DoubleSide,
    blending: NoBlending,
    depthTest: false,
    vertexShader: ribbonVertex,
    fragmentShader: /* glsl */ `
      varying float vFloor;
      void main() { gl_FragColor = vec4(vFloor - .34, vFloor + .62, 0., 1.); }`,
  })
  draw(spanMap, bridgeGeometry, bridgeMaterial)

  const compose = new ShaderMaterial({
    depthTest: false,
    blending: NoBlending,
    uniforms: { uCut: { value: cut.texture } },
    vertexShader: screen,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D uCut;
      ${shapes}
      ${baseHeight(deck)}
      void main() {
        vec2 p = vUv * ${region.size.toFixed(1)} + (${region.min.toFixed(1)});
        vec3 rimward;
        float a = baseHeight(p, rimward);
        float inside = rimward.x;
        if (inside < 0.) { gl_FragColor = vec4(0.); return; }
        const float e = .008;
        vec2 ga = vec2(baseHeight(p + vec2(e, 0)) - baseHeight(p - vec2(e, 0)),
                       baseHeight(p + vec2(0, e)) - baseHeight(p - vec2(0, e))) / (2. * e);
        vec4 c = texture2D(uCut, vUv);
        float h = a, rim = 0.;
        vec2 g = ga;
        if (c.w > .5) {
          const float k = ${groove.fillet.toFixed(3)};
          float m = max(k - abs(a - c.z), 0.) / k;
          float wa = a < c.z ? 1. - m * .5 : m * .5;
          h = min(a, c.z) - m * m * k * .25;
          g = ga * wa + c.xy * (1. - wa);
          rim = smoothstep(.0, .5, m);
        }
        float t = clamp(inside, 0., .11);
        float o = .11 - t;
        h -= .11 - sqrt(max(.0121 - o * o, 0.));
        if (inside < .11) {
          g += rimward.yz * o / sqrt(max(.0121 - o * o, 1e-4));
          rim = max(rim, smoothstep(.0, .05, o));
        }
        // Tight bevels on raised parts tilt without leaving the plateau.
        float tilt = length(ga);
        rim = max(rim, smoothstep(.12, .5, tilt) * (1. - smoothstep(4., 9., tilt)) * step(a - h, .05));
        gl_FragColor = vec4(normalize(vec3(-g.x, 1., -g.y)).xz, h, rim);
      }`,
  })
  draw(relief, quad, compose)

  const lit = new ShaderMaterial({
    depthTest: false,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    uniforms: {
      uRelief: { value: relief.texture },
      uSpan: { value: spanMap.texture },
      uKey: { value: new Vector3(x, y, z) },
      uPass: { value: 0 },
      uGround: { value: 0 },
      uStair: { value: stair },
      uStairStep: { value: stairStep },
    },
    vertexShader: screen,
    fragmentShader: gather,
  })
  async function gatherLight() {
    try {
      // Submit the same eight passes in order. Only the first deck has the GPU to itself.
      for (let pass = 0; pass < 8; pass++) {
        if (options.stopped()) return
        renderer.autoClear = false
        lit.uniforms.uPass!.value = pass
        lit.uniforms.uGround!.value = 0
        draw(light, quad, lit, pass === 0)
        if (options.ground) {
          lit.uniforms.uGround!.value = 1
          draw(ground, quad, lit, pass === 0)
        }
        renderer.autoClear = autoClear
        if (pass < 7 && (pass + 1) % options.passesPerTurn === 0) await turn()
      }
    } finally {
      renderer.autoClear = autoClear
      for (const item of [mill, bridgeMaterial, compose, lit, millGeometry, bridgeGeometry, quad, cut])
        item.dispose()
    }
  }
  return {
    ready: gatherLight(),
    relief: relief.texture,
    light: light.texture,
    ground: options.ground ? ground.texture : undefined,
    span: spanMap.texture,
    dispose() {
      for (const item of [relief, light, ground, spanMap]) item.dispose()
    },
  }
}
