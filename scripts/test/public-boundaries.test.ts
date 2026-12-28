import { expect, it } from "vitest"
import { DateTime, Effect, Option, Schema } from "effect"
import { StatechartEngine } from "@radiantops/motive"
import * as Storage from "@radiantops/motive-storage"
import * as StorageDriver from "@radiantops/motive-storage/internal"
import * as Browser from "@radiantops/motive-browser"
import * as BrowserDriver from "@radiantops/motive-browser/internal"
import * as Cluster from "@radiantops/motive-cluster"
import * as ClusterDriver from "@radiantops/motive-cluster/internal"
import { InspectRpc } from "@radiantops/motive-rpc"

it("keeps writer, mailbox and worker protocols off the package roots", () => {
  for (const [api, driver, keys] of [
    [Storage, StorageDriver, ["Heads", "Duties", "Database", "Steps", "projections", "driverStorage"]],
    [Cluster, ClusterDriver, ["Mailbox"]],
    [
      Browser,
      BrowserDriver,
      [
        "Protocol",
        "BrowserCodec",
        "IndexedDbDatabase",
        "IndexedDbStorageService",
        "BrowserWireVersion",
        "BrowserGeneration",
        "BrowserMigrationParticipant",
      ],
    ],
  ] as const) {
    for (const key of keys) {
      expect(api).not.toHaveProperty(key)
      expect(driver).toHaveProperty(key)
    }
  }
  expect(Browser.IndexedDbStorage).not.toHaveProperty("make")
  expect(Browser.IndexedDbStore).not.toHaveProperty("Store")
  expect(Browser.BrowserMigration).not.toHaveProperty("storage")
  expect(Storage.StatechartMigration).not.toHaveProperty("MigrationParticipant")
  expect(StatechartEngine).toHaveProperty("layerMemory")
})

it("exposes inspection and fencing without writer access on the storage service", async () => {
  const store = await Effect.runPromise(
    Storage.StatechartStorage.pipe(Effect.provide(Storage.StatechartStorage.layerMemory())),
  )
  expect(store.inspect).toHaveProperty("headCheckpoint")
  expect(store.fence).toHaveProperty("current")
  for (const key of ["head", "reserve", "commit", "duties"]) expect(store).not.toHaveProperty(key)
  for (const key of ["sql", "transaction", "table"]) expect(store.db).not.toHaveProperty(key)
})

it("rejects SQL rows on all six public inspection RPCs", () => {
  const target = { chart_name: "Ticket", instance_id: "42" }
  const summary = { ...target, status: "running", seq: 1, updated_at: 10, incident_id: null }
  const raw = {
    headCheckpoint: {
      ...summary,
      epoch: 1,
      start_id: "start",
      head_json: "{}",
      lineage_json: "{}",
      birth_digest: null,
      resolving: null,
      through: 0,
    },
    instancesByStatus: [summary],
    members: [{ mount_id: "edit", member_key: '"one"', member_json: "{}" }],
    steps: [
      {
        ...target,
        seq: 1,
        event_json: "{}",
        occurred_at: 10,
        provenance_json: "{}",
        trace_json: "[]",
        undo_json: "[]",
      },
    ],
    parkJournal: [{ ...target, seq: 1, incident_id: "incident", cause_json: "[]", occurred_at: 10 }],
    outboxPending: [
      {
        ...target,
        id: "duty",
        seq: 1,
        action_index: 0,
        kind: "Emit",
        source: "Step",
        destination: "Send",
        lane: null,
        payload_json: "{}",
        status: "pending",
        attempts: 0,
        claim_epoch: null,
        next_deliver_at: null,
      },
    ],
  }
  for (const [name, row] of Object.entries(raw)) {
    const rpc = InspectRpc.group.requests.get("StatechartInspect/" + name)!
    expect(Schema.is(Schema.toEncoded(rpc.successSchema))(row)).toBe(false)
  }
  const encoded = {
    chartName: "Ticket",
    instanceId: "42",
    status: "running",
    seq: 1,
    updatedAt: "1970-01-01T00:00:00.010Z",
    incidentId: null,
    epoch: 1,
    head: {},
    lineage: {},
    birthDigest: null,
    resolving: null,
    through: 0,
  }
  const head = Schema.decodeUnknownSync(Storage.Inspection.Head)(encoded)
  expect(head.updatedAt).toEqual(DateTime.makeUnsafe(10))
  expect(head.incidentId).toEqual(Option.none())
  expect(Schema.encodeSync(Browser.Inspection.Head)(head)).toEqual(encoded)
  const accepts = Schema.is(Schema.toEncoded(Storage.Inspection.Head))
  for (const change of [{ status: "Running" }, { status: "unborn" }, { updatedAt: 10 }, { head: "{}" }])
    expect(accepts({ ...encoded, ...change })).toBe(false)
})
