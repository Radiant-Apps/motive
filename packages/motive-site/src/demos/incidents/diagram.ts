import type { SiteView } from "../../components/Html.js"
import type { Supervision } from "./supervision.js"

export function hierarchy(h: SiteView<string>, run: Supervision, compact: boolean) {
  const width = compact ? 248 : 350
  const center = width / 2
  const parked = run.parked.length > 0
  const escalated = run.status === "Escalated"
  const returned = run.status !== "Running"
  const signal = escalated ? "Shipping.Defect" : "Shipping.Error"
  const label = (x: number, y: number, text: string, cls: string, anchor = "start") =>
    h
      .el("text")
      .attrs({ class: cls, x: String(x), y: String(y), "text-anchor": anchor })
      .children(text)
  const box = (x: number, y: number, w: number, height: number, cls: string) =>
    h.rect
      .class(cls)
      .attrs({ x: String(x), y: String(y), width: String(w), height: String(height), rx: "9" })
  const node = (top: number, title: string, status: string, state: string, seq?: number) =>
    h.g
      .class("ip-node")
      .attr("data-status", status)
      .children(
        box(5, top, width - 10, seq ? 116 : 79, "ip-frame"),
        h.circle.attrs({ cx: "25", cy: String(top + 23), r: "4" }),
        label(37, top + 28, title, "ip-name"),
        label(width - 21, top + 28, status, "ip-flag", "end"),
        label(21, top + 59, state, "ip-state"),
        seq !== undefined && label(width - 21, top + 59, "seq\u00a0#" + seq, "ip-seq", "end"),
      )
  const right = width - 28
  return h.svg
    .class(compact ? "ip-compact" : "ip-wide")
    .attrs({
      viewBox: "0 0 " + width + " 298",
      role: "img",
      "aria-label":
        "Order · " +
        run.order +
        " · " +
        (parked ? "Parked" : "Running") +
        " · Shipment · " +
        run.status +
        (returned ? " · " + signal : ""),
    })
    .children(
      node(6, "Order", parked ? "Parked" : "Running", run.order, run.seq),
      h.g
        .class("ip-outbox")
        .attr("data-failed", String(run.outbox === "Exhausted"))
        .children(
          box(17, 76, width - 34, 32, "ip-lane"),
          label(26, 97, "OrderConfirmed", "ip-event"),
          label(
            width - 26,
            97,
            run.outbox === "Exhausted" && !compact ? "Exhausted (1/1)" : run.outbox,
            "ip-flag",
            "end",
          ),
        ),
      h.g
        .class("ip-edge")
        .children(
          h.path.attr("d", "M28 122 V202 m-5 -7 5 7 5 -7"),
          label(center, 151, "spawn(Shipping)", "ip-event", "middle"),
        ),
      returned &&
        h.g
          .class("ip-edge", "ip-return")
          .attr("data-tone", parked ? "error" : escalated ? "ok" : "warn")
          .children(
            h.path.attr("d", "M" + right + " 206 V126 m-5 7 5 -7 5 7"),
            label(center, 185, signal, "ip-event", "middle"),
          ),
      node(206, "Shipment", run.status, escalated ? "Child never parks" : run.shipment),
    )
}
