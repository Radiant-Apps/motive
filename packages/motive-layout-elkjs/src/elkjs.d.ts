// In a web worker this module installs the dispatcher. Its CommonJS export
// exposes the same dispatcher to the tests without loading elk-api.d.ts.
declare module "elkjs/lib/elk-worker.min.js" {
  export class Worker {
    onmessage: (event: { readonly data: unknown }) => void
    readonly dispatcher: { saveDispatch(event: { readonly data: unknown }): void }
    postMessage(message: unknown): void
  }
}
