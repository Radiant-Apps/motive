import { Resource } from "@radiantops/motive"
import { Schema } from "effect"

export const VoucherMissing = Schema.TaggedStruct("VoucherMissing", {
  key: Schema.String,
})
const base = Resource.make("Voucher", {
  key: Schema.String,
  resource: Schema.Struct({ credit: Schema.Int }),
  acquisitionError: VoucherMissing,
})

export const RetainedVoucher = base.pipe(Resource.retain)
export const Voucher = base.pipe(Resource.consumeOnSuccess)
