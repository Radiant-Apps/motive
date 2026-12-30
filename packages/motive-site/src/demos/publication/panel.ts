import { Effect, Schema } from "effect"
import { Mount } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { Bench, scenarios, type Scenario } from "./runner.js"
import { styles } from "./styles.js"

class SessionCursor extends Schema.Class<SessionCursor, { readonly brand: unique symbol }>("SessionCursor")(
  {},
) {
  current = new Bench()
}

const Lifetime = Mount.make(
  "PublicationLifetime",
  { args: { cursor: SessionCursor } },
  (lab: HTMLElement, { cursor }) =>
    Effect.callback<never>(() => {
      const prose = lab.closest(".ms-prose")
      const jump = (event: MouseEvent) => {
        if (
          event.defaultPrevented ||
          event.button ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey
        )
          return
        const link = event.currentTarget as HTMLAnchorElement
        const tab = lab.querySelector<HTMLButtonElement>(link.hash)
        if (!tab) return
        event.preventDefault()
        tab.click()
        tab.focus({ preventScroll: true })
        const reduce = lab.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches
        lab.scrollIntoView({ block: "start", behavior: reduce ? "instant" : "smooth" })
      }
      const links = prose?.querySelectorAll<HTMLAnchorElement>('a[href^="#publication-"]')
      links?.forEach((link) => link.addEventListener("click", jump))
      return Effect.sync(() => {
        links?.forEach((link) => link.removeEventListener("click", jump))
        cursor.current.dispose()
      })
    }),
)

const introductions: Record<Scenario, string> = {
  success: "Prepare both outputs. Each path needs its own confirmation, even if the keys match.",
  failure: "Stage audit, then fail the next preparation or crash before the manifest commits.",
  error: "Publish a rejection receipt or throw a defect to see which one reaches the store.",
  lost: "Publish evidence and lose its reply. Can the store handle the same request twice?",
  leave: "Leave Issuing after the first confirmation. Who still owes the audit record?",
}

function rule(b: Bench): [tone: "info" | "ok" | "warn" | "error", message: string] {
  if (!b.open)
    return b.duties.length
      ? b.actions.length
        ? ["info", "Issuing has exited. The store still owes audit."]
        : ["warn", "The store published audit. Closed ignored the late reply."]
      : ["warn", "Leave retired the attempt. One keyless abandon cleared staging."]
  if (b.issuing?.result === "Defect")
    return ["error", "Motive redacted the defect before preparation. No keys committed."]
  if (!b.duties.length && b.store.staged.size)
    return ["info", "The bytes are private. If the attempt ends here, abandon clears the whole grant."]
  if (!b.duties.length) {
    if (b.issuing?.result)
      return ["error", "Preparation failed. One keyless abandon cleared the grant before Error."]
    if (b.distinct) return ["info", "Prepare both outputs. Each path will get a different key."]
    return ["info", introductions[b.scenario]]
  }
  if (b.duties.some((d) => d.status === "Reply lost"))
    return ["warn", "The store has evidence. Recovery replays settle with the same commit.id and order."]
  if (!b.actions.length)
    return b.scenario === "error"
      ? ["warn", "Both paths confirmed. IssueToken.Error received the rejection key."]
      : ["ok", "Both paths confirmed. IssueToken.Done received the evidence key."]
  if (b.run.member?.confirmed?.length) {
    const pending = b.duties.find((d) => d.status === "Pending")!
    return [
      "info",
      "One path confirmed. IssueToken still needs the reply for " + pending.row.path.join(".") + ".",
    ]
  }
  return ["info", "After commit, recovery replays settle for each unconfirmed path."]
}

type UI = SiteView<string>
function button(h: UI, id: string, label: string, pressed?: boolean) {
  return h.button
    .attrs({ type: "button", "data-command": id })
    .attr("id", Object.hasOwn(scenarios, id) ? "publication-" + id : undefined)
    .attr("aria-pressed", pressed === undefined ? undefined : pressed ? "true" : "false")
    .on("click", id)
    .children(label)
}
function keySwitch(h: UI, distinct: boolean, locked: boolean) {
  return h.button
    .attrs({
      type: "button",
      role: "switch",
      "data-command": "keys",
      "aria-label": "Distinct keys",
      "aria-checked": distinct ? "true" : "false",
    })
    .disabled(locked)
    .on("click", "keys")
    .children(h.span.attr("aria-hidden", "true").children(), distinct ? "Keys: Distinct" : "Keys: Same")
}
function stamp(seq: number, index: number, order: number) {
  return "#" + seq + "." + index + " · order " + order
}
function storeView(h: UI, b: Bench) {
  const { staged, visible } = b.store
  return h.div.class("pub-store").children(
    h.div.children(
      h.h4("Private staging"),
      staged.size
        ? Array.from(staged, ([grant, rows]) =>
            h.div.children(
              h.span("grant.id ", h.code(grant.slice(0, 8) + "…")),
              Array.from(rows.values(), (row) =>
                h.div
                  .class("pub-row")
                  .children(h.code(row.path), h.span("rawToken ", h.code(row.rawToken))),
              ),
            ),
          )
        : h.span("No staged material"),
    ),
    h.div.children(
      h.h4("Visible store"),
      visible.size
        ? Array.from(visible.values(), ({ key, path, commit, order }) =>
            h.div
              .class("pub-row")
              .children(
                h.code(path.join(".") + " → " + key),
                h.span(stamp(commit.seq, commit.actionIndex, order)),
              ),
          )
        : h.span("No publications"),
      b.scenario === "lost" &&
        h.div
          .class("pub-replay")
          .children("Deduplicated replays ", h.strong(String(b.store.replays.length))),
    ),
  )
}
function manifest(h: UI, b: Bench) {
  return h.div.class("pub-manifest").children(
    h.h4("Manifest", b.duties.length > 0 && " #" + b.duties[0]!.op.commit.seq),
    b.duties.length
      ? b.duties
          .toSorted((a, b) => a.op.order - b.op.order)
          .map(({ op, status }) =>
            h.div
              .class("pub-row")
              .children(
                h.strong.attr("data-reply", status).children(status),
                h.code(op.path.join(".") + " → " + op.key),
                h.span(stamp(op.commit.seq, op.commit.actionIndex, op.order)),
              ),
          )
      : h.span("No committed keys"),
    h.div
      .class("pub-scan")
      .attr("data-clean", String(!b.leaks))
      .children(h.code("rawToken"), " in checkpoint: " + b.leaks),
  )
}
function machine(h: UI, b: Bench) {
  const frame = b.run.snapshot
  return h.div.class("pub-machine").children(
    h.h4(frame.chartName),
    h.dl(
      [
        ["State", frame.program.nodes[frame.active.at(-1)!]!.tag],
        ["EvidenceStore", b.open ? "Open" : "Closed"],
        ["IssueToken", b.status],
        ["Issuing.result", b.issuing ? (b.issuing.result ?? "Pending") : "Absent"],
      ].map(([label, value]) => h.div.children(h.dt(label), h.dd(value))),
    ),
  )
}

const Panel = Html.component({
  name: "PublicationBench",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: SessionCursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new SessionCursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, id) => {
    if (id === "reset" || Object.hasOwn(scenarios, id)) {
      cursor.current.dispose()
      cursor.current = new Bench(id === "reset" ? cursor.current.scenario : (id as Scenario))
    } else cursor.current.dispatch(id)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor, revision }) {
    const b = cursor.current
    const actions = b.actions
    const [tone, message] = rule(b)
    const grant = b.store.grants.values().next().value
    return h.section
      .class("pub-lab")
      .attrs({
        "data-explorable": "publication",
        "aria-label": "Publish token evidence",
        "data-revision": String(revision),
      })
      .onMount(Lifetime({ cursor }))
      .children(
        h.div
          .class("pub-tabs")
          .attrs({ role: "group", "aria-label": "Publication scenario" })
          .children(
            Object.entries(scenarios).map(([id, label]) => button(h, id, label, id === b.scenario)),
          ),
        h.div
          .class("pub-actions")
          .children(
            h.div.class("pub-steps").children(actions.map(([id, label]) => button(h, id, label))),
            b.scenario === "success" && keySwitch(h, b.distinct, actions[0]?.[0] !== "prepare"),
            button(h, "reset", "Reset"),
          ),
        h.div
          .class("pub-rule")
          .attrs({ role: "status", "data-tone": tone })
          .children(
            message,
            h.span.class("pub-sr").children(" " + (b.store.log.at(-1) ?? "") + " " + b.status),
          ),
        h.div.class("pub-zones").children(storeView(h, b), manifest(h, b), machine(h, b)),
        h.div.class("pub-log").children(
          h.h4("Provider calls and decisions"),
          b.store.log.length
            ? h.ol(b.store.log.map((line) => h.li(line)))
            : h.span("Issuing has invoked IssueToken."),
          grant &&
            h.details.children(
              h.summary(b.duties.length ? "Full grant and commit IDs" : "Full grant ID"),
              h.code("grant.id = " + grant),
              b.duties.map(({ op }) =>
                h.code("#" + op.commit.seq + "." + op.commit.actionIndex + " = " + op.commit.id),
              ),
            ),
        ),
      )
  },
})
export const bench: Explorable = {
  _tag: "Explorable",
  title: "Publish token evidence",
  outcome:
    "The store stages material until the manifest commits. Each path must confirm separately, even when both keys match. Leave retires the Activity while the store finishes publication.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
