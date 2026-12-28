import { Inspection, Identity } from "@radiantops/motive/driver"
import { admitted, reportUnseen } from "@radiantops/motive/internal"
import { StatechartInspect } from "@radiantops/motive-storage"
import { Effect, Option, Schema } from "effect"
import type { RequestHeaders, WorkbenchExposure } from "./contracts.js"

export interface WorkbenchHostResponse {
  readonly status: number
  readonly contentType: string
  readonly body: string
}

function json(status: number, value: object): WorkbenchHostResponse {
  return { status, contentType: "application/json; charset=utf-8", body: JSON.stringify(value) }
}

function denied(reason: string): WorkbenchHostResponse {
  // The policy may include diagnostic context in its failure. Never reflect
  // credentials, exception text or storage identifiers into an HTTP response.
  const unauthenticated =
    /unauthenticated|auth(?:entication|orization)? required|(?:no|missing) (?:auth|credentials|token|session)|not authenticated|sign in/i.test(
      reason,
    )
  const safe =
    /^(?:unauthenticated|authentication required|missing (?:auth(?:entication|orization)?|credentials|token)|not authenticated|forbidden|access denied|not authorized|insufficient permissions|operator required)$/i
  return json(unauthenticated ? 401 : 403, {
    error: "AccessDenied",
    reason: safe.test(reason) ? reason : unauthenticated ? "Authentication required" : "Forbidden",
  })
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function page<R>(config: WorkbenchExposure<R>, base: string): WorkbenchHostResponse {
  const title = escapeHtml(config.title)
  const api = escapeHtml(base) + "/api"
  const charts = config.charts.map(
    ({ name }) =>
      `<li><a href="${api}/instances?chart=${escapeHtml(encodeURIComponent(name))}&amp;status=running">${escapeHtml(name)}</a></li>`,
  )
  return {
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title></head>
<body><main><h1>${title}</h1>
<h2>Running instances by chart</h2><ul>${charts.join("")}</ul>
<h2>Read-only API</h2>
<ul><li><a href="${api}/charts">Chart definitions</a></li>
<li><code>GET ${api}/instances?chart=&lt;name&gt;&amp;status=&lt;status&gt;</code></li>
<li><code>GET ${api}/inspect?chart=&lt;name&gt;&amp;instance=&lt;id&gt;</code></li></ul>
</main></body></html>`,
  }
}

const listingResponse = Schema.Struct({
  chartName: Inspection.Target.fields.chartName,
  status: Inspection.Status,
  instances: Schema.Array(Inspection.InstanceSummary),
})
const inspectionResponse = Schema.Struct({
  ...Inspection.Target.fields,
  headCheckpoint: Schema.NullOr(Inspection.Head),
  steps: Schema.Array(Inspection.Step),
  outboxPending: Schema.Array(Inspection.Duty),
  parkJournal: Schema.Array(Inspection.ParkEntry),
})

const unavailable = json(503, { error: "InspectionUnavailable" })
const missing = json(404, { error: "NotFound" })
const invalid = json(400, { error: "InvalidRequest" })

function read<R>(
  config: WorkbenchExposure<R>,
  request: { readonly method: string; readonly path: string },
) {
  return Effect.gen(function* () {
    if (request.method !== "GET") return json(405, { error: "MethodNotAllowed" })
    const base = config.path.replace(/\/$/, "")
    const query = request.path.indexOf("?")
    const path = query === -1 ? request.path : request.path.slice(0, query)
    if (path === base || path === base + "/") return page(config, base)
    if (path === base + "/api/charts") {
      // This optional peer is unnecessary on a headless deployment.
      const { ReadModel } = yield* Effect.tryPromise(() => import("@radiantops/motive-ui"))
      const charts = yield* Effect.try(() =>
        config.charts.map((chart) => ({
          name: chart.name,
          geometry: ReadModel.exportStatechart(chart),
        })),
      )
      return json(200, { charts })
    }
    const listing = path === base + "/api/instances"
    if (!listing && path !== base + "/api/inspect") return missing
    const params = new URLSearchParams(query === -1 ? "" : request.path.slice(query + 1))
    const chartName = params.get("chart")
    if (!chartName || !config.charts.some((chart) => chart.name === chartName)) return missing
    if (params.getAll("chart").length !== 1) return invalid
    const service = yield* Effect.serviceOption(StatechartInspect)
    if (Option.isNone(service)) return unavailable
    const inspect = service.value
    if (listing) {
      const status = params.get("status") ?? "running"
      if (!Schema.is(Inspection.Status)(status) || params.getAll("status").length > 1) return invalid
      const instances = yield* inspect.instancesByStatus({ chartName, status })
      return json(200, yield* Schema.encodeEffect(listingResponse)({ chartName, status, instances }))
    }
    const instanceId = params.get("instance")
    if (!instanceId || !Identity.valid(instanceId, 255) || params.getAll("instance").length !== 1)
      return invalid
    const target = { chartName, instanceId }
    const headCheckpoint = yield* inspect.headCheckpoint(target)
    const steps = headCheckpoint
      ? yield* inspect.steps({
          ...target,
          fromSeq: Math.max(1, headCheckpoint.seq - 99),
          toSeq: headCheckpoint.seq,
        })
      : []
    const outboxPending = yield* inspect.outboxPending(target)
    const parkJournal = yield* inspect.parkJournal(target)
    return json(
      200,
      yield* Schema.encodeEffect(inspectionResponse)({
        ...target,
        headCheckpoint: headCheckpoint ?? null,
        steps,
        outboxPending,
        parkJournal,
      }),
    )
  }).pipe(Effect.orElseSucceed(() => unavailable))
}

export function handleWorkbenchRequest<R>(
  config: WorkbenchExposure<R>,
  request: { readonly method: string; readonly path: string },
  headers: RequestHeaders,
): Effect.Effect<WorkbenchHostResponse, never, R> {
  return Effect.matchEffect(
    // The page answers 500 to a defect, so only the log can say why.
    admitted(() => config.authorize(request, headers)).pipe(
      Effect.tapCause((cause) =>
        reportUnseen(cause, "The Workbench could not check a request.", { path: config.path }),
      ),
    ),
    {
      onFailure: ({ reason }) => Effect.succeed(denied(reason)),
      onSuccess: (ok) => (ok ? read(config, request) : Effect.succeed(denied("Forbidden"))),
    },
  )
}
