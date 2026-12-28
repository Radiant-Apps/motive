# Publishing the Motive site

From the workspace root, build the site and inspect the proposed resources and upload batches offline.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm --filter @radiantops/motive-site run build:site
pnpm run site:plan
node packages/motive-site/test/verify-upload.mjs
```

The offline plan uses empty in-memory state, an external certificate placeholder and no cloud reads. It cannot detect existing resources or drift. The build manifest pins each file's size and SHA-256 digest. Only listed files are uploaded. Keep earlier hashed objects available for open tabs.

## Production

Use an Alchemy AWS profile for the hosting account, with `AWS_REGION=us-east-1`. Set `MOTIVE_SITE_CERTIFICATE_ARN` to the issued ACM certificate in that account. Keep credentials outside the repository. The [stack](../alchemy.run.ts) uses the named `motive-site` AWS state store. Alchemy can provision DynamoDB, S3 overflow storage and a KMS key on first use, including during a connected plan.

Leave `MOTIVE_SITE_HOSTED_ZONE_ID` unset for externally managed DNS. The stack outputs the bucket, distribution ID, and CloudFront alias target including its hosted zone ID. Only set this variable for a public Route 53 zone in the hosting account where Alchemy should own both the A and AAAA records. Keep it set on subsequent deployments to avoid removing those records.

Review the connected plan before deploying. For the first migration, follow the cutover steps below **before running these commands**.

```sh
pnpm --filter @radiantops/motive-site exec alchemy plan --stage prod
pnpm --filter @radiantops/motive-site exec alchemy deploy --stage prod
```

## First cutover from CloudFormation

1. Freeze the old publisher. Keep the old distribution and its certificate enabled. Export `MOTIVE_SITE_PREPARE=true` and leave the hosted zone unset. Run the connected plan and deployment above. This creates a parallel distribution with the certificate and no alternate hostname.
2. Copy missing historical hashed assets and Playground directories from the old bucket, preserving metadata. Never overwrite the new release or copy unrelated files. Check clean routes, the 404 response, both CSPs, compressed assets, old asset URLs and the Playground on the new CloudFront hostname.
3. For two standard distributions in the hosting account, follow [AWS's live migration procedure](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/alternate-domain-names-move-options.html). Keep DNS pointing at the source. Use `update-domain-association` with the new distribution ID and current ETag. Wait for deployment and verify HTTPS at the production hostname.
4. Unset `MOTIVE_SITE_PREPARE` permanently. Reconcile the alias on the same Alchemy stage. Update both A and AAAA in the DNS account to the output target. Wait for propagation and verify IPv4 and IPv6 before retiring the old stack.
5. During the rollback window, keep the old origin current with any new immutable dependencies. To roll back, restore DNS to the old distribution if changed and move the hostname back with its current ETag. Suspend Alchemy deployments until the next cutover.
