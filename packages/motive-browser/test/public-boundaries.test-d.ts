import type { StatechartEngine } from "@radiantops/motive"
import type * as Storage from "@radiantops/motive-storage"
import type * as Browser from "@radiantops/motive-browser"
import { expectTypeOf } from "expect-type"

// @ts-expect-error Driver authors use the explicit driver entry point.
export type Driver = StatechartEngine.Driver
// @ts-expect-error Only the storage adapter sees raw heads.
export type Heads = Storage.Heads
// @ts-expect-error Stored rows are private to the matching browser runtime.
export type Row = Browser.HeadRow
// @ts-expect-error The resident protocol is version-specific.
export type Message = Browser.WireRequestOp
expectTypeOf<
  Extract<keyof Storage.Storage, "commit" | "reserve" | "head" | "duties">
>().toEqualTypeOf<never>()
expectTypeOf<Extract<keyof Storage.Storage["db"], "sql" | "transaction" | "table">>().toEqualTypeOf<never>()
