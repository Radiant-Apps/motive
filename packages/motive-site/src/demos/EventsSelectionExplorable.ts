import { Effect, Schema } from "effect"
import { Command, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { breakLongIdentifier } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { commands, gauntlet, phases, type Response } from "./eventsSelection/gauntlet.js"
import { styles } from "./eventsSelection/styles.js"

const title = "Event Gauntlet & Selection Lab"
const messages = Schema.Literals([...commands, ...phases, "local", "fallback", "Reset"] as const)
const defaults = { local: true, fallback: true }

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("EventsCursor")({}) {
  run = gauntlet()
  guards = defaults
  last?: ReturnType<typeof this.run.send>
  act(command: typeof messages.Type) {
    switch (command) {
      case "local":
      case "fallback":
        this.guards = { ...this.guards, [command]: !this.guards[command] }
        break
      case "Reset":
      case "Listening":
      case "Routed":
      case "Closed":
        this.run.close()
        this.run = gauntlet()
        if (command === "Reset") this.guards = defaults
        delete this.last
        // A phase shortcut starts a fresh run and reaches it by a real command.
        if (command === "Routed") {
          this.guards = { local: false, fallback: true }
          this.last = this.run.send("Probe", this.guards)
        }
        if (command === "Closed") this.last = this.run.send("Close", this.guards)
        break
      default:
        this.last = this.run.send(command, this.guards)
    }
  }
}

class Lifetime extends Command.Service<Lifetime>()("@radiantops/motive-site/EventsSelection", {
  args: { cursor: Cursor },
  success: Schema.Never,
}) {}

const Panel = Component.provide(
  Html.component({
    name: "EventsSelection",
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: messages,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ($, command) => {
      const { cursor, revision } = $.model
      cursor.act(command)
      const next = { cursor, revision: revision + 1 }
      return revision === 0 ? $.set(next).run(Lifetime.make({ cursor })) : next
    },
    head: () => [HtmlHead.style(styles)],
    view(h, { cursor }) {
      const { run, guards, last } = cursor
      const frame = run.snapshot()
      const phase = frame.configuration.at(-1)
      const button = (id: typeof messages.Type, label: string, pressed?: boolean, hint?: string) =>
        h.button
          .attrs({
            type: "button",
            "data-command": id,
            "aria-label": hint ? label + " " + hint : undefined,
            "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
          })
          .on("click", id)
          .children(label, hint && h.span.class("es-hint").children(" " + hint))
      const reply = (name: string, method: string, row?: Response) =>
        h.li.children(
          h.div.class("es-line").children(
            h.strong(name),
            row &&
              h.span
                .class("es-badge")
                .attr("data-tone", row.channel.endsWith(".fail") ? "error" : "ok")
                .children(row.channel),
          ),
          h.div
            .class("cc-mono")
            .children(
              row ? h.span.attr("data-tone", row.tone).children(breakLongIdentifier(h, row.label)) : method,
              row?.detail && breakLongIdentifier(h, " · " + row.detail),
            ),
        )
      const verdict = !last
        ? "Send a command to compare the three results"
        : last.to !== last.from
          ? "Committed once · #" + last.from + " → #" + last.to
          : (last.client.label === "Refused" ? "No winner · Refused" : "No commit") +
            " · #" +
            last.to +
            " unchanged"
      return h.div
        .class("cc-instrument")
        .attrs({ role: "group", "aria-label": title, "data-explorable": "events-selection" })
        .children(
          h.div.class("cc-bar").children(
            h.div.class("es-path").children(
              h.strong("Receiver →"),
              h.div
                .class("cc-options")
                .attrs({ role: "group", "aria-label": "Start a fresh run in this state" })
                .children(phases.map((id) => button(id, id, phase === id))),
            ),
            h.div
              .class("cc-status")
              .children(
                h.span.class("cc-mono").children("Snapshot #" + frame.seq),
                h.strong.attr("data-tone", frame._tag === "Running" ? "active" : "ok").children(frame._tag),
                button("Reset", "Reset"),
              ),
          ),
          h.div.class("es-controls").children(
            h.div
              .class("es-guards")
              .attrs({ role: "group", "aria-label": "Next Probe fields" })
              .children(
                button("local", "local: " + guards.local, guards.local),
                button("fallback", "fallback: " + guards.fallback, guards.fallback),
              ),
            h.div
              .class("cc-actions")
              .attrs({ role: "group", "aria-label": "Commands" })
              .children(
                button("Probe", "Send Probe"),
                button("Return", "Send Return"),
                button("Close", "Send Close"),
              ),
            h.div
              .class("cc-actions", "es-probes")
              .attrs({ role: "group", "aria-label": "Admission probes" })
              .children(
                button("Bad", "Bad payload", undefined, '(note: "")'),
                button("InternalAudit", "Private tag", undefined, "(InternalAudit)"),
                button("Bogus", "Unknown tag", undefined, "(Bogus)"),
              ),
          ),
          h.div
            .class("es-output")
            .attrs({ role: "status", "aria-atomic": "true" })
            .children(
              h.div
                .class("es-verdict")
                .attr("data-tone", last?.simulator.tone ?? "active")
                .children(h.strong(last ? last.address : "Ready"), h.span(verdict)),
              h.div
                .class("cc-pair")
                .children(
                  h.div
                    .class("cc-body")
                    .children(
                      h.h3(
                        last
                          ? (last.stage === "admission" ? "Admission stop · " : "Candidate walk · ") +
                              last.address
                          : "Candidate walk for Probe",
                      ),
                      h.ul
                        .class("es-walk")
                        .children(
                          (last?.rows ?? run.preview(guards)).map(({ label, detail, tone }, i) =>
                            h.li
                              .attr("data-tone", tone)
                              .children(
                                h.span.class("es-number").children(String(i + 1)),
                                h.div.children(
                                  h.div.class("cc-mono").children(breakLongIdentifier(h, label)),
                                  h.span.children(breakLongIdentifier(h, detail)),
                                ),
                              ),
                          ),
                        ),
                    ),
                  h.div
                    .class("cc-body")
                    .children(
                      h.h3(last?.raw ? "Caller results · raw engine.send" : "Caller results"),
                      last?.raw &&
                        h.p.class("es-caption").children("TypeScript rejects this tag on typed handles."),
                      h.ul
                        .class("es-results")
                        .children(
                          reply("Simulator", "simulator.send(event)", last?.simulator),
                          reply(
                            last?.raw ? "Client instance" : "StatechartClient",
                            "client.send.Probe(fields)",
                            last?.client,
                          ),
                          reply(
                            last?.raw ? "View instance" : "View",
                            "view.send.Probe(fields)",
                            last?.view,
                          ),
                        ),
                    ),
                ),
            ),
        )
    },
  }),
  Lifetime.toLayer(({ cursor }) =>
    Effect.never.pipe(Effect.ensuring(Effect.sync(() => cursor.run.close()))),
  ),
)

export const eventsSelectionExplorable: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => Panel(h, { key, props: {} }),
}
