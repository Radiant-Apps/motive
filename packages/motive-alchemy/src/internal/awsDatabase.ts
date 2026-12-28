import * as AWS from "@alchemy.run/aws"
import { Action } from "alchemy/Action"
import * as Output from "alchemy/Output"
import * as RemovalPolicy from "alchemy/RemovalPolicy"
import { Cause, Data, Effect } from "effect"
import type { RdsOptions } from "../database.js"
import { providerFailure } from "./providerFailure.js"
import { postgresContext } from "./entryBootstrap.js"

export type Text = Output.Output<string, never>
export interface SecretReference {
  readonly arn: Text
  readonly version: Text
  readonly field?: string
}

class DatabaseBindingMissing extends Data.TaggedError("DatabaseBindingMissing")<{
  readonly field: "endpointAddress" | "masterUserSecretArn" | "versionId"
}> {
  override get message() {
    return "Missing database binding " + this.field
  }
}

const required =
  (field: DatabaseBindingMissing["field"]) =>
  (value: string | undefined): string => {
    if (!value) throw new DatabaseBindingMissing({ field })
    return value
  }

export function reference(secret: AWS.SecretsManager.Secret): SecretReference {
  return { arn: secret.secretArn, version: Output.map(secret.versionId, required("versionId")) }
}

export function pinned({ arn, version, field = "" }: SecretReference): Text {
  return Output.map(Output.all(arn, version), ([arn, version]) => arn + ":" + field + "::" + version)
}

// The one-shot task receives both passwords from its execution role. psql's
// password command sends a verifier, keeping plaintext out of statements,
// command lines and server DDL logs. Replaying after an interrupted apply is safe.
const initialize = String.raw`
set -eu
psql -X -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'CREATE ROLE motive LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'motive') \gexec
GRANT motive TO motive_admin;
CREATE SCHEMA IF NOT EXISTS motive AUTHORIZATION motive;
SQL
printf '%s\n%s\n' "$MOTIVE_DATABASE_PASSWORD" "$MOTIVE_DATABASE_PASSWORD" |
  psql -X -v ON_ERROR_STOP=1 -c '\password motive'
`

interface Initialize {
  readonly taskDefinition: string
  readonly revision: string
  readonly subnets: string[]
  readonly group: string
}

class DatabaseTaskLaunchError extends Data.TaggedError("DatabaseTaskLaunchError")<{
  readonly reason: "RunTaskFailed" | "Rejected" | "MissingTask" | "WrongDefinition"
}> {
  override get message() {
    return "Failed to start the requested Motive database setup task (" + this.reason + ")"
  }
}
class DatabaseTaskFailed extends Data.TaggedError("DatabaseTaskFailed")<{
  readonly reason: "DescribeFailed" | "Stopped"
  readonly exitCode?: number
}> {
  override get message() {
    return "Motive database setup failed (" + this.reason + ")"
  }
}
class DatabaseTaskTimeout extends Data.TaggedError("DatabaseTaskTimeout")<{ readonly attempts: number }> {
  override get message() {
    return "Motive database setup did not finish within ten minutes"
  }
}

interface TaskReport {
  readonly tasks?:
    | readonly {
        readonly taskArn?: string | undefined
        readonly taskDefinitionArn?: string | undefined
        readonly lastStatus?: string | undefined
        readonly containers?: readonly { readonly exitCode?: number | undefined }[] | undefined
      }[]
    | undefined
  readonly failures?: readonly unknown[] | undefined
}

export function runSetup<E, E2>(
  taskDefinition: string,
  launch: Effect.Effect<TaskReport, E>,
  describe: (arn: string) => Effect.Effect<TaskReport, E2>,
) {
  return Effect.gen(function* () {
    const launched = yield* launch.pipe(
      Effect.catchCause((cause) =>
        providerFailure(new DatabaseTaskLaunchError({ reason: "RunTaskFailed" }), cause),
      ),
    )
    const started = launched.tasks?.[0]
    if (!started?.taskArn || started.taskDefinitionArn !== taskDefinition || launched.failures?.length)
      return yield* providerFailure(
        new DatabaseTaskLaunchError({
          reason: launched.failures?.length
            ? "Rejected"
            : !started?.taskArn
              ? "MissingTask"
              : "WrongDefinition",
        }),
        Cause.fail(launched),
      )
    const arn = started.taskArn
    const attempts = 120
    for (let attempt = 0; attempt < attempts; attempt++) {
      yield* Effect.sleep("5 seconds")
      const result = yield* Effect.suspend(() => describe(arn)).pipe(
        Effect.catchCause((cause) =>
          providerFailure(new DatabaseTaskFailed({ reason: "DescribeFailed" }), cause),
        ),
      )
      const stopped = result.tasks?.[0]
      if (stopped?.lastStatus !== "STOPPED") continue
      const exitCode = stopped.containers?.[0]?.exitCode
      if (exitCode === 0) return
      return yield* providerFailure(
        new DatabaseTaskFailed({
          reason: "Stopped",
          ...(exitCode !== undefined && { exitCode }),
        }),
        Cause.fail(result),
      )
    }
    return yield* new DatabaseTaskTimeout({ attempts })
  })
}

function initializeRole(
  id: string,
  cluster: AWS.ECS.Cluster,
  task: AWS.ECS.Task,
  input: {
    readonly revision: Text
    readonly subnets: ReadonlyArray<Text>
    readonly group: Text
  },
) {
  // Construct outside the service's Self. These control-plane operations
  // belong to the deploying principal, never to the running application.
  const setup = Action(
    "Motive.InitializePostgres",
    Effect.gen(function* () {
      const start = yield* AWS.ECS.RunTask(cluster, task).pipe(Effect.provide(AWS.ECS.RunTaskHttp))
      const describe = yield* AWS.ECS.DescribeTasks(cluster).pipe(Effect.provide(AWS.ECS.DescribeTasksHttp))
      return Effect.fn(function* ({ taskDefinition, revision, subnets, group }: Initialize) {
        yield* runSetup(
          taskDefinition,
          Effect.suspend(() =>
            start({
              launchType: "FARGATE",
              count: 1,
              networkConfiguration: {
                awsvpcConfiguration: {
                  subnets,
                  securityGroups: [group],
                  assignPublicIp: "ENABLED",
                },
              },
            }),
          ),
          (arn) => describe({ tasks: [arn] }),
        )
        return revision
      })
    }),
  )
  return setup(id + "InitializePostgres", {
    taskDefinition: task.taskDefinitionArn,
    revision: input.revision,
    subnets: [...input.subnets],
    group: input.group,
  })
}

export function provision(
  id: string,
  options: RdsOptions,
  cluster: AWS.ECS.Cluster,
  network: AWS.EC2.Network,
  runner: AWS.EC2.SecurityGroup,
) {
  return Effect.gen(function* () {
    const subnets = yield* AWS.RDS.DBSubnetGroup(id + "DatabaseSubnets", {
      subnetIds: network.privateSubnetIds,
      ...(options.dbSubnetGroupName ? { dbSubnetGroupName: options.dbSubnetGroupName } : {}),
    })
    const ingress = yield* AWS.EC2.SecurityGroup(id + "DatabaseIngress", {
      vpcId: network.vpcId,
      ingress: [{ ipProtocol: "tcp", fromPort: 5432, toPort: 5432, referencedGroupId: runner.groupId }],
    })
    const instance = yield* AWS.RDS.DBInstance(id + "Database", {
      engine: "postgres",
      engineVersion: options.engineVersion,
      dbName: options.database,
      dbInstanceClass: options.instanceClass,
      allocatedStorage: options.allocatedStorageGb,
      masterUsername: "motive_admin",
      manageMasterUserPassword: true,
      port: 5432,
      publiclyAccessible: false,
      storageEncrypted: true,
      dbSubnetGroupName: subnets.dbSubnetGroupName,
      vpcSecurityGroupIds: [ingress.groupId],
    }).pipe(RemovalPolicy.protect(options.protect))
    const host = Output.map(instance.endpointAddress, required("endpointAddress"))
    const master = Output.map(instance.masterUserSecretArn, required("masterUserSecretArn"))
    const login = yield* AWS.SecretsManager.Secret(id + "DatabaseLogin", {
      generateSecretString: { PasswordLength: 40, ExcludePunctuation: true, generateStringKey: "password" },
    }).pipe(RemovalPolicy.protect(options.protect))
    const password = { ...reference(login), field: "password" }
    const policy = yield* AWS.IAM.Policy(id + "SetupCredentials", {
      policyDocument: {
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Action: ["secretsmanager:GetSecretValue"],
            Resource: [master, password.arn],
          },
        ],
      },
    })
    const task = yield* AWS.ECS.Task(id + "DatabaseSetup", {
      context: yield* postgresContext,
      executionRoleManagedPolicyArns: [policy.policyArn],
      env: {
        PGHOST: host,
        PGDATABASE: options.database,
        PGUSER: "motive_admin",
        PGSSLMODE: "verify-full",
        PGSSLROOTCERT: "/etc/motive-rds.pem",
        PGCONNECT_TIMEOUT: "15",
        PGOPTIONS: "-c statement_timeout=60000",
      },
      container: {
        entryPoint: ["/bin/sh", "-c"],
        command: [initialize],
        secrets: [
          { name: "PGPASSWORD", valueFrom: Output.map(master, (arn) => arn + ":password::") },
          { name: "MOTIVE_DATABASE_PASSWORD", valueFrom: pinned(password) },
        ],
      },
    })
    const installed = yield* initializeRole(id, cluster, task, {
      revision: password.version,
      subnets: network.publicSubnetIds,
      group: runner.groupId,
    })
    return {
      env: { MOTIVE_DATABASE_NAME: options.database, MOTIVE_DATABASE_HOST: host },
      password: { ...password, version: installed },
    }
  })
}
