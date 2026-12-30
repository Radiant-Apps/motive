import type { Effect, Scope } from "effect"
import type { Explorable } from "../../contracts.js"
import { breakIdentifier } from "../../components/Html.js"
import { commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { styles } from "./styles.js"
export { button, type UI, type Draw } from "../CommandPanel.js"

export function toggle(h: UI, id: string, label: string, checked: boolean, state: string) {
  return h.button
    .key(id)
    .attrs({
      type: "button",
      role: "switch",
      "aria-checked": checked ? "true" : "false",
      "data-command": id,
    })
    .on("click", id)
    .children(h.span(label), h.strong(state))
}
export function wire(
  h: UI,
  data: unknown,
  {
    route,
    highlight,
    redacted = false,
  }: { route?: string; highlight?: string | undefined; redacted?: boolean } = {},
) {
  const json = data === undefined ? "No response body" : JSON.stringify(data, null, 2)
  const lines = json.split("\n")
  const payload = (rows: string[], label: string) =>
    h.pre
      .class("vr-wire")
      .attr("aria-label", label)
      .children(
        rows.map((line) => {
          const content = line.trimStart()
          const match = highlight && content.startsWith(highlight)
          return h.span
            .class(match ? "vr-highlight" : "")
            .style({ "--indent": String(line.length - content.length) })
            .children(content)
        }),
      )
  const full = payload(lines, "Wire response")
  if (!route) return full
  const title = breakIdentifier(h, route)
  if (lines.length <= 20) return [h.h4.children(title), full]
  return h.div
    .class("vr-payload")
    .attr("data-redacted", redacted ? "true" : "false")
    .children(
      h.details.children(
        h.summary(
          h.h4.children(
            h.span.children(title),
            h.span("Show full payload (" + lines.length + " lines)"),
            h.span("Collapse"),
          ),
        ),
        full,
      ),
      payload(lines.slice(0, 15), "Wire response preview"),
    )
}

export function panel<E, F>(
  id: string,
  title: string,
  outcome: string,
  open: Effect.Effect<(action: string) => Effect.Effect<Draw, E>, F, Scope.Scope>,
  { resettable = true } = {},
): Explorable {
  return commandPanel(id, title, outcome, open, {
    resettable,
    styles: id === "customer-view-boundary" ? styles : undefined,
    loading: "Opening ticket T-42…",
    prefix: "vr",
  })
}
