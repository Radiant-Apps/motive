import { board, generations, pulsarTiles } from "../machine/pulsar.js"

/** One generation. Twelve of them, and the outermost ring's delay, end inside five seconds. */
const tick = 400

// A tile turns over in the middle of a generation, lifted clear of its neighbours while it is on edge.
const flat = (turns: number) => `transform: rotateY(${turns * 180}deg);`
const edge = (turns: number) =>
  `transform: translateZ(calc(var(--c) * .5)) rotateY(${turns * 180 - 90}deg); animation-timing-function: ease-out;`
const turn = (from: number, turns: number) => {
  const at = (part: number) => (((from + part) / 3) * 100).toFixed(2) + "%"
  return `${at(0.08)} { ${flat(turns - 1)} animation-timing-function: ease-in; }
  ${at(0.36)} { ${edge(turns)} }
  ${at(0.68)} { ${flat(turns)} }`
}
const flip = (name: string, on: number) => `@keyframes ${name} {
  0% { ${flat(0)} }
  ${turn(on, 1)}
  ${turn(2, 2)}
  100% { ${flat(2)} }
}`

const wells = pulsarTiles()
  .filter(({ lives }) => lives < 3)
  .map(({ x, z }) => `calc(var(--c) * ${x}) calc(var(--c) * ${z}) var(--cut)`)
  .join(", ")

/**
 * The deck uses the first view's real camera from scene/stage.ts: 45°/31° over 41.5 × 17.5 cm, or
 * 26°/55° over 32 × 37 cm on a phone, with a 19° lens. The canvas fades in under a deck that already
 * stands where its own does. `--u` is one centimetre.
 */
export const loaderStyles = `
${flip("ms-loader-brief", 1)}
${flip("ms-loader-long", 0)}
@keyframes ms-loader-sweep { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
@keyframes ms-loader-beat { 50% { opacity: .3; } }
@layer site-components {
  :root[data-motive-theme="light"] .ms-loader {
    --top: #efebe2; --rim: #fffdf8; --cut: #d6cfc0; --left: #dcd6c9; --right: #b4ab9b;
    --steel: linear-gradient(115deg, #c3c8cf, #a5abb4 46%, #b7bdc5 54%, #9ba2ac);
    --steel-rim: #dfe3e8; --steel-side: #7c838e;
    --live: #2f55d4; --live-rim: #7f9af5; --live-side: #1a2c86;
  }
  :root[data-motive-theme="light"] .ms-loader-plate { box-shadow: inset 0 1px 0 #fff, 0 8px 26px rgb(30 33 39 / .16); }
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-loader {
      --top: #2b2e34; --rim: #40444d; --cut: #0f1114; --left: #202227; --right: #15171a;
      --steel: linear-gradient(115deg, #8a919d, #6d747f 46%, #7f8691 54%, #626973);
      --steel-rim: #a9b0bb; --steel-side: #3a3f47;
      --live: #3d63e6; --live-rim: #93abff; --live-side: #1a2c86;
      position: absolute; inset: 0; overflow: clip; container-type: size; pointer-events: none;
    }
    .ms-loader > * {
      --u: min(100cqw / 41.5, 100cqh / 17.5); --rise: 3.3;
      --view: rotateX(59deg) rotateZ(45deg) translate3d(calc(var(--u) * 6), calc(var(--u) * 6), calc(var(--u) * 1.4));
    }
    @media (width < 760px) {
      .ms-loader > * {
        --u: min(100cqw / 32, 100cqh / 37); --rise: -.7;
        --view: rotateX(35deg) rotateZ(26deg) translate3d(calc(var(--u) * -.3), calc(var(--u) * -.4), calc(var(--u) * 1.2));
      }
    }
    .ms-loader-scene { position: absolute; inset: 0; perspective: calc(var(--stage) * 2.988); }
    .ms-loader-deck {
      --c: calc(var(--u) * ${30 / board}); --half: calc(var(--u) * -15);
      position: absolute; inset: 50% auto auto 50%; transform-style: preserve-3d; transform: var(--view);
    }
    .ms-loader-deck > * { position: absolute; inset: var(--half) auto auto var(--half); }
    .ms-loader-bed {
      inline-size: calc(var(--u) * 30); block-size: calc(var(--u) * 30);
      background:
        linear-gradient(90deg, var(--cut) 4%, transparent 0 96%, var(--cut) 0) 0 0 / var(--c) var(--c),
        linear-gradient(var(--cut) 4%, var(--top) 0 96%, var(--cut) 0) 0 0 / var(--c) var(--c);
    }
    .ms-loader-left, .ms-loader-right { transform-origin: 0 0; }
    .ms-loader-left {
      inset-block-start: calc(var(--u) * 15); inline-size: calc(var(--u) * 30); block-size: calc(var(--u) * 3.2);
      background: var(--left); transform: rotateX(-90deg);
    }
    .ms-loader-right {
      inset-inline-start: calc(var(--u) * 15); inline-size: calc(var(--u) * 3.2); block-size: calc(var(--u) * 30);
      background: var(--right); transform: rotateY(90deg);
    }
    .ms-loader-wells {
      inline-size: calc(var(--c) * .91); block-size: calc(var(--c) * .91); margin: calc(var(--c) * .045);
      box-shadow: ${wells};
    }
    .ms-loader-deck i {
      margin: calc(var(--c) * var(--z)) 0 0 calc(var(--c) * var(--x));
      inline-size: var(--c); block-size: var(--c); transform-style: preserve-3d;
    }
    .ms-loader-deck i::before, .ms-loader-deck i::after {
      content: ""; position: absolute; inset: 4.5%; backface-visibility: hidden; transform: translateZ(1px);
      background: var(--top); border: max(1px, calc(var(--c) * .022)) solid var(--rim); outline: 1px solid transparent;
    }
    /* Most of the pattern is steel. Only a tile that lives for one generation is lit. */
    .ms-loader-deck i::after {
      background: var(--steel); border-color: var(--steel-rim); transform: rotateY(180deg) translateZ(1px);
      box-shadow: calc(var(--c) * .08) calc(var(--c) * .08) 0 var(--steel-side);
    }
    .ms-loader-deck i[data-lives="1"]::after {
      background: var(--live); border-color: var(--live-rim);
      box-shadow: calc(var(--c) * .08) calc(var(--c) * .08) 0 var(--live-side);
    }
    .ms-loader-deck i[data-rest] { transform: rotateY(180deg); }

    /* The words take a fixed width, so a late font moves nothing. */
    .ms-loader-plate {
      position: absolute; inset: calc(50% + var(--u) * var(--rise)) auto auto 50%; translate: -50% -50%;
      display: grid; grid-template-columns: 7px 1fr; align-items: center; gap: 10px;
      inline-size: 186px; padding: 12px 14px 13px; border-radius: var(--ms-inner); white-space: nowrap;
      font: 560 11px/1.2 var(--ms-mono); letter-spacing: .09em; text-transform: uppercase; color: var(--ms-ink);
      background: color-mix(in srgb, var(--ms-surface) 96%, transparent);
      border: 1px solid color-mix(in srgb, var(--ms-ink) 18%, transparent);
      box-shadow: inset 0 1px 0 rgb(255 255 255 / .07), 0 10px 32px rgb(0 0 0 / .3);
    }
    .ms-loader-track {
      grid-column: 1 / -1; position: relative; overflow: hidden; block-size: 2px; border-radius: 1px;
      background: color-mix(in srgb, var(--ms-ink) 14%, transparent);
    }
    .ms-loader-track::after {
      content: ""; position: absolute; inset: 0 auto 0 0; inline-size: 40%; border-radius: inherit;
      background: var(--ms-accent); transform: translateX(75%);
    }

    @media (prefers-reduced-motion: no-preference) {
      .ms-loader-deck i:not([data-lives="3"]) {
        --ring-delay: calc(var(--ring) * 22ms);
        animation: ms-loader-brief ${3 * tick}ms calc(var(--phase) * -${tick}ms + var(--ring-delay))
          calc((${generations} + var(--phase)) / 3) both;
      }
      .ms-loader-deck i[data-lives="2"] { animation-name: ms-loader-long; }
      .ms-loader-track::after { animation: ms-loader-sweep ${(generations * tick) / 5}ms cubic-bezier(.45, .1, .55, .9) 5; }
      .ms-loader .ms-beacon { animation: ms-loader-beat ${2 * tick}ms ease-in-out ${generations / 2}; }

      /* The canvas fades in underneath while the tiles sink, from the middle outwards. */
      .ms-stage canvas { opacity: 0; transition: opacity 180ms ease-out; }
      .ms-machine[data-renderer="webgl"] {
        & .ms-stage canvas { opacity: 1; }
        & .ms-loader { transition: display 0s 480ms allow-discrete; }
        & .ms-loader-deck i { scale: 0; transition: scale 240ms ease-in calc(var(--ring) * 22ms + 40ms); }
        & .ms-loader-deck > span { opacity: 0; transition: opacity 260ms ease 120ms; }
        & .ms-loader-plate { opacity: 0; scale: .97; transition: opacity 160ms ease, scale 160ms ease; }
      }
    }
    .ms-machine[data-renderer] .ms-loader { display: none; }
    @media (scripting: none) { .ms-loader { display: none; } }
  }
}
`
