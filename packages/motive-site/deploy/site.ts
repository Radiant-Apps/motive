import * as AWS from "@alchemy.run/aws"
import { putObject } from "@distilled.cloud/aws/s3"
import * as Alchemy from "alchemy"
import * as Output from "alchemy/Output"
import { Config, ConfigProvider, Effect, Option, Schema } from "effect"
import { randomUUID } from "node:crypto"
import { domain, publish, type Release } from "./release.ts"

export const stackName = "MotiveSite"

const directoryIndex = `function handler(event) {
  var request = event.request;
  var path = request.uri;
  if (path.endsWith("/")) request.uri += "index.html";
  else if (!path.split("/").pop().includes(".")) request.uri += "/index.html";
  return request;
}`

function securityHeaders(policy: string, sandbox: boolean) {
  return {
    ContentSecurityPolicy: { Override: true, ContentSecurityPolicy: policy },
    FrameOptions: { Override: true, FrameOption: sandbox ? "SAMEORIGIN" : "DENY" },
    StrictTransportSecurity: { Override: true, AccessControlMaxAgeSec: 31536000, IncludeSubdomains: true },
    ContentTypeOptions: { Override: true },
    ReferrerPolicy: {
      Override: true,
      ReferrerPolicy: sandbox ? "no-referrer" : "strict-origin-when-cross-origin",
    },
  }
}

export const deploymentOptions = Effect.gen(function* () {
  const hostedZoneId = yield* Config.option(
    Config.schema(Schema.NonEmptyString, "MOTIVE_SITE_HOSTED_ZONE_ID"),
  )
  const prepare = yield* Config.Boolean("MOTIVE_SITE_PREPARE").pipe(Config.withDefault(false))
  if (prepare && Option.isSome(hostedZoneId)) {
    return yield* Effect.fail(
      new Config.ConfigError(
        new ConfigProvider.SourceError({
          message: "Omit the hosted zone during cutover preparation",
        }),
      ),
    )
  }
  return { hostedZoneId, prepare }
})

export type Target = Effect.Success<typeof deploymentOptions> & { readonly certificateArn: string }

export const site = Effect.fn("Site.declare")(function* (release: Release, target: Target) {
  const bucket = yield* AWS.S3.Bucket("SiteBucket", {
    objectOwnership: "BucketOwnerEnforced",
    publicAccessBlock: {
      blockPublicAcls: true,
      ignorePublicAcls: true,
      blockPublicPolicy: true,
      restrictPublicBuckets: true,
    },
  }).pipe(Alchemy.RemovalPolicy.retain())
  const access = yield* AWS.CloudFront.OriginAccessControl("Access", {
    originType: "s3",
    signingBehavior: "always",
    signingProtocol: "sigv4",
  })
  const rewrite = yield* AWS.CloudFront.Function("DirectoryIndex", {
    comment: "Map clean routes to static documents",
    runtime: "cloudfront-js-2.0",
    code: directoryIndex,
  })
  const cache = yield* AWS.CloudFront.CachePolicy("Cache", {
    minTTL: 0,
    defaultTTL: 0,
    maxTTL: "31536000 seconds",
    parametersInCacheKeyAndForwardedToOrigin: {
      EnableAcceptEncodingGzip: true,
      EnableAcceptEncodingBrotli: true,
      CookiesConfig: { CookieBehavior: "none" },
      HeadersConfig: { HeaderBehavior: "none" },
      QueryStringsConfig: { QueryStringBehavior: "none" },
    },
  })
  const headers = yield* AWS.CloudFront.ResponseHeadersPolicy("Headers", {
    securityHeadersConfig: securityHeaders(
      `default-src 'none'; script-src 'self' 'sha256-${release.themeHash}'; ` +
        "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; " +
        "worker-src 'self'; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      false,
    ),
  })
  const sandbox = yield* AWS.CloudFront.ResponseHeadersPolicy("SandboxHeaders", {
    securityHeadersConfig: securityHeaders(
      "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; " +
        "worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
      true,
    ),
  })
  const behavior = {
    targetOriginId: "site",
    viewerProtocolPolicy: "redirect-to-https",
    compress: true,
    cachePolicyId: cache.cachePolicyId,
  }
  const distribution = yield* AWS.CloudFront.Distribution("Distribution", {
    enabled: true,
    isIpv6Enabled: true,
    aliases: target.prepare ? [] : [domain],
    viewerCertificate: {
      acmCertificateArn: target.certificateArn,
      sslSupportMethod: "sni-only",
      minimumProtocolVersion: "TLSv1.2_2021",
    },
    origins: [
      {
        id: "site",
        domainName: bucket.bucketRegionalDomainName,
        originAccessControlId: access.originAccessControlId,
        s3Origin: true,
      },
    ],
    defaultCacheBehavior: {
      ...behavior,
      responseHeadersPolicyId: headers.responseHeadersPolicyId,
      functionAssociations: [{ eventType: "viewer-request", functionArn: rewrite.functionArn }],
    },
    orderedCacheBehaviors: [
      {
        ...behavior,
        pathPattern: "/playground-types/*sandbox.html",
        responseHeadersPolicyId: sandbox.responseHeadersPolicyId,
      },
    ],
    customErrorResponses: [403, 404].map((ErrorCode) => ({
      ErrorCode,
      ResponseCode: "404",
      ResponsePagePath: "/404.html",
      ErrorCachingMinTTL: 0,
    })),
  })

  // A binding lets the bucket exist before the distribution and apply its
  // policy only once CloudFront has returned the specific distribution ARN.
  yield* bucket.bind("ReadPolicy", {
    policyStatements: [
      {
        Effect: "Allow",
        Principal: { Service: "cloudfront.amazonaws.com" },
        Action: ["s3:GetObject"],
        Resource: Output.interpolate`${bucket.bucketArn}/*`,
        Condition: { StringEquals: { "AWS:SourceArn": distribution.distributionArn } },
      },
    ],
  })

  const upload = Alchemy.Action(
    "PublishSite",
    Effect.fn("Site.upload")(function* (input: {
      bucket: string
      owner: string
      distribution: string
      version: string
    }) {
      yield* publish(release, (object) =>
        putObject({ Bucket: input.bucket, ExpectedBucketOwner: input.owner, ...object }),
      )
      // CloudFront deduplicates CallerReference even across rollbacks. Give a
      // fresh publication its own token, persisted by Alchemy for invalidation retries.
      return input.version + "-" + randomUUID()
    }),
  )
  const published = yield* upload({
    bucket: bucket.bucketName,
    owner: bucket.accountId,
    distribution: distribution.distributionId,
    version: release.version,
  })
  const invalidation = yield* AWS.CloudFront.Invalidation("Invalidate", {
    distributionId: distribution.distributionId,
    paths: ["/*"],
    version: published,
    wait: true,
  })

  const aliasTarget = {
    dnsName: distribution.domainName,
    hostedZoneId: distribution.hostedZoneId,
    evaluateTargetHealth: false,
  }
  if (!target.prepare && Option.isSome(target.hostedZoneId)) {
    // Do not publish a DNS record until all documents are available.
    const dnsName = Output.map(
      Output.all(distribution.domainName, invalidation.invalidationId),
      ([name]) => name,
    )
    for (const type of ["A", "AAAA"] as const) {
      yield* AWS.Route53.Record("Alias" + type, {
        hostedZoneId: target.hostedZoneId.value,
        name: domain,
        type,
        aliasTarget: { ...aliasTarget, dnsName },
      })
    }
  }
  return {
    domain,
    aliasTarget,
    bucket: bucket.bucketName,
    distributionId: distribution.distributionId,
    invalidationId: invalidation.invalidationId,
  }
})
