import { excerpt } from "../../lessons/authoring.js"
import { sources } from "../../lessons/sources/checkout.js"

const source = sources.checkout
const assembly = excerpt(source, "export const CheckoutChart", "export const authorize")
const order = excerpt(source, "export class Order", "export class Draft")
const authorizing = excerpt(source, "export class Authorizing", "export class Authorized")
const handler = "on(AuthorizePayment.Error, Declined, ({ event }) => event.error),"
const fallback = "on(State.done(Checkout), Fulfilled, ({ event }) => event.value),"

export const cases = [
  {
    label: "Reading an inactive state",
    title: "Reading `Fulfilled` while `Authorizing` is active",
    intro: "Can a checkout spinner read both the total and the receipt ID?",
    explanation:
      "TypeScript flags the `Query.gen(...)` argument to `.select(...)` with `TS2345`. The spinner can read `Order.total` because `Order` is an ancestor of `Authorizing`. But `Fulfilled` is a sibling of `Checkout` under `Order`, so it cannot be active while `Checkout.Authorizing` is active.",
    error:
      'error TS2345: Argument of type \'Of<{ total: number; receiptId: string; }, Fact<"Compound", "Order", { readonly restart: withConstructorDefault<Boolean>; readonly total: withConstructorDefault<Finite>; }, {}, Order, "", undefined> | Fact<...>, never, unknown, never>\' is not assignable to parameter of type \'Of<{ total: number; receiptId: string; }, Fact<"Compound", "Order", { readonly restart: withConstructorDefault<Boolean>; readonly total: withConstructorDefault<Finite>; }, {}, Order, "", undefined> | Fact<...>, never, unknown, never> & StrictReadMustBeProvablyActive<...>\'.\n  Property \'[problem]\' is missing in type \'Of<{ total: number; receiptId: string; }, Fact<"Compound", "Order", { readonly restart: withConstructorDefault<Boolean>; readonly total: withConstructorDefault<Finite>; }, {}, Order, "", undefined> | Fact<...>, never, unknown, never>\' but required in type \'StrictReadMustBeProvablyActive<"Fulfilled", "perspective">\'.',
    broken:
      "const pendingSummary = CheckoutChart.at(Authorizing).select(\n  Query.gen(function* () {\n    return {\n      total: (yield* Order).total,\n      receiptId: (yield* Fulfilled).value.receiptId,\n    }\n  }),\n)",
    fixes: [
      {
        label: "Fix A",
        code: "const receiptBanner = CheckoutChart.at(Fulfilled).select(\n  Query.gen(function* () {\n    return {\n      total: (yield* Order).total,\n      receiptId: (yield* Fulfilled).value.receiptId,\n    }\n  }),\n)",
        text: "**Anchor where the receipt exists**: move `.at(Authorizing)` to `.at(Fulfilled)`. Now both `Order` (ancestor) and `Fulfilled` (anchor) are provably active, so `total` and `receiptId` come back as plain non-optional values with no `?.` checks or runtime guards.",
      },
      {
        label: "Fix B",
        code: 'import { Option } from "effect"\n\nconst orderStatus = CheckoutChart.at(Order).select(\n  Query.gen(function* () {\n    const fulfilled = yield* Query.option(Fulfilled)\n    return {\n      total: (yield* Order).total,\n      receiptId: Option.map(fulfilled, (state) => state.value.receiptId),\n    }\n  }),\n)',
        text: "**Read across the whole order with explicit absence**: anchor at `Order` and switch `yield* Fulfilled` to `yield* Query.option(Fulfilled)` so the return type honestly exposes `Option.Option<string>`.",
      },
    ],
  },
  {
    label: "Unhandled payment decline",
    title: "Dropping the modeled failure handler",
    intro: "Remove `on(AuthorizePayment.Error, Declined, ({ event }) => event.error)` from `Authorizing`:",
    explanation:
      "TypeScript flags `Order` in `Statechart.make(Order, ...)` because `AuthorizePayment.Error` has no handler.",
    error:
      "error TS2345: Argument of type 'typeof Order' is not assignable to parameter of type 'typeof Order & NoInfer<Problem<\"WorkOutcomeNeedsHandler\", \"AuthorizePayment.Error\">>'.\n  Property '[problem]' is missing in type 'typeof Order' but required in type 'Problem<\"WorkOutcomeNeedsHandler\", \"AuthorizePayment.Error\">'.",
    broken:
      authorizing.replace(
        handler,
        "// Removed: on(AuthorizePayment.Error, Declined, ({ event }) => event.error)",
      ) +
      "\n\n" +
      assembly,
    fixes: [
      {
        label: "Minimal fix",
        code: authorizing + "\n\n" + assembly,
        text: "**Minimal fix**: restore an unconditional `on(AuthorizePayment.Error, ...)` handler (or handle it totally with `match` and `.exhaustive()` / `.orElse(...)`).",
      },
    ],
  },
  {
    label: "Guarded completion",
    title: "Covering nested `State.Done` only with a guard",
    intro:
      "Remove the unguarded fallback `on(State.done(Checkout), Fulfilled, ({ event }) => event.value)` on `Order`, leaving only the `.when(({ state }) => state.restart).reenter()` rule:",
    explanation:
      "TypeScript flags `Order` in `Statechart.make(Order, ...)` because the guard can return `false`, leaving `State.done(Checkout)` unhandled.",
    error:
      "error TS2345: Argument of type 'typeof Order' is not assignable to parameter of type 'typeof Order & NoInfer<Problem<\"StateCompletionNeedsHandler\", \"Order/Checkout.Done\">>'.\n  Property '[problem]' is missing in type 'typeof Order' but required in type 'Problem<\"StateCompletionNeedsHandler\", \"Order/Checkout.Done\">'.",
    broken:
      order.replace(fallback, "// Removed unguarded fallback for restart === false") + "\n\n" + assembly,
    fixes: [
      {
        label: "Minimal fix",
        code: order + "\n\n" + assembly,
        text: "**Minimal fix**: restore the unconditional `on(State.done(Checkout), Fulfilled, ({ event }) => event.value)` fallback right after the guarded `.reenter()` rule.",
      },
    ],
  },
]
