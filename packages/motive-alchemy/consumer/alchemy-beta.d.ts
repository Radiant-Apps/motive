// @alchemy.run/aws 2.0.0-beta.88 emits two Distilled types with relative
// imports into its build checkout, both with and without a .ts extension.
// Re-export only those two symbols from the actual matching npm release.
declare module "*/submodules/distilled/packages/core/src/protocol-http.ts" {
  export { InvalidInput } from "@distilled.cloud/core/protocol-http"
}
declare module "*/submodules/distilled/packages/core/src/protocol-http" {
  export { InvalidInput } from "@distilled.cloud/core/protocol-http"
}
declare module "*/submodules/distilled/packages/core/src/sdk-error.ts" {
  export { SdkError } from "@distilled.cloud/core/sdk-error"
}
declare module "*/submodules/distilled/packages/core/src/sdk-error" {
  export { SdkError } from "@distilled.cloud/core/sdk-error"
}
