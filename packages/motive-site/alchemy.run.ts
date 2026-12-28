import * as AWS from "@alchemy.run/aws"
import { describeCertificate } from "@distilled.cloud/aws/acm"
import { getCallerIdentity } from "@distilled.cloud/aws/sts"
import * as Alchemy from "alchemy"
import { Config, ConfigProvider, Effect, Schema } from "effect"
import { join } from "node:path"
import { domain, readRelease, region } from "./deploy/release.ts"
import { deploymentOptions, site, stackName } from "./deploy/site.ts"

function invalid(message: string, cause?: unknown) {
  return new Config.ConfigError(new ConfigProvider.SourceError({ message, cause }))
}

// These reads must succeed before planning any writes. The certificate is owned
// outside this stack, even when the stack manages DNS.
const production = Effect.gen(function* () {
  const stage = yield* Alchemy.Stage
  if (stage !== "prod") return yield* Effect.fail(invalid("Use --stage prod for the production site"))
  const release = yield* Effect.try({
    try: () => readRelease(join(import.meta.dirname, "dist-site")),
    catch: (cause) => invalid("Invalid production site build", cause),
  })
  const certificateArn = yield* Config.schema(Schema.NonEmptyString, "MOTIVE_SITE_CERTIFICATE_ARN")
  const options = yield* deploymentOptions
  const environment = yield* AWS.AWSEnvironment.current
  if (environment.region !== region) return yield* Effect.fail(invalid("Set AWS_REGION to " + region))
  const { Account } = yield* getCallerIdentity({}).pipe(
    Effect.mapError((cause) => invalid("Cannot verify the AWS caller", cause)),
  )
  if (
    !Account ||
    Account !== environment.accountId ||
    !certificateArn.startsWith(`arn:aws:acm:${region}:${Account}:certificate/`)
  ) {
    return yield* Effect.fail(invalid("Use a us-east-1 certificate in the active AWS account"))
  }
  const { Certificate } = yield* describeCertificate({ CertificateArn: certificateArn }).pipe(
    Effect.mapError((cause) => invalid("Cannot verify the ACM certificate", cause)),
  )
  if (
    Certificate?.Status !== "ISSUED" ||
    !Certificate.SubjectAlternativeNames?.some(
      (name) => name === domain || name === "*." + domain.slice(domain.indexOf(".") + 1),
    )
  )
    return yield* Effect.fail(invalid("An issued certificate covering " + domain + " is required"))
  return yield* site(release, { certificateArn, ...options })
})

export default Alchemy.Stack(
  stackName,
  {
    providers: AWS.providers(),
    state: AWS.state({ name: "motive-site", migrateFrom: false }),
  },
  production,
)
