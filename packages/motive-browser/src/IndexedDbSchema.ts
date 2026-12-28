import { Schema } from "effect"
import { Engine, Identity } from "@radiantops/motive/driver"

function index(fields: readonly string[], unique = false) {
  return { keyPath: ["namespace", ...fields], unique }
}

export interface Table<Row> {
  readonly keyPath: string[]
  readonly indexes: Readonly<Record<string, ReturnType<typeof index>>>
  readonly fields: readonly string[]
  readonly decode: (value: unknown) => Row
  readonly valid: (value: unknown) => boolean
}

function table<Row>(
  keys: readonly string[],
  schema: Schema.ConstraintDecoder<Row> & { readonly fields: object },
  indexes: Table<Row>["indexes"] = {},
  invariant?: (row: Row) => boolean,
): Table<Row> {
  const decode = Schema.decodeUnknownSync(schema)
  return {
    keyPath: ["namespace", ...keys],
    indexes,
    fields: Object.keys(schema.fields),
    decode,
    valid: (value) => {
      try {
        const row = decode(value)
        return invariant === undefined || invariant(row)
      } catch {
        return false
      }
    },
  }
}

const text = Schema.String
const nullableText = Schema.NullOr(text)
const position = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const positive = Schema.Int.check(Schema.isGreaterThan(0))
const timestamp = Schema.Finite.check(Schema.isBetween({ minimum: -8.64e15, maximum: 8.64e15 }))
const target = { chartName: text, instanceId: text }
const parent = { parentChartName: text, parentInstanceId: text }
const provider = { ...target, providerId: text }
const obligation = { ...provider, obligationId: text, payloadJson: text }
const incident = { ...target, incidentId: text }
const member = { ...target, mountId: text, memberKey: text }
const field = { digest: text, valueJson: text }
const intact = (row: { readonly digest: string; readonly valueJson: string }) =>
  Identity.digest(row.valueJson) === row.digest
const owner = ["chartName", "instanceId"]
const memberKey = [...owner, "mountId", "memberKey"]
const byInstance = index(owner)
const obligationKey = ["providerId", "obligationId"]

// **A new field on one of these rows needs a new `SCHEMA_VERSION`**, also when it is
// optional. A release drops the fields that it does not know when it writes a row
// again. Without a new version, going back to that release would lose them silently.
//
// Work that is due at once has deadline 0, so that `by_deadline` finds it. An
// index leaves out null, which keeps unlaned work out of `by_lane` and
// obligations that nothing has to wake for out of theirs.
export const tables = {
  heads: table(
    owner,
    Schema.Struct({
      ...target,
      seq: position,
      epoch: positive,
      startId: text,
      status: text,
      // The parts of a head that seldom change have rows of their own, so that a step does not write them again.
      // The description of the chart is in `manifests`, and the large fields that `fieldsJson` names in `head_fields`.
      manifestDigest: nullableText,
      bodyJson: text,
      fieldsJson: nullableText,
      updatedAt: timestamp,
      birthDigest: nullableText,
      incidentId: nullableText,
      resolving: nullableText,
      through: position,
    }),
    { by_status: index(["chartName", "status", "updatedAt", "instanceId"]) },
  ),
  head_fields: table([...owner, "digest"], Schema.Struct({ ...target, ...field }), {}, intact),
  // Every machine of a chart shares one row.
  manifests: table(
    ["digest"],
    Schema.Struct({ digest: text, manifestJson: text }),
    {},
    (row) => Identity.digest(row.manifestJson) === row.digest,
  ),
  // A member of a family. It has its large fields to itself, so that removing it needs no search through the others.
  members: table(memberKey, Schema.Struct({ ...member, bodyJson: text, fieldsJson: nullableText })),
  member_fields: table([...memberKey, "digest"], Schema.Struct({ ...member, ...field }), {}, intact),
  steps: table(
    [...owner, "seq"],
    Schema.Struct({
      ...target,
      seq: positive,
      occurredAt: timestamp,
      eventJson: text,
      provenanceJson: text,
      traceJson: text,
      rules: Schema.optionalKey(text),
      undoJson: text,
    }),
  ),
  receipts: table(
    [...owner, "address", "key"],
    Schema.Struct({
      ...target,
      address: Engine.CommandReceipt.fields.address,
      key: text,
      contentDigest: Schema.NullOr(Engine.CommandReceipt.fields.contentDigest),
      positionSeq: Schema.NullOr(positive),
      expiresAt: Schema.NullOr(timestamp),
    }),
    {},
    (row) => (row.contentDigest === null) === (row.positionSeq === null),
  ),
  migration_fences: table(
    owner,
    Schema.Struct({
      ...target,
      rootChartName: text,
      rootInstanceId: text,
      sourceSeq: positive,
      epoch: Schema.NonEmptyString,
      migrationId: Schema.NonEmptyString,
      status: Schema.Literals(["open", "closed"]),
      createdAt: timestamp,
      updatedAt: timestamp,
    }),
    {
      by_epoch: index(["epoch", "status", ...owner]),
      by_status: index(["status", "updatedAt", ...owner]),
    },
  ),
  migration_receipts: table(
    [...owner, "migrationId", "sourceSeq"],
    Schema.Struct({
      ...target,
      epoch: Schema.NonEmptyString,
      migrationId: Schema.NonEmptyString,
      sourceSeq: positive,
      seq: positive,
      committedAt: timestamp,
    }),
    {},
    (row) => row.seq === row.sourceSeq + 1,
  ),
  duties: table(
    ["id"],
    Schema.Struct({
      ...target,
      id: text,
      seq: position,
      actionIndex: position,
      kind: text,
      // "Held" is an accepted event that waits for its machine, as in the SQL store.
      source: Schema.Literals(["Boot", "Step", "Held"]),
      destination: text,
      lane: nullableText,
      payloadJson: text,
      status: Schema.Literals(["pending", "delivering", "failed", "deferred", "exhausted"]),
      failures: Schema.optionalKey(position),
      confirmedPublication: Schema.optionalKey(Schema.Boolean),
      redriven: Schema.optionalKey(Schema.Boolean),
      lastError: Schema.optionalKey(text),
      attempts: position,
      claimEpoch: Schema.NullOr(positive),
      nextDeliverAt: timestamp,
    }),
    {
      by_position: index([...owner, "seq", "actionIndex"], true),
      by_lane: index([...owner, "lane", "seq", "actionIndex"]),
      by_deadline: index(["chartName", "status", "nextDeliverAt"]),
    },
    (row) =>
      row.status === "delivering" ? row.claimEpoch !== null && row.attempts > 0 : row.claimEpoch === null,
  ),
  births: table(
    owner,
    Schema.Struct({
      ...target,
      ...parent,
      siteId: text,
      memberKey: nullableText,
      generation: text,
      attempt: positive,
      parentSeq: positive,
      inputJson: text,
      ancestryJson: text,
      delegationsJson: text,
      createdAt: timestamp,
    }),
    { by_parent: index(["parentChartName", "parentInstanceId"]) },
  ),
  ownership: table(owner, Schema.Struct({ ...target, ...parent, open: Schema.Boolean })),
  // Which machine owns a pool. This row never changes.
  provider_ledgers: table(["providerId"], Schema.Struct(provider), { by_instance: byInstance }),
  // The parts of each ledger. The current ones have no end. The others are history, up to the last of the owner's
  // steps that saw them, so that they go together with the steps.
  provider_entries: table(
    [...owner, "until", "providerId", "kind", "id"],
    Schema.Struct({
      ...provider,
      kind: Schema.Literals(["Ledger", "Entry", "Retention"]),
      id: text,
      since: positive,
      until: positive,
      valueJson: text,
    }),
    {},
    (row) => row.since <= row.until,
  ),
  provider_obligations: table(
    obligationKey,
    Schema.Struct({
      ...obligation,
      kind: Schema.Literals(["Retention", "Abandon", "Release", "Settlement"]),
      nextDeliverAt: Schema.NullOr(timestamp),
    }),
    { by_deadline: index(["nextDeliverAt", ...obligationKey]) },
  ),
  publication_obligations: table(obligationKey, Schema.Struct({ ...obligation, path: text, keyId: text }), {
    by_instance: byInstance,
  }),
  park_incidents: table(
    [...owner, "incidentId"],
    Schema.Struct({
      ...incident,
      seq: position,
      occurredAt: timestamp,
      causeJson: text,
    }),
    { by_time: index([...owner, "occurredAt", "incidentId"]) },
  ),
  park_duties: table(
    [...owner, "incidentId", "dutyId"],
    Schema.Struct({
      ...incident,
      dutyId: text,
      seq: position,
      actionIndex: position,
      dutyJson: text,
    }),
    { by_position: index([...owner, "incidentId", "seq", "actionIndex"]) },
  ),
  park_dispositions: table(
    [...owner, "requestId"],
    Schema.Struct({
      ...incident,
      requestId: text,
      commandJson: text,
      dispositionJson: text,
    }),
  ),
  meta: table([], Schema.Struct({ storeId: text })),
}
