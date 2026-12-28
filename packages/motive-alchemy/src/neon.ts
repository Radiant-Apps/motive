import * as Neon from "@alchemy.run/neon"
import { RemovalPolicy } from "alchemy"
import * as Output from "alchemy/Output"
import { Effect } from "effect"
import { Database, type PostgresDatabaseLayer } from "./database.js"
import { postgresLayer } from "./internal/database.js"
import { manage } from "./internal/managed.js"
import { directConnection } from "./internal/sanitizeProvider.js"
import { asConfigError, invalid, nonEmpty } from "./internal/validateTarget.js"

export interface NeonDatabaseOptions {
  readonly projectName: string
  readonly branchName?: string
  readonly regionId?: Neon.NeonRegion
  readonly pgVersion?: 18
  readonly protect?: boolean
}

const neonId: unique symbol = Symbol.for("@radiantops/motive-alchemy/Neon")
export interface NeonDatabaseLayer extends PostgresDatabaseLayer<Neon.Providers> {
  readonly [neonId]: true
}

const regions: readonly Neon.NeonRegion[] = [
  "aws-us-east-1",
  "aws-us-east-2",
  "aws-us-west-2",
  "aws-eu-central-1",
  "aws-eu-west-2",
  "aws-ap-southeast-1",
  "aws-ap-southeast-2",
  "aws-sa-east-1",
  "azure-eastus2",
  "azure-westus3",
  "azure-gwc",
]

export function postgres(options: NeonDatabaseOptions): NeonDatabaseLayer {
  const layer = postgresLayer(
    Effect.gen(function* () {
      const { projectName, branchName, regionId, pgVersion = 18, protect = true } = options
      if (!nonEmpty(projectName)) return yield* invalid("neon", "projectName", "Expected a project name")
      if (branchName !== undefined && !nonEmpty(branchName))
        return yield* invalid("neon", "branchName", "Expected a branch name")
      if (regionId !== undefined && !regions.includes(regionId))
        return yield* invalid("neon", "regionId", "Unsupported Neon region")
      if (pgVersion !== 18) return yield* invalid("neon", "pgVersion", "Expected PostgreSQL 18")
      const providers = yield* Effect.context<Neon.Providers>()
      return Database.of({
        _tag: "Postgres",
        source: "neon",
        connect: (id) =>
          Effect.gen(function* () {
            const policy = RemovalPolicy.protect(protect)
            const project = yield* Neon.Project(id + "NeonProject", {
              name: projectName,
              pgVersion,
              ...(regionId === undefined ? {} : { region: regionId }),
            }).pipe(policy)
            const protectedResources = protect ? [project.LogicalId] : []
            if (branchName === undefined) {
              const url = yield* directConnection<Neon.Project>(
                project,
                Output.of(project),
                ({ projectId }) => ({ projectId }),
              )
              return { url, protectedResources }
            }
            yield* manage(project)
            const branch = yield* Neon.Branch(id + "NeonBranch", {
              project: { projectId: project.projectId },
              name: branchName,
            }).pipe(policy)
            if (protect) protectedResources.push(branch.LogicalId)
            const url = yield* directConnection<Neon.Branch>(
              branch,
              Output.of(branch),
              ({ projectId, branchId }) => ({ projectId, branchId }),
            )
            return { url, protectedResources }
          }).pipe(Effect.provideContext(providers)),
      })
    }).pipe(Effect.mapError(asConfigError)),
  )
  return Object.assign(layer, { [neonId]: true as const })
}
