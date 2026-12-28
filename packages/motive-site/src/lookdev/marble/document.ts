const controls = [
  ["drop5", "Drop 5"],
  ["flip", "Flip Diverter"],
  ["snap", "Snap Valid Tile"],
  ["duplicate", "Try Duplicate Tag"],
  ["recurse", "Recurse 1 → 3"],
  ["supply", "Drop 5 · Floor 3"],
  ["turn", "Turn Dial"],
  ["press", "Drop 3 · Floor 4"],
  ["power", "Power"],
  ["theme", "Theme"],
]
  .map(([name, label]) => `<button type="button" data-do="${name}">${label}</button>`)
  .join("")
const views = [1, 2, 3, 4]
  .map((floor) => `<button type="button" data-floor="${floor - 1}">Floor ${floor}</button>`)
  .join("")

/** The static shell of the look-dev route: the whole machine, one floor at a time. */
export function renderMarbleDocument({
  assetBase,
  script,
}: {
  readonly assetBase: string
  readonly script: string
}): string {
  return `<!doctype html>
<html lang="en" data-theme="obsidian">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<title>MarbleMachineChart · Motive</title>
<style>${styles}</style>
<script type="module" src="${assetBase}/${script}"></script>
</head>
<body>
<h1>MarbleMachineChart</h1>
<canvas role="img" aria-label="Marble machine driven by a Motive chart"></canvas>
<nav aria-label="Floors">${views}</nav>
<div role="group" aria-label="Machine">${controls}</div>
<output></output>
</body>
</html>
`
}

const styles = `
:root{color-scheme:dark;background:#07090d;color:#d9dde3;font:13px/1.45 system-ui,sans-serif}
:root[data-theme=ceramic]{color-scheme:light;background:#faf9f5;color:#22252b}
body{margin:0;height:100dvh;overflow:hidden}
h1{position:absolute;clip-path:inset(50%)}
canvas{position:absolute;inset:0;width:100%;height:100%}
nav,div{position:absolute;left:12px;display:flex;flex-wrap:wrap;gap:4px}
nav{top:12px}div{bottom:12px}
output{position:absolute;top:18px;right:16px;font:12px ui-monospace,monospace}
button{min-height:36px;padding:0 12px;font:inherit;color:inherit;background:color-mix(in srgb,currentColor 9%,transparent);border:1px solid color-mix(in srgb,currentColor 24%,transparent);border-radius:6px;cursor:pointer}
`
