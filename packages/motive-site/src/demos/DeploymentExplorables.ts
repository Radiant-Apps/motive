import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"

const keys = <T extends object>(record: T) => Object.keys(record) as Array<keyof T & string>

function choices<M extends string>(h: SiteView<M>, options: Record<M, { label: string }>, current: M) {
  return h.div
    .class("dp-choices")
    .attrs({ role: "group", "aria-label": "Scenario" })
    .children(
      keys(options).map((id) =>
        h.button
          .key(id)
          .attrs({ type: "button", "aria-pressed": current === id ? "true" : "false", "data-scenario": id })
          .on("click", id)
          .children(options[id].label),
      ),
    )
}

const scenarios = {
  valid: { label: "Valid HTTPS" },
  origin: { label: "Wrong Origin" },
  forged: { label: "Forged headers" },
  expired: { label: "Expired cookie" },
  oversized: { label: "Oversized 5 MiB" },
}
const Scenario = Schema.Literals(keys(scenarios))
const forgedHeaders = ["Authorization: [forged]", "x-motive-gateway-token: [forged]"]
const gatewayTitle = "Browser session trace"
const Tracer = Html.component({
  name: "GatewayBoundaryExplorable",
  props: Schema.Struct({}),
  model: Scenario,
  message: Scenario,
  restore: false,
}).make({
  init: () => "valid" as const,
  update: (_, next) => next,
  head: () => [HtmlHead.style(styles)],
  view(h, id) {
    const wrong = id === "origin"
    const expired = id === "expired"
    const forged = id === "forged"
    const oversized = id === "oversized"
    const origin = "https://app.example.com"
    const stopAfter = oversized ? 1 : wrong || expired ? 2 : undefined
    const denied = stopAfter !== undefined
    const status = wrong
      ? "403 Forbidden"
      : expired
        ? "401 Unauthorized"
        : oversized
          ? "RequestTooLarge (client-local)"
          : "101 Switching Protocols"
    const hops = [
      [
        "Browser",
        "Browser.connect",
        oversized
          ? [
              "5 MiB RPC send on open socket",
              "5 MiB exceeds the 4 MiB default.",
              "Nothing sent. Open view streams stay alive.",
            ]
          : [
              "Host: " + new URL(origin).host,
              "Origin: " + (wrong ? "https://other.example.com" : origin),
              "Cookie: session=" + (expired ? "[expired]" : "[HttpOnly]"),
              ...(forged
                ? [h.div.class("dp-forged").children(forgedHeaders.map((header) => h.span(header)))]
                : []),
            ],
      ],
      [
        "Session gateway",
        "Node.serveGateway",
        oversized
          ? []
          : wrong
            ? ["Host matches publicUrl.", "Origin mismatch. Refuse the upgrade before checking the cookie."]
            : [
                "Host and Origin match publicUrl.",
                ...(forged
                  ? [
                      h.div.class("dp-stripped").children(
                        "Stripped before verification",
                        forgedHeaders.map((header) => h.s(header)),
                      ),
                    ]
                  : []),
                expired
                  ? "authenticateSession rejects the expired cookie with SessionDenied."
                  : "Verify the cookie. Add trusted authorization and the gateway token.",
                ...(!expired ? ["Keep only x-motive-event-primary-key from RPC headers."] : []),
              ],
      ],
      [
        "Cloudflare gateway",
        "Edge.gateway",
        denied
          ? []
          : [
              "Verify x-motive-gateway-token.",
              "Forward the member's authorization without the gateway token.",
            ],
      ],
      [
        "Motive origin",
        "Motive.expose",
        denied ? [] : ["Authorization: Bearer [verified member]", "Allow this member to read ticket 42."],
      ],
    ] as const
    return h.div
      .class("dp-panel")
      .attrs({ "data-explorable": "gateway-boundary", role: "group", "aria-label": gatewayTitle })
      .children(
        h.div.class("dp-head").children(h.strong(gatewayTitle)),
        choices(h, scenarios, id),
        h.div
          .class("dp-output")
          .attrs({ "aria-live": "polite", "data-stage": denied ? "rejected" : "valid" })
          .children(
            h.strong(status),
            h.div.class("dp-trace").children(
              hops.map(([name, api, lines], index) =>
                h.div
                  .attrs({
                    "data-hop": String(index + 1),
                    "data-reached": String(lines.length > 0),
                    "data-stop": index === stopAfter ? "" : undefined,
                  })
                  .children(
                    h.strong(name),
                    h.code(api),
                    lines.length
                      ? lines.map((line) => (typeof line === "string" ? h.div.children(line) : line))
                      : h.div.children("Not reached"),
                  ),
              ),
            ),
          ),
      )
  },
})

export const GatewayBoundaryExplorable: Explorable = {
  _tag: "Explorable",
  title: gatewayTitle,
  outcome:
    "Trace a browser request through Node.serveGateway and Motive.expose to see which headers reach the origin and where a request can stop.",
  render: (h, key) => Tracer(h, { key, props: {} }),
}

const styles = `@layer site-components {
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .dp-panel {
      --dp-red:var(--ms-error); container: deployment / inline-size; margin-block: 24px; background: var(--ms-surface);
      border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius); overflow-wrap: anywhere;
      font: 400 14px/1.5 var(--ms-font); text-wrap: wrap;
    }
    [data-polarity="dark"] .dp-panel { --dp-red: #ffb5b2; }
    .dp-head, .dp-choices, .dp-output { padding: clamp(12px,2cqi,20px); }
    .dp-head { padding-block-end:0; }
    .dp-head strong { font-size:16px; letter-spacing:-.015em; }
    .dp-choices { display:flex; flex-wrap:wrap; gap:6px; }
    .dp-panel button {
      font:550 13px/1.35 var(--ms-font); min-block-size:36px;
      padding:6px 12px; border:1px solid var(--ms-border); border-radius:var(--ms-key);
    }
    .dp-panel button:hover { background:var(--ms-well); }
    .dp-panel button[aria-pressed="true"] { color:var(--ms-accent); border-color:currentColor; background:var(--ms-accent-subtle); }
    .dp-output {
      display:grid; grid-template-columns:minmax(0,1fr);
      gap:8px; align-content:start; background:var(--ms-canvas);
      border-block-start:1px solid var(--ms-hairline); border-radius:0 0 var(--ms-radius) var(--ms-radius);
    }
    .dp-output > strong, .dp-forged span, .dp-stripped s {
      justify-self:start; border-radius:16px; padding:4px 10px; font-size:13px; font-weight:570;
      color:var(--dp-red); background:var(--ms-error-soft);
    }
    .dp-output[data-stage="valid"] > strong { color:var(--ms-ok); background:var(--ms-ok-soft); }
    .dp-output code { font:500 13px/1.5 var(--ms-mono); }
    .dp-forged span, .dp-stripped s { display:block; width:fit-content; margin-block-start:5px; font:500 12px/1.5 var(--ms-mono); border-radius:var(--ms-key); padding:3px 6px; }
    .dp-trace { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:30px; }
    .dp-trace > div { position:relative; padding:14px; border:1px solid var(--ms-hairline); border-radius:var(--ms-inner); background:var(--ms-surface); }
    .dp-trace > div + div::before {
      content:"→" / ""; position:absolute; inset-inline-start:-31px; inset-block-start:14px;
      inline-size:30px; line-height:24px; text-align:center; font-size:20px; color:var(--ms-accent);
    }
    .dp-trace code { display:block; margin-block:3px 10px; color:var(--ms-accent); }
    .dp-trace > div > div { padding-block:5px; border-block-start:1px solid var(--ms-hairline); }
    .dp-trace [data-reached="false"] {
      background:transparent; border-style:dashed; color:var(--ms-ink-muted);
    }
    .dp-trace [data-reached="false"] code { color:inherit; }
    .dp-trace [data-reached="false"]:not([data-stop])::before { content:none; }
    .dp-trace > div[data-stop]::before {
      content:"×" / "Rejected"; color:var(--dp-red); background:var(--ms-error-soft);
      border:1px solid; border-radius:50%; inline-size:20px; line-height:18px;
      font-size:17px; font-weight:650; inset-inline-start:-26px; inset-block-start:16px;
    }
    @container deployment (width < 920px) {
      .dp-trace { grid-template-columns:minmax(0,1fr); gap:24px; }
      .dp-trace > div { padding:8px 12px; line-height:1.4; }
      .dp-trace > div + div::before { content:"↓" / ""; inset-inline-start:calc(50% - 15px); inset-block-start:-25px; }
      .dp-trace > div[data-stop]::before { inset-inline-start:calc(50% - 10px); inset-block-start:-23px; }
      .dp-trace code { display:inline; margin-inline-start:10px; font-size:12px; }
      .dp-trace > div > div { padding-block:2px; }
      .dp-trace > div > div:first-of-type { margin-block-start:6px; }
    }
    @container deployment (width < 560px) {
      .dp-choices { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
      .dp-panel button { padding-inline:4px; }
      .dp-choices button:last-child:nth-child(odd) { grid-column:1 / -1; }
    }
  }
}`
