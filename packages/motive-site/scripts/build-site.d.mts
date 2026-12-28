export function bundleBrowser(input: Readonly<Record<string, string>>): Promise<Map<string, string>>
export interface Asset {
  readonly file: string
  readonly bytes: number
}
export function buildSite(options?: { readonly outDir?: string }): Promise<{
  readonly rootDir: string
  readonly manifest: {
    readonly searchRecords: number
    readonly declarations: number
    readonly typeChunks: number
    /** The name of each script, stylesheet and data file in this build, by the name without its hash. */
    readonly files: Readonly<Record<string, string>>
    readonly routes: readonly string[]
    readonly assets: readonly Asset[]
    readonly pages: readonly (Asset & { readonly path: string })[]
  }
}>
