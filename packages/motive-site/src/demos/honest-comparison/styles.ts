import { plateStyles } from "../concepts/styles.js"

/** These islands are cut from the Core Concepts kit, so they take its paint and add their own. */
export const pageStyles = `
${plateStyles.replace("understand/concepts", "understand/honest-comparison")}
@scope ([data-lesson="understand/honest-comparison"]) {
  .hc-islands { display: grid; aspect-ratio: var(--shape); }
  .hc-islands > .iso { grid-area: 1 / 1; inline-size: var(--beside); pointer-events: none; }
  .hc-islands > .hc-left { align-self: end; }
  .hc-islands > .hc-right { justify-self: end; }
  @container cc (width < 560px) {
    .hc-islands {
      aspect-ratio: auto; justify-items: center; row-gap: 14px;
      inline-size: min(100% + 20px, 460px); margin-inline: max(-10px, (100% - 460px) / 2);
    }
    .hc-plate .hc-islands > .iso { grid-area: auto; justify-self: center; margin-inline: 0; inline-size: var(--alone); }
  }

  /* A slot in the shared slab never leaves. What changes is what it says. */
  .hc-slot .iso-shadow, .hc-slot .iso-sheen, .hc-slot .iso-ghost { transition: opacity 260ms ease; }
  .hc-slot text { transition: fill 260ms ease; }
  .hc-slot .iso-ghost { opacity: 0; }
  .hc-slot[data-hold="leftover"] .iso-enamel {
    --iso-top: light-dark(#c3c8d6, #565d70); --iso-left: light-dark(#a5abbd, #3c4254);
    --iso-right: light-dark(#7d8499, #262b39); --iso-edge: light-dark(#eceef4, #8d95a9);
  }
  .iso .hc-slot[data-hold="leftover"] :is(.cc-value, .iso-on-enamel) { fill: light-dark(#343a4c, #cfd5e2); }
  .iso .hc-slot[data-hold="empty"] :is(.iso-wall, .iso-top) { fill: transparent; }
  .iso .hc-slot[data-hold="empty"] .iso-wall { stroke: transparent; }
  .iso .hc-slot[data-hold="empty"] .iso-top { stroke: var(--ms-ink-muted); stroke-dasharray: 3 5; }
  .hc-slot[data-hold="empty"] :is(.iso-shadow, .iso-sheen) { opacity: 0; }
  .hc-slot[data-hold="empty"] .iso-ghost { opacity: 1; }
  .iso .hc-slot[data-hold="empty"] :is(.cc-value, .iso-on-enamel) { fill: light-dark(#5b5446, #b3b9c3); }

  /* The work stops first. Then the state lifts out, and the next one drops into its pocket. */
  .iso .hc-state { transition: opacity 180ms ease 240ms, transform 460ms cubic-bezier(.3, 1.35, .5, 1) 220ms; }
  .iso .hc-state[data-in="false"] {
    transform: translateY(-34px); transition: opacity 220ms ease 120ms, transform 320ms cubic-bezier(.5, 0, .8, .5) 60ms;
  }
  .hc-page { transition: opacity 260ms ease; }
  /* The floor of a pocket is in shade, so a name on it needs a darker ink. */
  .iso .cc-vacant { fill: light-dark(#40392d, #ccd1d9); opacity: 1; }
  .hc-bookmark:not([data-saved]) .hc-page { opacity: 0; }
  .hc-bookmark:not([data-waiting]) .cc-halo { opacity: 0; }
  .hc-bookmark[data-waiting] .cc-recall { opacity: 1; }

  .hc-head { fill: var(--ms-accent); }
  .hc-pause { pointer-events: auto; }
  .hc-nested { transition: opacity 260ms ease; }
  .iso:has(.hc-pause:hover) .hc-nested { opacity: .4; }
  .iso:has(.hc-pause:hover) .hc-nested .cc-halo { opacity: 0; }

  @media (forced-colors: active) {
    .iso .hc-slot:not([data-hold="current"]) :is(.cc-value, .iso-on-enamel) { fill: GrayText; }
    .iso .hc-slot[data-hold="empty"] :is(.iso-top, .iso-ghost) { stroke: GrayText; }
    .hc-head, .iso .cc-vacant { fill: CanvasText; }
  }
}
`
