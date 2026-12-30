import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import { Effect } from "effect"
import { type Component, Router } from "effect/ui"
import { type Html, HtmlServer } from "effect/ui/html"
import { storageKey } from "../theme/preference.js"
import { SiteRoute, type SiteCatalog } from "../contracts.js"

const favicon =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="2 2 28 28"><style>.i{fill:#14151a}.a{fill:#1e4ed8}@media(prefers-color-scheme:dark){.i{fill:#f3f1eb}.a{fill:#5b87ff}}</style><path class="i" d="M2 28V4H10L16 10L22 4V4.3H23V13.7H22V14L16 20L10 14V28L6 24Z"/><path class="a" d="M22 4H30V24L26 28L22 24Z"/></svg>',
  )

/** Only sections and published lessons have their own documents. */
export function getStaticRoutes(catalog: SiteCatalog): readonly string[] {
  return [
    SiteRoute.Home.href(),
    SiteRoute.DocsIndex.href(),
    ...catalog.curriculum.map(({ id }) => SiteRoute.DocsSection.href({ params: { section: id } })),
    ...catalog.lessons.flatMap(({ id, sectionId, slug }) => {
      const canonical = SiteRoute.DocsLesson.href({ params: { section: sectionId, slug } })
      const original = "/docs/" + id
      return original === canonical ? [canonical] : [canonical, original]
    }),
    "/docs/events-and-transitions/raise",
    SiteRoute.Playground.href(),
    SiteRoute.Workbench.href(),
    "/404",
  ]
}

export interface DocumentOptions<P, M, Msg, Events> {
  readonly app: Component.Members<string, P, M, Msg, Events, Router.Services, Html.Elements, unknown>
  readonly props: Component.PropsInput<P, never, Router.Services>
  readonly route: string | SiteRoute
  readonly polarity?: ResolvedPolarity
  readonly assetBase?: string
  /** The name of each script, stylesheet and data file in this build, by the name without its hash. */
  readonly files?: Readonly<Record<string, string>>
  readonly origin?: string
  readonly title?: string
  readonly description?: string
  readonly extraCss?: string
  readonly machinePreloads?: readonly string[]
  readonly canonicalPath?: string
}

const defaultOrigin = "https://motive.radiantops.com"
const ogImageAlt =
  "Motive: Your TypeScript is the spec. Composable, durable state machines in TypeScript and Effect."

// This runs before styles or the module fetch. It must work even if a
// browser allows the page but refuses access to persistent preferences.
// Both servers pin a single script hash from the 404 page. Only the homepage
// supplies a mill URL, through markup rather than executable script text.
const prepaint = `(()=>{const root=document.documentElement;let theme
try{theme=localStorage.getItem("${storageKey}")}catch{}
if(theme!=="light"&&theme!=="dark")theme=typeof matchMedia==="function"&&matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"
root.dataset.motiveTheme=theme
root.style.colorScheme=theme
const url=root.dataset.mill
if(!url)return
try{
  const motion=matchMedia("(prefers-reduced-motion: reduce)")
  if(motion.matches)return
  const step=matchMedia("(pointer: coarse)").matches||innerWidth<620?0.24:innerHeight<620?0.16:0.12
  const worker=new Worker(url,{type:"module",name:"motive-mill"})
  const release=()=>{
    removeEventListener("pagehide",stop)
    motion.removeEventListener("change",stop)
    delete window.__motiveMill
  }
  const stop=()=>{release();worker.terminate()}
  const job=window.__motiveMill={worker,step,release}
  worker.onmessage=e=>{job.cut=e.data}
  worker.onerror=stop
  addEventListener("pagehide",stop)
  motion.addEventListener("change",stop)
  worker.postMessage({floor:0,step})
}catch{}
})()`

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

export function renderCrawlFiles(routes: readonly string[], origin = defaultOrigin) {
  const base = origin.replace(/\/$/u, "")
  const urls = routes
    .filter((path) => path !== "/404")
    .map((path) => "  <url><loc>" + escapeHtml(base + path) + "</loc></url>")
  return {
    robots: "User-agent: *\nAllow: /\n\nSitemap: " + base + "/sitemap.xml\n",
    sitemap: [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...urls,
      "</urlset>",
      "",
    ].join("\n"),
  }
}

export function renderSiteDocument<P, M, Msg, Events>({
  app,
  props,
  route,
  polarity = "light",
  assetBase = "/assets",
  files = {},
  origin = defaultOrigin,
  title,
  description,
  extraCss = "",
  machinePreloads = [],
  canonicalPath,
}: DocumentOptions<P, M, Msg, Events>) {
  const url = typeof route === "string" ? route : SiteRoute.print(route)
  const path = url.split("?", 1)[0] ?? "/"
  const base = escapeHtml(assetBase.replace(/\/$/, ""))
  const mill = path === "/" && files["mill-worker.js"]
  const startup = mill ? ` data-mill="${base}/${escapeHtml(mill)}"` : ""
  const preloads =
    path === "/"
      ? machinePreloads
          .map((name) => `<link rel="modulepreload" href="${base}/${escapeHtml(name)}">`)
          .join("\n")
      : ""
  const siteOrigin = origin.replace(/\/$/, "")
  const notFound = path === "/404" || (typeof route !== "string" && route._tag === "NotFound")
  const ogType = path.startsWith("/docs/") ? "article" : "website"
  return Effect.runPromise(
    HtmlServer.renderToHtml(app, props, { static: true }).pipe(
      Effect.provide(Router.static({ routes: SiteRoute, url })),
      Effect.map((page) => {
        if (page.failures.length || !page.html.trim())
          throw new Error("Could not render " + url + " " + JSON.stringify(page.failures))
        const state = HtmlServer.serializeState(page.state).replaceAll(">", "\\u003e")
        const lang = /\blang=/.test(page.htmlAttributes) ? "" : 'lang="en"'
        const renderedTitle = /<title\b[^>]*>([^<]*)<\/title>/u.exec(page.head)?.[1]
        const renderedDescription = /<meta\b[^>]*name="description"[^>]*content="([^"]*)"/u.exec(
          page.head,
        )?.[1]
        const fallbackTitle =
          renderedTitle !== undefined ? "" : "<title>" + escapeHtml(title ?? "Motive") + "</title>"
        const summary =
          description && renderedDescription === undefined
            ? '<meta name="description" content="' + escapeHtml(description) + '">'
            : ""
        const metaTitle =
          renderedTitle !== undefined
            ? renderedTitle.replaceAll('"', "&quot;")
            : escapeHtml(title ?? "Motive")
        const metaDescription = renderedDescription ?? (description ? escapeHtml(description) : "")
        const canonical = escapeHtml(siteOrigin + (canonicalPath ?? path))
        const image = escapeHtml(siteOrigin + assetBase.replace(/\/$/, "") + "/og-card.png")
        const imageAlt = escapeHtml(ogImageAlt)
        const social = [
          notFound
            ? '<meta name="robots" content="noindex">'
            : `<link rel="canonical" href="${canonical}">`,
          '<meta property="og:site_name" content="Motive">',
          `<meta property="og:type" content="${ogType}">`,
          `<meta property="og:title" content="${metaTitle}">`,
          metaDescription ? `<meta property="og:description" content="${metaDescription}">` : "",
          notFound ? "" : `<meta property="og:url" content="${canonical}">`,
          `<meta property="og:image" content="${image}">`,
          '<meta property="og:image:width" content="1200">',
          '<meta property="og:image:height" content="630">',
          '<meta property="og:image:type" content="image/png">',
          `<meta property="og:image:alt" content="${imageAlt}">`,
          '<meta name="twitter:card" content="summary_large_image">',
          `<meta name="twitter:title" content="${metaTitle}">`,
          metaDescription ? `<meta name="twitter:description" content="${metaDescription}">` : "",
          `<meta name="twitter:image" content="${image}">`,
          `<meta name="twitter:image:alt" content="${imageAlt}">`,
        ]
          .filter(Boolean)
          .join("\n")
        return `<!doctype html>
<html ${lang} ${page.htmlAttributes} data-motive-theme="${polarity}" data-asset-base="${base}"${startup} data-files="${escapeHtml(JSON.stringify(files))}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>${prepaint}</script>
<link rel="icon" type="image/svg+xml" href="${favicon}">
<link rel="apple-touch-icon" sizes="180x180" href="${base}/apple-touch-icon.png">
<link rel="preload" as="font" href="${base}/fonts/plus-jakarta-sans-var.woff2" type="font/woff2" crossorigin>
<link rel="preload" as="font" href="${base}/fonts/instrument-serif-italic.woff2" type="font/woff2" crossorigin>
<script type="module" src="${base}/${escapeHtml(files["site.js"] ?? "site.js")}"></script>
${preloads}
${fallbackTitle}${summary}${page.head}
${social}
<style>${extraCss.replace(/<\/style/gi, "<\\/style")}</style>
</head>
<body ${page.bodyAttributes}><div id="app">${page.html}</div>
<script type="application/json" id="state">${state}</script>
</body></html>`
      }),
    ),
  )
}
