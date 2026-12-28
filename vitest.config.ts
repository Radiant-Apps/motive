import { defineConfig } from "vitest/config"
import { fileURLToPath } from "node:url"

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@radiantops\/motive-rpc\/http$/,
        replacement: fileURLToPath(new URL("./packages/motive-rpc/src/http.ts", import.meta.url)),
      },
      {
        find: /^@radiantops\/motive-ui-effect\/testing$/,
        replacement: fileURLToPath(new URL("./packages/motive-ui-effect/src/testing.ts", import.meta.url)),
      },
      {
        find: /^@radiantops\/motive-ui\/([^/]+)$/,
        replacement: fileURLToPath(new URL("./packages/motive-ui/src/$1.ts", import.meta.url)),
      },
      {
        find: /^@radiantops\/motive-layout-elkjs\/LayoutElkjs$/,
        replacement: fileURLToPath(
          new URL("./packages/motive-layout-elkjs/src/LayoutElkjs.ts", import.meta.url),
        ),
      },
      {
        find: /^@radiantops\/motive-lint\/([^/]+)$/,
        replacement: fileURLToPath(new URL("./packages/motive-lint/src/$1.ts", import.meta.url)),
      },
      {
        find: /^@radiantops\/motive-workbench\/([^/]+)$/,
        replacement: fileURLToPath(new URL("./packages/motive-workbench/src/$1.ts", import.meta.url)),
      },
      {
        find: /^@radiantops\/motive-alchemy\/([^/]+)$/,
        replacement: fileURLToPath(new URL("./packages/motive-alchemy/src/$1.ts", import.meta.url)),
      },
      {
        find: /^@radiantops\/motive-alchemy$/,
        replacement: fileURLToPath(new URL("./packages/motive-alchemy/src/index.ts", import.meta.url)),
      },
      {
        find: /^@radiantops\/motive-site\/([^/]+)$/,
        replacement: fileURLToPath(new URL("./packages/motive-site/src/$1.ts", import.meta.url)),
      },
      ...[
        "motive-storage",
        "motive-cluster",
        "motive-rpc",
        "motive-ui-effect",
        "motive-browser",
        "motive-ui",
        "motive-layout-elkjs",
        "motive-lint",
        "motive-workbench",
        "motive-site",
      ].map((name) => ({
        find: new RegExp("^@radiantops/" + name + "$"),
        replacement: fileURLToPath(new URL("./packages/" + name + "/src/index.ts", import.meta.url)),
      })),
      ...["motive-storage", "motive-browser", "motive-cluster"].map((name) => ({
        find: new RegExp("^@radiantops/" + name + "/internal$"),
        replacement: fileURLToPath(new URL("./packages/" + name + "/src/internal.ts", import.meta.url)),
      })),
      ...["driver", "experimental", "internal", "index"].map((name) => ({
        find: name === "index" ? /^@radiantops\/motive$/ : new RegExp("^@radiantops/motive/" + name + "$"),
        replacement: fileURLToPath(new URL("./packages/motive/src/" + name + ".ts", import.meta.url)),
      })),
    ],
  },
  test: { include: ["packages/*/test/**/*.test.ts", "scripts/test/**/*.test.ts"], testTimeout: 30000 },
})
