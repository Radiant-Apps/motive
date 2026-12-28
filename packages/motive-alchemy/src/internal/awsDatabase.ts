import * as AWS from "@alchemy.run/aws"
import { Action } from "alchemy/Action"
import * as Output from "alchemy/Output"
import * as RemovalPolicy from "alchemy/RemovalPolicy"
import { Effect } from "effect"
import type { RdsOptions } from "../database.js"
import { postgresContext } from "./entryBootstrap.js"

export type Text = Output.Output<string, never>
export interface SecretReference {
  readonly arn: Text
  readonly version: Text
  readonly field?: string
}

function required(value: string | undefined): string {
  if (!value) throw new Error("Expected a resolved RDS endpoint or Secrets Manager identifier")
  return value
}

export function reference(secret: AWS.SecretsManager.Secret): SecretReference {
  return { arn: secret.secretArn, version: Output.map(secret.versionId, required) }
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
        const launched = yield* start({
          launchType: "FARGATE",
          count: 1,
          networkConfiguration: {
            awsvpcConfiguration: {
              subnets,
              securityGroups: [group],
              assignPublicIp: "ENABLED",
            },
          },
        })
        const started = launched.tasks?.[0]
        if (!started?.taskArn || started.taskDefinitionArn !== taskDefinition || launched.failures?.length)
          return yield* Effect.die(new Error("Failed to start the requested Motive database setup task"))
        for (let attempt = 0; attempt < 120; attempt++) {
          yield* Effect.sleep("5 seconds")
          const result = yield* describe({ tasks: [started.taskArn] })
          const stopped = result.tasks?.[0]
          if (stopped?.lastStatus !== "STOPPED") continue
          if (stopped.containers?.[0]?.exitCode === 0) return revision
          return yield* Effect.die(new Error("Motive database setup failed"))
        }
        return yield* Effect.die(new Error("Motive database setup did not finish within ten minutes"))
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
    const host = Output.map(instance.endpointAddress, required)
    const master = Output.map(instance.masterUserSecretArn, required)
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
