import { Schema } from "effect"

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)))

// A page can stay open across a release, and must not get a script or data of another build. So the build puts
// a hash of the content in each name, and each page lists the names of its own build.
function named(name: string): string {
  const files = typeof document === "undefined" ? undefined : document.documentElement.dataset.files
  return files ? (decode(files)[name] ?? name) : name
}

/** The address of a script, a stylesheet or data of the page's own build. */
export function assetFile(name: string, assetBase?: string): string {
  const base =
    assetBase ?? (typeof document === "undefined" ? undefined : document.documentElement.dataset.assetBase)
  return (base ?? "/assets").replace(/\/+$/u, "") + "/" + named(name)
}

/** The address of what the playground's editor and simulator load. These files share one directory. */
export function playgroundFile(name: string): string {
  return "/" + named("playground-types") + "/" + name
}
