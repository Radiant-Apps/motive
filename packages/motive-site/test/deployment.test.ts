import * as Alchemy from "alchemy"
import * as Output from "alchemy/Output"
import { ConfigProvider, Effect, Option } from "effect"
import { runInNewContext } from "node:vm"
import { expect, it } from "vitest"
import stack from "../alchemy.run.ts"
import { offlinePlan } from "../deploy/plan.ts"
import { deploymentOptions } from "../deploy/site.ts"
import { domain } from "../deploy/release.ts"

const release = {
  version: "digest",
  themeHash: "hash",
  batches: { immutable: [], other: [], sandbox: [], pages: [] },
}
const external = { certificateArn: "external", prepare: false, hostedZoneId: Option.none<string>() }
const outputs = {
  SiteBucket: { bucketArn: "bucket-arn", bucketRegionalDomainName: "origin" },
  Access: { originAccessControlId: "access" },
  DirectoryIndex: { functionArn: "rewrite" },
  Cache: { cachePolicyId: "cache" },
  Headers: { responseHeadersPolicyId: "main" },
  SandboxHeaders: { responseHeadersPolicyId: "sandbox" },
  Distribution: {
    distributionArn: "source",
    distributionId: "dist",
    domainName: "target",
    hostedZoneId: "edge-zone",
  },
  PublishSite: "published",
  Invalidate: { invalidationId: "complete" },
}
const resolve = (input: unknown) =>
  Effect.runPromise(Output.evaluate(input, outputs).pipe(Effect.provide(Alchemy.inMemoryState())))

it("plans a private retained origin and a single distribution-scoped bucket policy", async () => {
  const { plan, compiled } = await Effect.runPromise(offlinePlan(release, external))
  expect(compiled.name).toBe(stack.stackName)
  expect(Object.keys(plan.resources)).toHaveLength(8)
  expect(compiled.resources.SiteBucket).toMatchObject({
    RemovalPolicy: "retain",
    Props: {
      objectOwnership: "BucketOwnerEnforced",
      publicAccessBlock: {
        blockPublicAcls: true,
        blockPublicPolicy: true,
        ignorePublicAcls: true,
        restrictPublicBuckets: true,
      },
    },
  })
  expect(compiled.resources.Access?.Props).toEqual({
    originType: "s3",
    signingBehavior: "always",
    signingProtocol: "sigv4",
  })
  expect(await resolve(compiled.bindings)).toEqual({
    SiteBucket: [
      {
        sid: "ReadPolicy",
        data: {
          policyStatements: [
            {
              Effect: "Allow",
              Principal: { Service: "cloudfront.amazonaws.com" },
              Action: ["s3:GetObject"],
              Resource: "bucket-arn/*",
              Condition: { StringEquals: { "AWS:SourceArn": "source" } },
            },
          ],
        },
      },
    ],
  })
  expect(plan.resources.Distribution?.downstream).toContain("PublishSite")
  expect(plan.actions.PublishSite?.downstream).toEqual(["Invalidate"])
  expect(await resolve(compiled.resources.Invalidate?.Props)).toEqual({
    distributionId: "dist",
    paths: ["/*"],
    version: "published",
    wait: true,
  })
  expect(await resolve(compiled.output)).toMatchObject({
    domain,
    aliasTarget: { dnsName: "target", hostedZoneId: "edge-zone", evaluateTargetHealth: false },
  })
})

it("resolves the viewer rewrite, cache, error pages and separate browser policies", async () => {
  const {
    compiled: { resources },
  } = await Effect.runPromise(offlinePlan(release, external))
  expect(resources.DirectoryIndex?.Props.runtime).toBe("cloudfront-js-2.0")
  const rewrite = (event: { request: { uri: string } }) =>
    runInNewContext(resources.DirectoryIndex?.Props.code + "\nhandler(event)", { event })
  for (const [uri, expected] of [
    ["/", "/index.html"],
    ["/docs", "/docs/index.html"],
    ["/docs/", "/docs/index.html"],
    ["/chunk.js", "/chunk.js"],
    ["/robots.txt", "/robots.txt"],
    ["/sitemap.xml", "/sitemap.xml"],
    ["/llms-full.txt", "/llms-full.txt"],
    ["/assets/og-card.png", "/assets/og-card.png"],
  ] as const) {
    expect(rewrite({ request: { uri } })).toEqual({ uri: expected })
  }
  expect(resources.Cache?.Props).toEqual({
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
  const common = {
    targetOriginId: "site",
    compress: true,
    viewerProtocolPolicy: "redirect-to-https",
    cachePolicyId: "cache",
  }
  expect(await resolve(resources.Distribution?.Props)).toEqual({
    enabled: true,
    isIpv6Enabled: true,
    aliases: [domain],
    viewerCertificate: {
      acmCertificateArn: "external",
      sslSupportMethod: "sni-only",
      minimumProtocolVersion: "TLSv1.2_2021",
    },
    origins: [{ id: "site", domainName: "origin", originAccessControlId: "access", s3Origin: true }],
    defaultCacheBehavior: {
      ...common,
      responseHeadersPolicyId: "main",
      functionAssociations: [{ eventType: "viewer-request", functionArn: "rewrite" }],
    },
    orderedCacheBehaviors: [
      { ...common, pathPattern: "/playground-types/*sandbox.html", responseHeadersPolicyId: "sandbox" },
    ],
    customErrorResponses: [403, 404].map((ErrorCode) => ({
      ErrorCode,
      ResponseCode: "404",
      ErrorCachingMinTTL: 0,
      ResponsePagePath: "/404.html",
    })),
  })
  for (const [id, frame, referrer, csp] of [
    [
      "Headers",
      "DENY",
      "strict-origin-when-cross-origin",
      "default-src 'none'; script-src 'self' 'sha256-hash'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self'; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    ],
    [
      "SandboxHeaders",
      "SAMEORIGIN",
      "no-referrer",
      "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
    ],
  ] as const) {
    expect(resources[id]?.Props.securityHeadersConfig).toEqual({
      ContentSecurityPolicy: { Override: true, ContentSecurityPolicy: csp },
      FrameOptions: { Override: true, FrameOption: frame },
      ReferrerPolicy: { Override: true, ReferrerPolicy: referrer },
      StrictTransportSecurity: {
        Override: true,
        AccessControlMaxAgeSec: 31536000,
        IncludeSubdomains: true,
      },
      ContentTypeOptions: { Override: true },
    })
  }
})

it("can prepare without claiming the hostname, then optionally publish both aliases after invalidation", async () => {
  const { compiled } = await Effect.runPromise(offlinePlan(release, { ...external, prepare: true }))
  expect(compiled.resources.Distribution?.Props).toMatchObject({
    aliases: [],
    viewerCertificate: { acmCertificateArn: "external" },
  })
  expect(compiled.resources.AliasA).toBeUndefined()
  const { plan, compiled: local } = await Effect.runPromise(
    offlinePlan(release, { ...external, hostedZoneId: Option.some("dns-zone") }),
  )
  for (const type of ["A", "AAAA"]) {
    expect(plan.resources.Invalidate?.downstream).toContain("Alias" + type)
    expect(await resolve(local.resources["Alias" + type]?.Props)).toEqual({
      hostedZoneId: "dns-zone",
      name: domain,
      type,
      aliasTarget: { hostedZoneId: "edge-zone", dnsName: "target", evaluateTargetHealth: false },
    })
  }
})

it("defaults to external DNS and refuses to claim DNS in preparation mode", async () => {
  const config = (values: Record<string, string>) =>
    Effect.runPromise(
      deploymentOptions.pipe(
        Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(values)),
      ),
    )
  expect(await config({})).toEqual({ hostedZoneId: Option.none(), prepare: false })
  expect(await config({ MOTIVE_SITE_HOSTED_ZONE_ID: "zone" })).toEqual({
    hostedZoneId: Option.some("zone"),
    prepare: false,
  })
  await expect(config({ MOTIVE_SITE_HOSTED_ZONE_ID: "zone", MOTIVE_SITE_PREPARE: "true" })).rejects.toThrow(
    /hosted zone/,
  )
})
