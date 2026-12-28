import { chamberSizes, dishCone, groove, module, nest, type Deck } from "../layout.js"
import { edge, region, wall } from "../relief.js"

const f = (n: number) => {
  const text = String(Number(n.toFixed(5)))
  return /[.e]/.test(text) ? text : text + "."
}
const v2 = (x: number, z: number) => `vec2(${f(x)}, ${f(z)})`

export const shapes = /* glsl */ `
#ifndef PI
#define PI 3.14159265359
#endif
float rr(vec2 p, vec2 h, float r) {
  vec2 q = abs(p) - h + r;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
}
float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float grain2(vec2 p) {
  vec2 i = floor(p), w = fract(p);
  w = w * w * (3. - 2. * w);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), w.x), mix(hash21(i + vec2(0, 1)), hash21(i + 1.), w.x), w.y);
}
vec2 plan(vec2 xz) { return (xz - ${f(region.min)}) / ${f(region.size)}; }
bool inside(vec2 uv) { return all(greaterThan(uv, vec2(0))) && all(lessThan(uv, vec2(1))); }
`

/** `base` in relief.ts, unrolled from the same tiles and feature list. */
export function baseHeight({ dish, features, tiles }: Deck): string {
  const holds = (tile: Deck["tiles"][number], x: number, z: number) =>
    x >= tile.x && x < tile.x + tile.w && z >= tile.z && z < tile.z + tile.d
  const bodies = tiles.map((tile) => {
    const lines = features
      .filter((item) => holds(tile, item.x, item.z))
      .map((item) => {
        const d = `rr(p - ${v2(item.x, item.z)}, ${v2(item.hx, item.hz)}, ${f(item.r)})`
        const y = item.slope ? `${f(item.y)} + ${f(item.slope)} * (p.x - (${f(item.x)}))` : f(item.y)
        return `h = ${item.kind}To(h, ${d}, ${y}, ${f(item.bevel)});`
      })
    if (holds(tile, dish.x, dish.z)) {
      const cone = dishCone(dish, tile.top)
      lines.push(
        `float d = distance(p, ${v2(dish.x, dish.z)});`,
        `if (d < ${f(dish.radius)}) h = ${f(dish.floor + dish.sphere)} - sqrt(${f(dish.sphere ** 2)} - d * d);`,
        cone
          ? `if (d >= ${f(cone.knee)} && d < ${f(cone.flare + cone.lip)}) {
      float o = 1. - (d - ${f(cone.flare)}) / ${f(cone.lip)};
      h = d < ${f(cone.flare)} ? ${f(cone.rise)} + ${f(cone.slope)} * (d - ${f(cone.knee)}) : ${f(tile.top)} - ${f((cone.slope * cone.lip) / 2)} * o * o;
    }`
          : `else if (d < ${f(dish.radius + 0.1)}) h -= rnd(d - ${f(dish.radius)}, .1);`,
        `if (d < ${f(dish.drain)}) h -= 1.7 * clamp((${f(dish.drain)} - d) / ${f(wall)}, 0., 1.);`,
      )
    }
    return `q = p - ${v2(tile.x, tile.z)};
  if (q.x >= 0. && q.y >= 0. && q.x < ${f(tile.w)} && q.y < ${f(tile.d)}) {
    vec2 far = ${v2(tile.w, tile.d)} - q, a = min(q, far);
    rim = vec3(min(a.x, a.y) - ${f(edge.gap)}, a.x < a.y ? vec2(q.x < far.x ? 1. : -1., 0.) : vec2(0., q.y < far.y ? 1. : -1.));
    h = ${f(tile.top)};
    ${lines.join("\n    ")}
  }`
  })
  return /* glsl */ `
float rnd(float t, float b) {
  float d = b - clamp(t, 0., b);
  return b - sqrt(max(b * b - d * d, 0.));
}
float raiseTo(float h, float d, float top, float b) {
  if (d > ${f(wall)}) return h;
  return max(h, d <= 0. ? top - rnd(-d, b) : mix(top - b, h, d / ${f(wall)}));
}
float sinkTo(float h, float d, float y, float b) {
  if (d >= b) return h;
  float lip = h - rnd(d, b);
  return d >= 0. ? lip : min(h, mix(lip, y, clamp(-d / ${f(wall)}, 0., 1.)));
}
/** Height, with the distance to the tile's nearest edge and the way in from it. */
float baseHeight(vec2 p, out vec3 rim) {
  float h = 0.;
  vec2 q;
  rim = vec3(-1., 0., 0.);
  ${bodies.join("\n  ")}
  return h;
}
float baseHeight(vec2 p) { vec3 rim; return baseHeight(p, rim); }
`
}
export const grooveGlsl = /* glsl */ `
float grooveRise(float d) {
  return d <= ${f(groove.knee)}
    ? ${f(groove.radius)} - sqrt(${f(groove.radius ** 2)} - d * d)
    : ${f(groove.radius - Math.sqrt(groove.radius ** 2 - groove.knee ** 2))} + (d - ${f(groove.knee)}) * ${f(groove.draft)};
}
float grooveSlope(float d) {
  return d <= ${f(groove.knee)} ? d / sqrt(${f(groove.radius ** 2)} - d * d) : ${f(groove.draft)};
}
`

/** The staircase is not part of the relief, but its mass still blocks light. */
export const stairs = /* glsl */ `
/** Centre, front edge, depth of one tread, and how many there are. Then base and rise. */
uniform vec4 uStair;
uniform vec2 uStairStep;
float stairFloor(vec2 p) {
  float j = floor((uStair.y - p.y) / uStair.z);
  if (abs(p.x - uStair.x) > 1.06 || j < 0. || j >= uStair.w) return -1.;
  return uStairStep.x + uStairStep.y * floor((j + 1.) * .5);
}
float stairs(vec2 p) {
  float y = stairFloor(p);
  if (y < 0.) return y;
  // Each stair carries the same channel as the tracks, up to its rim.
  float d = min(abs(p.x - uStair.x), ${f(groove.radius)});
  return y + min(.64, ${f(groove.radius)} - sqrt(${f(groove.radius ** 2)} - d * d));
}
`

/**
 * The studio, as radiance from a direction. The prefiltered environment is drawn
 * from it, and the steel balls trace it directly, so both show the same lights.
 */
export const studio = /* glsl */ `
float panel(vec3 d, vec3 n, vec3 u, vec2 h, float s) {
  n = normalize(n);
  u = normalize(u - n * dot(u, n));
  float c = dot(d, n);
  if (c < .02) return 0.;
  vec2 q = abs(vec2(dot(d, u), dot(d, cross(n, u))) / c) - h;
  return smoothstep(s, -s, length(max(q, 0.)) + min(max(q.x, q.y), 0.));
}
vec3 studio(vec3 d, float day) {
  float up = smoothstep(-.15, .95, d.y);
  // The overhead softbox hangs toward the viewer. Flat tops see only its falloff.
  vec3 key = vec3(-.42, 1., .10);
  float box = panel(d, key, vec3(1, 0, .25), vec2(.52, .40), .05);
  float core = .55 + .45 * smoothstep(.78, 1., dot(d, normalize(key)));
  // A crisp rim strip behind the machine and a long one along its left flank.
  float rim = panel(d, vec3(.62, .30, -1.), vec3(1, 0, .62), vec2(.95, .045), .012);
  float flank = panel(d, vec3(-1., .34, .62), vec3(.6, 0, 1), vec2(.75, .07), .02);
  // A broad card on the viewer's left lights the front faces, one side more than the other.
  float card = panel(d, vec3(-.10, .34, 1.), vec3(1, 0, .1), vec2(.62, .30), .22);
  // Black flags between the lights give polished steel its contrast.
  float flag = panel(d, vec3(.95, .38, -.12), vec3(0, 0, 1), vec2(.34, .30), .06);
  flag = max(flag, panel(d, vec3(-.62, .22, 1.), vec3(1, 0, .62), vec2(.30, .16), .05));
  // The studio wall glows at eye level, and more on the viewer's side.
  float side = .5 + .5 * dot(normalize(d.xz + 1e-4), vec2(.55, .84));
  float wall = smoothstep(-.04, .10, d.y) * (1. - smoothstep(.16, .62, d.y));
  vec3 night = mix(vec3(.020, .022, .027), vec3(.075, .082, .094), up);
  night += vec3(.86, .89, .95) * wall * mix(.26, 1., side);
  night += vec3(7.0, 6.85, 6.6) * box * core;
  night += vec3(7.6, 7.9, 8.4) * rim + vec3(4.4, 4.6, 5.) * flank + vec3(2.3, 2.34, 2.42) * card;
  vec3 light = mix(vec3(.92, .895, .855), vec3(.60, .60, .605), up) + vec3(1.05, 1.02, .97) * wall * side * side;
  light = mix(light, vec3(.10, .10, .105), .86 * flag);
  light += vec3(3.1, 3.05, 2.95) * box * core;
  light += vec3(2.6) * rim + vec3(1.4) * flank + vec3(.62) * card;
  return mix(night, light, day);
}
/** What is left when the lamps are cut: one cool strip behind the machine. */
vec3 gloom(vec3 d) {
  float rim = panel(d, vec3(.62, .30, -1.), vec3(1, 0, .62), vec2(1.05, .05), .02);
  float flank = panel(d, vec3(-1., .30, .35), vec3(.35, 0, 1), vec2(.7, .045), .03);
  float sky = smoothstep(-.1, .9, d.y);
  return mix(vec3(.007, .009, .014), vec3(.013, .017, .026), sky) + vec3(3.3, 4.1, 5.4) * rim + vec3(.9, 1.15, 1.6) * flank;
}
`

/** Which finish a point in plan carries. Masks are analytic, so they stay sharp at any zoom. */
export const finish = /* glsl */ `
struct Finish { vec3 color; float rough; float metal; float coat; float coatRough; float brush; };
uniform vec3 uBody, uEdge, uBrass, uEnamel, uSteel;
uniform vec4 uBodySurface;
/** Centre and halves of the brass plate, then centre, radius and drain of the dish. */
uniform vec4 uPlate, uDish;
uniform float uPlateRound;
Finish finishAt(vec2 p, float rimMask, float px) {
  Finish s = Finish(uBody, uBodySurface.x, uBodySurface.y, uBodySurface.z, uBodySurface.w, 0.);
  s.color = mix(s.color, uEdge, rimMask);
  s.rough = mix(s.rough, s.rough * .72, rimMask);
  float w = max(px, .004);
  float b = 1. - smoothstep(-w, w, rr(p - uPlate.xy, uPlate.zw + .03, uPlateRound));
  if (b > 0.) s = Finish(mix(s.color, uBrass, b), mix(s.rough, .30, b), mix(s.metal, 1., b), s.coat * (1. - b), s.coatRough, b);
  float d = distance(p, uDish.xy);
  if (d < uDish.z + .4) {
    float e = 1. - smoothstep(-w, w, d - uDish.z + .02);
    float hole = 1. - smoothstep(-w, w, d - uDish.w - .07);
    float ring = smoothstep(-w, w, d - uDish.z + .02) * (1. - smoothstep(-w, w, d - uDish.z - .24));
    s.color = mix(s.color, uEnamel, e);
    s.rough = mix(s.rough, .22, e);
    s.metal = mix(s.metal, 0., e);
    s.coat = mix(s.coat, 1., e);
    s.coatRough = mix(s.coatRough, .035, e);
    s.color = mix(s.color, uSteel, max(ring, hole));
    s.metal = mix(s.metal, 1., max(ring, hole));
    s.rough = mix(s.rough, .28, max(ring, hole));
    s.coat *= 1. - max(ring, hole);
  }
  return s;
}
`

/**
 * Neutral tone mapping takes up to 4% off every dark tone, which would sink charcoal
 * into the page and tint it. This adds back what it is about to remove.
 */
export const toe = /* glsl */ `
uniform float uToe;
vec3 keepToe(vec3 c) {
  float lo = max(min(c.r, min(c.g, c.b)) * toneMappingExposure, 0.);
  float up = lo < .04 ? sqrt(lo / 6.25) : lo + .04;
  return c + (up - lo) * uToe / toneMappingExposure;
}
`

/** Whatever stands a floor or more below the camera fades into the page. */
export const mist = /* glsl */ `
uniform vec3 uPage;
uniform float uMist;
vec3 hazed(vec3 c, float y) { return mix(c, uPage, uMist * smoothstep(33., 9., y)); }
`

/** The softbox is close, so its light falls off from the back left to the front right. */
export const falloff = /* glsl */ `
float lampFall(vec3 p) {
  float reach = length(p.xz - vec2(-12., -10.));
  float night = clamp(1.16 - .021 * reach, .42, 1.12);
  float day = clamp(1.10 - .0155 * reach, .55, 1.06);
  return mix(night, day, uDay);
}
`

/** Occlusion under the loose tile, from its distance to a rounded box. */
export const looseTile = /* glsl */ `
uniform vec3 uLoose;
float underTile(vec3 p) {
  float gap = uLoose.y - p.y;
  if (gap < -.02 || gap > 6.) return 1.;
  float d = rr(p.xz - uLoose.xz, vec2(${f(module.half)}), .1);
  float soft = .22 + max(gap, 0.) * .8;
  return 1. - .82 * smoothstep(soft, -soft, d - soft * .3) / (1. + max(gap, 0.) * .55);
}
`

/** How much sky is left inside the nested chambers, whose floors move. */
export const nested = /* glsl */ `
/** Centre of the well, then the heights of the rims around each chamber. */
uniform vec2 uNest;
uniform vec4 uNestRim;
float nestShade(vec3 p, vec3 n) {
  vec2 q = abs(p.xz - uNest);
  float m = max(q.x, q.y);
  if (m > ${f(chamberSizes[0] / 2 + 0.06)} || p.y > uNestRim.x - .02) return 1.;
  float open = 1.;
  vec4 h = vec4(${chamberSizes.map((size) => f(size / 2)).join(", ")});
  for (int i = 0; i < 4; i++) {
    float depth = uNestRim[i] - p.y;
    if (m > h[i] + .05 || depth < .01) continue;
    float far = h[i] * 1.2;
    float sky = far * far / (far * far + depth * depth);
    float near = smoothstep(-.02, min(depth, h[i]) * .7 + .05, h[i] - m);
    open *= mix(.36 + .64 * sky, sky, step(.5, n.y)) * mix(.55, 1., near);
  }
  return open;
}
bool nestHolds(vec3 p) {
  vec2 q = abs(p.xz - uNest);
  return max(q.x, q.y) < ${f(chamberSizes[0] / 2 + 0.06)} && p.y < ${f(nest.rim - 0.02)};
}
`

/** A ball blocks (n·v / d)(r² / d²) of a surface's hemisphere. Sum it for every ball. */
export const contact = /* glsl */ `
#define BALLS 32
uniform vec4 uBalls[BALLS];
uniform int uBallCount;
float contact(vec3 p, vec3 n) {
  float open = 1.;
  for (int i = 0; i < BALLS; i++) {
    if (i >= uBallCount) break;
    vec3 v = uBalls[i].xyz - p;
    float d2 = dot(v, v);
    if (d2 > 9.) continue;
    float r2 = uBalls[i].w * uBalls[i].w;
    float d = sqrt(d2);
    open *= 1. - clamp(max(dot(n, v) / d, 0.) * r2 / max(d2, r2), 0., 1.) * .94;
  }
  return open;
}
`
