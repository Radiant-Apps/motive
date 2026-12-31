import { readFileSync } from "node:fs"
import { join } from "node:path"

// Crash Course quotes the chart that its plate runs, one part at a time. Put each quoted declaration
// back in that file, with the services and the scope the page only describes, so it is checked in place.
const source = readFileSync(join(import.meta.dirname, "../src/demos/crash-course/order.ts"), "utf8")
export const declarations = (code: string) =>
  code
    .split(/^(?=(?:export )?(?:const|class) )/mu)
    .map((text) => [/^(?:export )?(?:const|class) (\w+)/u.exec(text)?.[1] ?? "imports", text] as const)

export function quotedOrder(...excerpts: readonly string[]) {
  const file = new Map(declarations(source))
  const programs: string[] = []
  for (const excerpt of excerpts) {
    const [declared = "", rule] = excerpt.split(/^\/\/ Inside Charging\.rules.*\n/mu)
    const [kept = "", program] = declared.split(/^(?=const terminal = )/mu)
    for (const [name, text] of declarations(kept)) if (text) file.set(name, text.trimEnd() + "\n")
    if (rule)
      file.set(
        "Charging",
        file.get("Charging")!.replace(/on\(SwitchCard,[\s\S]*\.reenter\(\)/u, () => rule.trimEnd()),
      )
    if (program)
      programs.push(`export const settled = Effect.gen(function* () {
const order = (yield* OrderChart.client)(Statechart.id("ord-42"))
${program}
})
`)
  }
  const [imports, ...rest] = file.values()
  return `import { Simulator, StatechartEngine } from "@radiantops/motive"
import { Cause, Context, Effect, Layer, Schedule } from "effect"
${imports}
export class PaymentGateway extends Context.Service<PaymentGateway, {
  readonly charge: (request: {
    readonly orderId: string
    readonly amountCents: number
    readonly paymentMethodId: string
    readonly idempotencyKey: string
  }) => Effect.Effect<{ readonly receiptId: string }, PaymentDeclined>
}>()("PaymentGateway") {}
${[...rest, ...programs].join("")}`
}
