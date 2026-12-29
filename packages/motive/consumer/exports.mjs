import assert from "node:assert/strict"
import { createRequire } from "node:module"

// Enumerate the supported runtime API independently of the package barrels.
// A new helper in an implementation module must not silently become a public name.
const engine = `Evidence StartInput EventPrimaryKeyTypeId CommandReceipt ViewId Duty Incident
  ParkRequest Disposition StatechartEngine StatechartOps CurrentInstance CurrentAttempt
  InvalidRegistrable ChartRegistrationConflict ChartNotRegistered InvalidStatechartIdentity
  InstanceNotStarted InstanceEnded InstanceParked RuntimeStopped InputMismatch MalformedInput
  EventTagMustBelongToChartAlphabet MalformedEvent KeyTooLong StepDefect ChildArmingDefect
  ResourceRequirementsNotClosed ResourceProviderUnavailable ReceiptExpired Conflict
  ChangesHistoryGap ParkIncidentConflict ChildClientTargetMustExist
  EndedBeforePresence PositionMismatch UnknownView InvalidView RequestCapacityExceeded
  RequestRoutingUnavailable StorageError CheckpointIncompatible GenerationOutcomeUnknown
  GenerationProtocolFailure GenerationDisconnected ViewRefused
  Fault DeclareError RegisterError StartError SendError InterruptError SnapshotError
  ChangesError ViewError TimelineError InspectError ResolveError`
const author = {
  State:
    "VisibleChildrenTypeId isClass Atomic Compound Parallel Done Error DeepHistory ShallowHistory isCompletion isDefectScope done error defect",
  Statechart:
    "CurrentInstance id RootInstanceId clientForChart contract registered make named isStatechart",
  Component: "RuntimeLayerTypeId PlacementTypeId make",
  Namespace: "TypeId prepare isPrepared make",
  Activity: "make isActivity",
  Resource:
    "PermitCount ClaimPath UnavailableReason PublicationRefusalReason Unavailable PublicationRefused recursive wait isSite isResource isNamedSite isSlot make eraseOnAcknowledged retain consumeOnSuccess orderedSettlement expires ProducerSchemaOf DurableSchemaOf HandlerSchemaOf ServiceClass Discipline Capacity",
  ResourceLedger: "isLedger",
  HistoryDefault: "isHistoryDefault make",
  Incident: "Origin Context Record make redact context",
  Port: "activity emit make",
  Provenance:
    "CorrelationEnvelope CurrentCorrelation withCorrelation annotateCorrelation attachCorrelation correlationOf inheritCorrelation",
  Guard: "isGuard active inactive done not and or",
  Child: "isEventRef",
  Runtime: "CurrentAttempt CurrentInstance defaultDeliverySchedule",
  StatechartClient: "clientForChart",
  View: "EventRefused isSurface make bind client",
  Snapshot: "isStateActive make Encoded",
  Migration:
    "formatVersion childChart Release Lineage canonical versioned readsMessages make isDeclaration evaluate prepare resolve validate source History cancel retain replace release publish",
  Query:
    "gen fn of map flatMap zip zipWith all each optionEach ancestry instanceId rootInstanceId ancestryDepth option substate substates compound parallel event snapshotArgs evaluateSnapshot",
  Selection: "isSelection option",
  Rules: "of extension",
  Send: "to",
  States: "make",
  Simulator: "make fromSnapshot",
  ModelCheck: "canonicalStateKey explore verify replay formatStep formatCounterexample ModelCheckFailure",
  Timer: "absolute relative",
  Retry: "make",
  StatechartEngine: engine + " layerMemory layerMemoryWith",
}
const driver = {
  Kernel: "microstepLimit boot step memberDeltas",
  Deadline: "args resolve expiration replace stampExpirations stamp",
  Delivery:
    "ref Ref site sameOccurrence Event Emit emitOrigin Header Confirmation resolve resolveWake resolveEvent finish emit Cursor arm Outcome advance",
  Identity: "valid RootInstanceId id digest random join child",
  FieldCodec: "pack readIndex digests unpack differences revert",
  SemanticComparison: "observe",
  ResourceProtocol:
    "commit providerId matchesProvider retainedPolicy grantId canonical nativeKey keyId ownerOf validateDelegation validateDelegations bindingFor delegate acquisition operation durable reissue same vacant Transaction acquire reconcile withdraw",
  ResourceScheduling:
    "ServiceClass Capacity Discipline compare readFinish writeFinish restore empty reconcile acquire release vacant validate",
  ActivityHost: "hook reconstruct replay retryChild run vacancy after",
  Snapshot: "empty slot member readMembers terminal Frame isStateActive validate make Encoded payload",
  Checkpoint: "result work provider",
  Publication: "address pathFor manifest verify",
  RetryJournal: "validate append",
  Inspection:
    "Status Target TimeCursor InstanceSummary Head Slot Member Differences Undo Provenance Trace Step Duty ParkEntry",
  Engine: engine,
}

const require = createRequire(import.meta.url)
const verified = {}
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const keys = (value) => Object.keys(value).sort(order)
const words = (s) => s.split(/\s+/)
async function check(specifier, direct, namespaces) {
  const esm = await import(specifier)
  const common = require(specifier)
  const expected = [...words(direct), ...keys(namespaces)].sort(order)
  assert.deepEqual(keys(esm), expected, specifier)
  assert.deepEqual(keys(common), expected, specifier)
  for (const key of expected) assert.equal(esm[key], common[key], specifier + "." + key)
  const members = {}
  for (const [name, list] of Object.entries(namespaces)) {
    assert.deepEqual(keys(esm[name]), words(list).sort(order), specifier + "." + name)
    members[name] = keys(esm[name]).length
  }
  verified[specifier] = { exports: expected.length, members }
}
await check("@radiantops/motive", "Fault Violation check issues", author)
await check(
  "@radiantops/motive/driver",
  "compile check issues makeMemory isRegistration outgoingMessage readMessage activation isView projectView eventName PrimaryKeyAssertionTypeId observeLedger evidence ruleDigest",
  driver,
)
await check("@radiantops/motive/experimental", "event internal infer", {})
await check(
  "@radiantops/motive/internal",
  "admitKey admitRequest admitted catchInPull decoders deliveryGap eventJson grantHolders idle incidentBytes InspectionCodec inTimer isClosing isIdle keyMismatch keyRefusal malformedEvent malformedInput newIncidentId outbound outboundKinds outcomes publicPart readAfterTimeout Registry report reportChild reportMessages reportRefused reportRelated reportUnseen retryDelay settled stopped TreeUpgrade unheard unmade Used viewFrames whileOpen withOriginal without workPlace",
  {},
)
for (const path of ["dist/index.js", "dist/State.js", "src/Query.js", "package.json"]) {
  const specifier = "@radiantops/motive/" + path
  const refusal = { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" }
  assert.throws(() => require(specifier), refusal)
  await assert.rejects(import(specifier), refusal)
}
console.log(JSON.stringify(verified))
