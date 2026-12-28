import {
  Color,
  CustomBlending,
  DataTexture,
  MeshPhysicalMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderChunk,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  Vector4,
  type IUniform,
  type Texture,
} from "three"
import { groundHalf, groundY, keyDirection, march, type Bake } from "./bake.js"
import { contact, falloff, finish, looseTile, mist, nested, shapes, stairs, studio, toe } from "./glsl.js"
import { glyph } from "./ink.js"
import { dishCone, dishWidth, feedHoles, lift, nest, tape, type Deck } from "../layout.js"

export type ThemeName = "obsidian" | "ceramic"
interface Look {
  readonly body: string
  readonly edge: string
  /** Roughness, metalness, clearcoat, clearcoat roughness. */
  readonly surface: readonly [number, number, number, number]
  /** Grain frequency per centimetre, and its tilt. */
  readonly grain: readonly [number, number]
  readonly ink: string
  readonly brass: string
  readonly steel: string
  readonly enamel: string
  readonly key: number
  readonly environment: number
  readonly exposure: number
  readonly pool: string
  readonly shade: string
  readonly shadow: number
  /** How much of the tone mapper's dark subtraction to give back. */
  readonly toe: number
}
export const looks: Readonly<Record<ThemeName, Look>> = {
  obsidian: {
    body: "#2b2d33",
    edge: "#777b83",
    surface: [0.48, 0.14, 0.05, 0.42],
    grain: [46, 0.13],
    ink: "#8d97a6",
    brass: "#a8906a",
    steel: "#c0c3c8",
    enamel: "#071b72",
    key: 2.0,
    environment: 0.86,
    exposure: 1.02,
    pool: "#2e323a",
    shade: "#010203",
    shadow: 0.86,
    toe: 0.85,
  },
  ceramic: {
    body: "#e8e4da",
    edge: "#eeebe3",
    surface: [0.56, 0, 0.42, 0.17],
    grain: [30, 0.012],
    ink: "#857c6d",
    brass: "#b6a077",
    steel: "#c6c8cb",
    enamel: "#071d80",
    key: 1.95,
    environment: 0.62,
    exposure: 1,
    pool: "#000000",
    shade: "#4a4034",
    shadow: 0.58,
    toe: 0.6,
  },
}
export const vermilion = new Color("#dd3617")
export const cobalt = new Color("#0a2794")

export type Uniforms = Record<string, IUniform>
/** Pigments and grain. Every deck reads the same objects, so one change repaints them all. */
export function themeUniforms(): Uniforms {
  return {
    uBody: { value: new Color() },
    uEdge: { value: new Color() },
    uBrass: { value: new Color() },
    uEnamel: { value: new Color() },
    uSteel: { value: new Color() },
    uInkColor: { value: new Color() },
    uBodySurface: { value: new Vector4() },
    uGrain: { value: new Vector3() },
    /** Mirror rays to a pixel of a ball, one or four. */
    uRays: { value: 1 },
    uKey: { value: keyDirection.clone() },
    uDay: { value: 0 },
    uPool: { value: new Color() },
    uShade: { value: new Color() },
    uShadow: { value: 1 },
    uToe: { value: 1 },
    uPage: { value: new Color() },
  }
}
export function stairUniforms(deck: number) {
  const { x, front, tread, slots, floor, rise } = lift
  return {
    stair: deck ? new Vector4(99, 0, 1, 0) : new Vector4(x, front, tread, 2 * slots),
    stairStep: new Vector2(floor, rise),
  }
}
export function deckUniforms(
  theme: Uniforms,
  maps: Bake & { readonly ink: Texture },
  { dish, plate, tiles }: Deck,
  deck: number,
): Uniforms {
  const under = tiles.find(
    ({ x, z, w, d }) => dish.x >= x && dish.x < x + w && dish.z >= z && dish.z < z + d,
  )
  const cone = under && dishCone(dish, under.top)
  const open = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  open.needsUpdate = true
  const { stair, stairStep } = stairUniforms(deck)
  return {
    ...theme,
    uRelief: { value: maps.relief },
    uLight: { value: maps.light },
    uGround: { value: maps.ground ?? open },
    uSpan: { value: maps.span },
    uInk: { value: maps.ink },
    uStair: { value: stair },
    uStairStep: { value: stairStep },
    uPlate: {
      value: plate ? new Vector4(plate.x, plate.z, plate.hx, plate.hz) : new Vector4(99, 99, 0, 0),
    },
    uPlateRound: { value: plate?.r ?? 0 },
    uDish: { value: new Vector4(dish.x, dish.z, dishWidth(dish), dish.drain) },
    uCone: { value: cone ? new Vector4(cone.knee, cone.rise, cone.slope, cone.lip) : new Vector4() },
    uBowl: { value: new Vector2(dish.floor, dish.sphere) },
    uLoose: { value: new Vector3(99, 99, 99) },
    uNest: { value: deck === 1 ? new Vector2(nest.x, nest.z) : new Vector2(99, 99) },
    uNestRim: { value: new Vector4(nest.rim, nest.rim, nest.rim, nest.rim) },
    uBalls: { value: Array.from({ length: 32 }, () => new Vector4()) },
    uBallCount: { value: 0 },
    uKeyPower: { value: 1 },
    uEnvPower: { value: 1 },
    uEnv: { value: null },
    uPower: { value: 1 },
    uMist: { value: 0 },
    uPrint: { value: null },
    uFrame: { value: 0 },
    uFeed: { value: 0 },
    uStamped: { value: 0 },
  }
}

const vertexHead = /* glsl */ `
#include <common>
varying vec3 vW;
varying vec3 vNw;
varying vec3 vO;
#ifdef BODY_AO
attribute float ao;
varying float vAo;
#endif
#ifdef PAPER
attribute vec2 paper;
varying vec2 vPaper;
#endif
`
const vertexTail = /* glsl */ `
vec4 placed = vec4(transformed, 1.);
vec3 turned = objectNormal;
#ifdef USE_INSTANCING
placed = instanceMatrix * placed;
turned = mat3(instanceMatrix) * turned;
#endif
vW = (modelMatrix * placed).xyz;
vNw = normalize(mat3(modelMatrix) * turned);
vO = transformed;
#ifdef BODY_AO
vAo = ao;
#endif
#ifdef PAPER
vPaper = paper;
#endif
#include <fog_vertex>
`

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(Number(n.toFixed(5))))
const fragmentHead = /* glsl */ `
#include <common>
#ifdef PAPER
varying vec2 vPaper;
uniform sampler2D uPrint;
uniform float uFrame, uFeed, uStamped;
#endif
varying vec3 vW;
varying vec3 vNw;
varying vec3 vO;
#ifdef BODY_AO
varying float vAo;
#endif
uniform sampler2D uRelief, uLight, uInk;
uniform vec3 uInkColor, uGrain;
uniform vec2 uBowl;
/** A flared dish: where its cone starts, that height, its slope, and the width of its lip. Else zero. */
uniform vec4 uCone;
uniform float uDay, uPower;
${shapes}
${stairs}
${finish}
${contact}
${falloff}
${looseTile}
${nested}
${mist}
#ifdef TONE_MAPPING
${toe}
#endif
`

/** Finish and baked light of the milled body, looked up in plan. */
const bodySurface = /* glsl */ `
#include <metalnessmap_fragment>
float px = length(fwidth(vW.xz));
vec4 rel = texture2D(uRelief, plan(vW.xz));
bool side = vNw.y < .5;
vec3 wn = side ? vNw : normalize(vec3(rel.x, sqrt(max(1e-4, 1. - dot(rel.xy, rel.xy))), rel.y));
// A dish is a true sphere, and a plain one has a turned lip. Use their exact normals.
vec2 bowl = vW.xz - uDish.xy;
float reachOut = length(bowl);
bool lip = uCone.w == 0. && !side && reachOut > uDish.z - .005 && reachOut < uDish.z + .1 && vW.y > uBowl.x + .7;
if (lip) {
  float o = uDish.z + .1 - max(reachOut, uDish.z + .018);
  wn = normalize(vec3(-bowl.x / reachOut * o, sqrt(max(.01 - o * o, 1e-5)), -bowl.y / reachOut * o));
} else if (!side && uCone.w > 0. && reachOut > uCone.x && reachOut < uDish.z + uCone.w) {
  // A flared one goes on as a cone, and its lip turns level.
  float turned = max(0., (reachOut - uDish.z) / uCone.w);
  float at = uCone.y + uCone.z * (min(reachOut, uDish.z) - uCone.x + uCone.w * turned * (1. - .5 * turned));
  vec2 lean = bowl / reachOut * uCone.z * (1. - turned);
  if (abs(vW.y - at) < .012) wn = normalize(vec3(-lean.x, 1., -lean.y));
} else if (!side && reachOut < uDish.z) {
  vec3 centre = vec3(uDish.x, uBowl.x + uBowl.y, uDish.y);
  if (abs(distance(vW, centre) - uBowl.y) < .012) wn = normalize(centre - vW);
}
// A wall owns almost no texels, so it borrows the light on the floor it stands on.
float steep = lip ? 0. : 1. - smoothstep(.2, .55, wn.y);
vec2 foot = plan(vW.xz + wn.xz * .26);
bool beyond = !inside(foot);
float below = beyond ? 0. : textureLod(uRelief, foot, 0.).z;
vec2 here = texture2D(uLight, plan(vW.xz)).xy;
vec2 there = beyond ? vec2(.8, 1.) : texture2D(uLight, foot).xy;
float climb = clamp((vW.y - below) / 1.2, 0., 1.);
float kAo = mix(here.x, beyond ? mix(.62, 1., pow(climb, .5)) : mix(there.x * .42, .8, pow(climb, .6)), steep);
float kVis = mix(here.y, there.y, steep);
if (lip) kAo = .8;
if (side && reachOut < uDish.w) {
  kAo = .62 * pow(clamp((vW.y - uBowl.x + 1.45) / 1.5, 0., 1.), 1.6);
  kVis = 0.;
}
// The chambers move, so nothing baked describes them. Shade their walls from where they are.
if (nestHolds(vW)) {
  kAo = nestShade(vW, wn);
  kVis = 1.;
}
kAo *= contact(vW, wn) * underTile(vW);
Finish fin = finishAt(vW.xz, side ? 0. : rel.w * (1. - steep), px);
vec2 marks = side ? vec2(0.) : texture2D(uInk, plan(vW.xz)).rg * (1. - steep);
vec3 inked = mix(uInkColor, vec3(.012, .011, .010), fin.brush);
fin.color = mix(fin.color, inked, marks.r * .85) * (1. - .78 * marks.g);
fin.metal *= 1. - marks.r;
fin.coat *= 1. - max(marks.r, marks.g);
kAo *= 1. - .6 * marks.g;
float grainFade = 1. - smoothstep(.2, 1.1, px * uGrain.x);
float brushFade = 1. - smoothstep(.2, 1.1, px * 34.);
vec2 gp = (side ? vec2(vW.x + vW.z, vW.y) : vW.xz) * uGrain.x;
vec3 rub = vec3(grain2(gp) - .5, 0., grain2(gp + 31.7) - .5) * uGrain.y * grainFade * (1. - fin.brush) * (1. - step(.9, fin.coat));
rub.z += (grain2(vec2(vW.x * .8, vW.z * 34.)) + .5 * grain2(vec2(vW.x * 1.9, vW.z * 71.)) - .75) * .2 * brushFade * fin.brush;
diffuseColor.rgb = fin.color;
roughnessFactor = fin.rough + .07 * fin.brush * (1. - brushFade) + uGrain.y * .5 * (1. - grainFade) * (1. - fin.brush);
metalnessFactor = fin.metal;
`

/** Loose parts have no texels of their own. Height above the relief grounds them. */
const partSurface = /* glsl */ `
#include <metalnessmap_fragment>
vec3 wn = normalize(vNw);
vec2 near = vW.xz + wn.xz * .3;
vec2 at = plan(near);
float floorY = inside(at) ? max(textureLod(uRelief, at, 0.).z, stairFloor(near)) : 0.;
float climb = clamp((vW.y - floorY + .5) / 1.6, 0., 1.);
float kAo = mix(.2 + .3 * max(wn.y, 0.), 1., pow(climb, .85));
kAo = mix(kAo, 1., clamp(wn.y, 0., 1.) * .5);
kAo *= mix(1., .55, clamp(-wn.y, 0., 1.));
#ifdef BODY_AO
kAo *= vAo;
#endif
if (nestHolds(vW)) kAo = nestShade(vW, wn);
float kVis = 1.;
// Below the deck there is no relief to stand on. The carrier sees the room, and little above it.
if (vW.y < -.02) kAo = mix(.78, .42, smoothstep(.1, -.8, wn.y)) * mix(.6, 1., smoothstep(0., -.35, vW.y));
kAo *= contact(vW, wn);
float px = length(fwidth(vO));
vec3 rub = vec3(0.);
#ifdef BRUSH
vec3 bp = vO * BRUSH;
float fade = 1. - smoothstep(.2, 1.1, px * 60.);
float line = grain2(bp.xy + bp.z * 1.7) + .5 * grain2(bp.yz * 2.1 + 9.) - .75;
rub = (normalize(vNw.yzx + .01) * line) * .22 * fade;
roughnessFactor += .06 * (1. - fade);
#endif
#ifdef CROWN
// Milled risers are a hair convex, so the studio slides across them instead of filling them.
if (abs(wn.z) > .8) {
  float u = clamp((vO.x - (CROWN)) / 1.06, -1., 1.);
  wn = normalize(wn + vec3(u * .34 + .05 * sin(vO.x * 9.), .12 - .1 * fract(vO.y * .5), 0.));
  kAo *= mix(.62, 1., smoothstep(0., 1.6, climb * 1.6));
  roughnessFactor += .05;
}
// The side plates lean back toward their rims, and their brushing is coarse enough to see from afar.
if (abs(wn.x) > .8) {
  float drop = clamp((stairs(vec2(CROWN, vW.z)) + .64 - vW.y) / 2.6, 0., 1.);
  float line = grain2(vec2(vO.z * .6, vO.y * 24.)) + .5 * grain2(vec2(vO.z * 1.7, vO.y * 49.)) - .75;
  wn = normalize(wn + vec3(0., .36 * (1. - drop) * (1. - drop) + .075 * line, .1 * sin(vO.z * 5.)));
  kAo = mix(kAo, 1., .5);
}
#endif
#ifdef PAPER
{
  // Frames downstream of the head. The marks sit on whole numbers, and a cell holds one mark and
  // the index printed after it. Counting from the frame at the head keeps a long roll sharp.
  float from = vPaper.x / ${f(tape.pitch)} - uFeed;
  float past = floor(from + .19);
  float number = uFrame - past;
  float real = step(.5, number);
  vec2 q = vec2((from - past) * ${f(tape.pitch)}, (vPaper.y - .5) * ${f(tape.half * 2)});
  float w = max(px, .006);

  // One glyph to a cell of the print, narrowed once an index outgrows its frame.
  float digits = 1. + step(9.5, number) + step(99.5, number) + step(999.5, number) + step(9999.5, number);
  float advance = min(.74, 2.95 / (digits + 1.));
  vec2 size = vec2(advance, advance * ${f(glyph.height / glyph.width)});
  vec2 g = vec2(q.x - 1., q.y + size.y * .5) / size;
  float at = floor(g.x);
  float place = digits - at;
  float unit = place < .5 ? 1. : place < 1.5 ? 10. : place < 2.5 ? 100. : place < 3.5 ? 1000. : 10000.;
  float which = at < .5 ? 10. : mod(floor((number + .5) / unit), 10.);
  vec2 cells = vec2(1. / ${f(glyph.count)}, 1.);
  vec2 along = vec2(dFdx(vPaper.x), dFdy(vPaper.x)) / size.x * cells.x;
  vec2 across = vec2(dFdx(vPaper.y), dFdy(vPaper.y)) * ${f(tape.half * 2)} / size.y;
  float ink = textureGrad(uPrint, vec2((which + fract(g.x)) * cells.x, g.y), vec2(along.x, across.x), vec2(along.y, across.y)).r;
  ink *= step(0., g.x) * step(g.x, digits + 1.) * step(0., g.y) * step(g.y, 1.);
  // Registration ticks above and below the mark, then the feed holes, which run the whole roll.
  ink = max(ink, smoothstep(w, -w, abs(q.x) - .012) * smoothstep(w, -w, abs(abs(q.y) - .87) - .08));
  vec2 hole = vec2((fract(from * ${f(feedHoles)}) - .5) * ${f(tape.pitch / feedHoles)}, abs(q.y) - ${f(tape.half * 0.85)});
  ink = max(ink * real, smoothstep(w, -w, length(hole) - .08));

  if (number < uStamped + .5) {
    float r = length(q);
    float worn = .86 + .14 * smoothstep(.2, .5, grain2(q * 14. + mod(number, 64.) * 7.));
    float ring = (smoothstep(w, -w, abs(r - .62) - .055) + smoothstep(w, -w, r - .17)) * real;
    // A mark is wet under the head, and dries on its way to the next stop.
    float wet = 1. - clamp(past + uFeed, 0., 1.);
    diffuseColor.rgb = mix(diffuseColor.rgb, uEnamel * mix(1.6, 1.25, wet), min(ring, 1.) * mix(worn, .97, wet));
    roughnessFactor = mix(roughnessFactor, .3, min(ring, 1.) * wet);
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.018, .019, .022), ink * .92);
  // Paper holds the eye when everything else has gone dark, and stays whiter than porcelain.
  totalEmissiveRadiance += diffuseColor.rgb * mix(.52, .13 * uDay, uPower);
  kAo = mix(kAo, 1., .55);
}
#endif
#ifdef BODY_AO
diffuseColor.rgb = uBody;
roughnessFactor = uBodySurface.x;
metalnessFactor = uBodySurface.y;
vec2 gp = (abs(wn.y) > .6 ? vO.xz : abs(wn.x) > .6 ? vO.zy : vO.xy) * uGrain.x;
rub = vec3(grain2(gp) - .5, 0., grain2(gp + 31.7) - .5) * uGrain.y * (1. - smoothstep(.2, 1.1, px * uGrain.x));
#endif
`

const normalPatch = /* glsl */ `
#include <normal_fragment_begin>
normal = normalize((viewMatrix * vec4(wn, 0.)).xyz);
nonPerturbedNormal = normal;
normal = normalize((viewMatrix * vec4(normalize(wn + rub), 0.)).xyz);
`
const toePatch = /* glsl */ `
#ifdef TONE_MAPPING
gl_FragColor.rgb = keepToe(gl_FragColor.rgb);
#endif
#include <tonemapping_fragment>
`
const occlusionPatch = /* glsl */ `
#include <aomap_fragment>
{
  float nv = saturate(dot(normal, geometryViewDir));
  float lamp = mix(1., lampFall(vW), .55);
  reflectedLight.indirectDiffuse *= lamp * computeMultiBounceOcclusion(kAo, material.diffuseContribution);
  reflectedLight.indirectSpecular *= lamp * computeMultiBounceOcclusion(
    computeSpecularOcclusion(nv, kAo, material.roughness), material.specularColorBlended);
  #ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect *= computeSpecularOcclusion(
    saturate(dot(geometryClearcoatNormal, geometryViewDir)), kAo, material.clearcoatRoughness);
  #endif
}
`
const directLine =
  /(directLight\.color \*= \( directLight\.visible && receiveShadow \) \? )(getShadow\( directionalShadowMap[^;]*?\)) : 1\.0;/
const lights = ShaderChunk.lights_fragment_begin.replace(
  directLine,
  "$1 lampFall(vW) * min(kVis, $2) : kVis;",
)
if (lights === ShaderChunk.lights_fragment_begin) throw new Error("The directional light chunk has changed")

// Five taps leave visible grain at studio softness. Fourteen do not. A phone's narrower penumbra
// spans so few of its small pixels that five are enough.
const fiveTaps = /shadow = \(\s*(?:texture\( shadowMap[^\n]*\n\s*){5}\) \* 0\.2;/
const taps = /* glsl */ `
shadow = 0.;
for (int i = 0; i < SHADOW_TAPS; i++)
  shadow += texture(shadowMap, vec3(shadowCoord.xy + vogelDiskSample(i, SHADOW_TAPS, phi) * radius, shadowCoord.z));
shadow /= float(SHADOW_TAPS);`
const softShadows = ShaderChunk.shadowmap_pars_fragment.replace(fiveTaps, taps)
if (softShadows === ShaderChunk.shadowmap_pars_fragment)
  throw new Error("The shadow filter chunk has changed")

function swap(source: string, name: string, next: string) {
  const include = `#include <${name}>`
  if (!source.includes(include)) throw new Error("Missing shader chunk " + name)
  return source.replace(include, next)
}

export interface Dress {
  readonly kind: "relief" | "body" | "part"
  /** Object-space frequency of the brushed grain. */
  readonly brush?: readonly [number, number, number]
  /** The x about which upright faces are crowned. */
  readonly crown?: number
  readonly paper?: boolean
}
export function dress(
  material: MeshPhysicalMaterial,
  shared: Uniforms,
  { kind, brush, crown, paper }: Dress,
) {
  if (kind === "body") material.defines = { ...material.defines, BODY_AO: "" }
  if (crown !== undefined) material.defines = { ...material.defines, CROWN: crown.toFixed(2) }
  if (paper) material.defines = { ...material.defines, PAPER: "" }
  if (brush)
    material.defines = {
      ...material.defines,
      BRUSH: `vec3(${brush.map((n) => n.toFixed(1)).join(", ")})`,
    }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared)
    shader.vertexShader = swap(swap(shader.vertexShader, "common", vertexHead), "fog_vertex", vertexTail)
    let source = swap(shader.fragmentShader, "common", fragmentHead)
    source = swap(source, "shadowmap_pars_fragment", softShadows)
    source = swap(source, "metalnessmap_fragment", kind === "relief" ? bodySurface : partSurface)
    source = swap(source, "normal_fragment_begin", normalPatch)
    source = swap(source, "lights_fragment_begin", lights)
    source = swap(source, "aomap_fragment", occlusionPatch)
    source = swap(source, "tonemapping_fragment", toePatch)
    source = swap(
      source,
      "colorspace_fragment",
      "#include <colorspace_fragment>\ngl_FragColor.rgb = hazed(gl_FragColor.rgb, vW.y);",
    )
    if (kind !== "part")
      source = swap(
        source,
        "lights_physical_fragment",
        /* glsl */ `
#include <lights_physical_fragment>
material.clearcoat = ${kind === "relief" ? "fin.coat" : "uBodySurface.z"};
material.clearcoatRoughness = min(max(${kind === "relief" ? "fin.coatRough" : "uBodySurface.w"}, .045) + geometryRoughness, 1.);
`,
      )
    shader.fragmentShader = source
  }
  material.customProgramCacheKey = () =>
    kind + (brush ?? []).join() + (crown ?? "") + (paper ? "paper" : "")
  return material
}

/**
 * Polished steel. Each fragment traces its mirror ray against the other balls, the
 * baked relief and the span, and only then reads the studio.
 */
export function ballMaterial(shared: Uniforms): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: shared,
    vertexShader: /* glsl */ `
      varying vec3 vW;
      varying vec3 vC;
      varying mat3 vTurn;
      void main() {
        vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.);
        vW = w.xyz;
        vC = (modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xyz;
        vTurn = mat3(instanceMatrix);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      varying vec3 vW;
      varying vec3 vC;
      varying mat3 vTurn;
      uniform sampler2D uLight, uGround;
      uniform int uRays;
      uniform samplerCube uEnv;
      uniform vec3 uKey, uPool;
      uniform float uDay, uKeyPower, uEnvPower, uPower;
      ${shapes}
      ${stairs}
      ${march}
      ${finish}
      ${contact}
      ${studio}
      ${falloff}
      ${mist}
      ${toe}
      const float RADIUS = .6;
      const float FAR = 9.;
      // Steel needs something dark to mirror. In a white room that is a black flag.
      vec3 room(vec3 d) {
        float band = smoothstep(.0, .10, d.y) * (1. - smoothstep(.34, .60, d.y));
        vec3 lamps = studio(d, uDay) * mix(1., .09, uDay * band) * mix(1., .72, uDay);
        return mix(gloom(d), lamps * uEnvPower, uPower);
      }
      vec3 irradiance(vec3 n) { return textureLod(uEnv, n, 5.).rgb * uEnvPower; }

      float strike(vec3 o, vec3 d, out vec3 centre) {
        float best = 1e4;
        for (int i = 0; i < BALLS; i++) {
          if (i >= uBallCount) break;
          vec3 v = o - uBalls[i].xyz;
          float b = dot(v, d);
          float c = dot(v, v) - uBalls[i].w * uBalls[i].w;
          float h = b * b - c;
          if (h < 0. || c < .02) continue;
          float t = -b - sqrt(h);
          if (t > .01 && t < best) { best = t; centre = uBalls[i].xyz; }
        }
        return best;
      }
      vec3 lit(vec3 p, vec3 d) {
        vec2 uv = plan(p.xz);
        vec4 r = textureLod(uRelief, uv, 0.);
        vec3 n = normalize(vec3(r.x, sqrt(max(1e-4, 1. - dot(r.xy, r.xy))), r.y));
        if (p.y < r.z - .25) n = normalize(vec3(-d.x, .15, -d.z));
        Finish f = finishAt(p.xz, 0., .02);
        vec2 l = texture2D(uLight, uv).xy;
        // The stairs stand over the baked relief, so they carry their own light.
        float stair = stairs(p.xz);
        if (stair > r.z) {
          float across = clamp(p.x - uStair.x, -.8, .8);
          bool top = p.y > stair - .3;
          n = normalize(top ? vec3(-across * .9, .62, 0.) : vec3(0., .1, 1.));
          l = top ? vec2(.72, .75) : vec2(.5, .2);
        }
        float ao = l.x * contact(p, n);
        vec3 diffuse = f.color * (1. - f.metal) * (irradiance(n) * ao + uKeyPower / PI * l.y * lampFall(p) * max(dot(n, uKey), 0.));
        vec3 mirror = reflect(d, n);
        vec3 gloss = mix(vec3(.04) * max(f.coat, .4), f.color, f.metal);
        vec3 seen = diffuse + gloss * textureLod(uEnv, mirror, mix(1.2, 3.2, f.rough)).rgb * uEnvPower * ao;
        // Porcelain fills a mirror with white, which reads as glass. Hold it down to steel.
        return seen * mix(1., .46 + .22 * f.metal, uDay);
      }
      // Far away, single steps of the ray show as ragged edges. There the deck is one even tone.
      vec3 afar(vec3 d) {
        vec3 deck = uBody * (irradiance(vec3(0, 1, 0)) + uKeyPower / PI * .6) * mix(1., .46, uDay);
        vec3 page = mix(vec3(.004, .005, .008), vec3(.93, .91, .87) * .34, uDay) * mix(.12, 1., uPower);
        return mix(mix(page, deck, smoothstep(-.6, -.2, d.y)), room(d), smoothstep(-.07, .06, d.y));
      }
      vec3 trace(vec3 o, vec3 d) {
        vec3 centre;
        float ball = strike(o, d, centre);
        float t = .015, before = 0.;
        bool hit = false;
        for (int i = 0; i < 28; i++) {
          if (t > ball || t > FAR) break;
          vec3 p = o + d * t;
          if (blocked(p)) { hit = true; break; }
          if (p.y > 9.5) break;
          before = t;
          t += .035 + t * .13;
        }
        if (hit) {
          float a = before, b = t;
          for (int i = 0; i < 5; i++) {
            float m = (a + b) * .5;
            if (blocked(o + d * m)) b = m; else a = m;
          }
          vec3 p = o + d * a;
          if (p.y < ${(groundY + 0.05).toFixed(2)}) {
            float g = texture2D(uGround, p.xz / ${(groundHalf * 2).toFixed(1)} + .5).x;
            return mix(vec3(.006, .008, .012), vec3(.93, .91, .87) * .34, uDay) * g * mix(.12, 1., uPower);
          }
          return mix(lit(p, d), afar(d), smoothstep(.35 * FAR, .95 * FAR, a));
        }
        if (ball < 1e3) {
          vec3 p = o + d * ball, n = normalize(p - centre);
          vec3 r = reflect(d, n);
          vec3 away = room(r);
          vec3 floorTone = uBody * (irradiance(vec3(0, 1, 0)) + uKeyPower / PI * .6);
          return vec3(.74, .75, .77) * mix(floorTone * .55, away, smoothstep(-.12, .1, r.y));
        }
        return afar(d);
      }
      void main() {
        vec3 n = normalize(vW - vC);
        vec3 v = normalize(cameraPosition - vW);
        // Two laser-etched meridians. Without them a rolling mirror looks still.
        vec3 q = n * vTurn;
        float w = max(fwidth(q.y), .004);
        float etch = (1. - smoothstep(.012, .012 + w, abs(q.y))) * smoothstep(-.2, .3, q.x);
        etch = max(etch, (1. - smoothstep(.085, .085 + w * 1.5, length(q.yz))) * step(0., q.x));
        vec3 worn = vec3(grain2(q.xy * 9.), grain2(q.yz * 9.), grain2(q.zx * 9.)) - .5;
        n = normalize(n + worn * .006);
        float nv = max(dot(n, v), 0.);
        vec3 seen = vec3(0.);
        vec3 nx = dFdx(n), ny = dFdy(n);
        for (int i = 0; i < 4; i++) {
          if (i >= uRays) break;
          vec2 shift = uRays == 1 ? vec2(0.) : vec2(i == 0 || i == 3 ? .125 : -.125, i < 2 ? .375 : -.375);
          if (i % 2 == 1) shift = shift.yx;
          vec3 m = normalize(n + nx * shift.x + ny * shift.y);
          seen += trace(vC + m * RADIUS, reflect(-v, m));
        }
        seen /= float(uRays);
        vec3 f0 = mix(vec3(.80, .805, .81), vec3(.70, .705, .72), uDay);
        vec3 color = seen * (f0 + (1. - f0) * pow(1. - nv, 5.));
        color = mix(color, irradiance(n) * .30, etch * .62);
        gl_FragColor = vec4(keepToe(color), 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = hazed(gl_FragColor.rgb, vW.y);
      }`,
  })
}

/**
 * The page itself is the table. This plane only darkens it, or lifts it slightly
 * under the lamp, and fades out long before the canvas ends.
 */
export function groundMaterial(shared: Uniforms, taps: number): ShaderMaterial {
  const material = new ShaderMaterial({
    defines: { SHADOW_TAPS: taps },
    uniforms: UniformsUtils.merge([UniformsLib.lights]),
    lights: true,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    vertexShader: /* glsl */ `
      #include <common>
      #include <shadowmap_pars_vertex>
      varying vec3 vW;
      void main() {
        #include <beginnormal_vertex>
        #include <defaultnormal_vertex>
        #include <begin_vertex>
        #include <project_vertex>
        #include <worldpos_vertex>
        #include <shadowmap_vertex>
        vW = (modelMatrix * vec4(transformed, 1.)).xyz;
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <lights_pars_begin>
      ${softShadows}
      #include <shadowmask_pars_fragment>
      varying vec3 vW;
      uniform sampler2D uGround;
      uniform vec3 uPool, uShade;
      uniform float uShadow, uPower;
      ${shapes}
      ${looseTile}
      void main() {
        vec2 g = texture2D(uGround, vW.xz / ${(groundHalf * 2).toFixed(1)} + .5).xy;
        float key = min(g.y, getShadowMask());
        float open = .52 * g.x * underTile(vW) + .48 * key;
        float r = length((vW.xz - vec2(1.5, 1.5)) * vec2(1., 1.)) / ${(groundHalf - 2).toFixed(1)};
        float fade = pow(1. - smoothstep(.35, 1., r), 1.6);
        float dark = pow(1. - open, 1.12) * uShadow * fade;
        float lamp = pow(1. - smoothstep(0., .98, r), 1.7) * open;
        vec3 color = uShade * dark + uPool * lamp * uPower + (hash21(gl_FragCoord.xy) - .5) / 255. * fade;
        gl_FragColor = vec4(max(color, 0.), dark);
      }`,
  })
  Object.assign(material.uniforms, shared)
  return material
}

/** Draw a studio on the inside of a sphere, for prefiltering. */
export function studioMaterial(room: "night" | "day" | "dark"): ShaderMaterial {
  return new ShaderMaterial({
    side: 1,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vD;
      void main() {
        vD = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vD;
      ${studio}
      void main() {
        vec3 d = normalize(vD);
        vec3 c = ${room === "dark" ? "gloom(d)" : `studio(d, ${room === "day" ? "1." : "0."})`};
        // Below the horizon the machine sees its own page. It is bright on the lamp's side and
        // falls away on the other, so upright steel turns from light to dark.
        vec2 u = normalize(d.xz + 1e-5);
        float lit = smoothstep(-.25, .9, dot(u, vec2(-.707, .707)));
        float lost = smoothstep(.1, .9, dot(u, vec2(.707, -.707)));
        float strip = smoothstep(.90, .985, dot(u, vec2(-.42, .907)));
        vec3 page = ${
          {
            day: "vec3(.93, .91, .87) * (.70 + .34 * lit - .46 * lost) + .5 * strip",
            night: "vec3(.012, .014, .018) + vec3(.30, .32, .37) * strip + vec3(.05, .054, .062) * lit",
            dark: "vec3(.004, .005, .008)",
          }[room]
        };
        gl_FragColor = vec4(mix(page, c, smoothstep(-.05, .05, d.y)), 1.);
      }`,
  })
}
