import { playgroundSummary } from "../playground/PlaygroundExamples.js"
import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import { Effect, Layer, Option, Predicate, Queue, Schema, Stream } from "effect"
import { Command, Component, Head, Router, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { CommandPalette, workbenchLabels } from "../components/CommandPalette.js"
import { PlaygroundPage } from "../playground/PlaygroundPage.js"
import { DocsSidebar, lessonHref } from "../components/DocsSidebar.js"
import { Footer } from "../components/Footer.js"
import { Header } from "../components/Header.js"
import type { SiteView } from "../components/Html.js"
import {
  SiteRoute,
  type SiteCatalog,
  type WorkbenchScenarioId,
  type WorkbenchSlotRenderer,
} from "../contracts.js"
import { savedTheme, storageKey } from "../theme/preference.js"
import { routerService } from "../router.js"
import { siteThemeColor } from "../theme/index.js"
import { plainText } from "../search/index.js"
import { lessonId } from "../lessons/curriculum.js"
import { DocsPage, DocsIndex } from "./DocsPage.js"
import { thesis } from "../components/MarbleMachine.js"
import { HomePage } from "./HomePage.js"
import { NotFoundPage } from "./NotFoundPage.js"
import { siteEditorialStyles } from "../styles/siteStyles.js"
export { siteShellStyles, siteStyles } from "../styles/siteStyles.js"

export interface PlaygroundSlotProps {
  readonly exampleId?: string
  readonly polarity: ResolvedPolarity
  readonly mounted: boolean
}
export type PlaygroundSlotRenderer = (props: PlaygroundSlotProps) => View.Content<never>

export interface SiteAppProps {
  readonly catalog: SiteCatalog
  readonly initialRoute: SiteRoute
  readonly loader?: (route: SiteRoute) => (() => Promise<void>) | undefined
  readonly initialPolarity?: ResolvedPolarity
  readonly renderWorkbench?: WorkbenchSlotRenderer
  readonly renderPlayground?: PlaygroundSlotRenderer
  readonly assetBase?: string
  readonly workbenchOwnsBar?: boolean
}

const Polarity = Schema.Literals(["light", "dark"])
const Model = Schema.Struct({
  route: SiteRoute,
  polarity: Polarity,
  followsSystem: Schema.Boolean,
  mounted: Schema.Boolean,
  standalone: Schema.Boolean,
  search: Schema.Boolean,
  loading: Schema.Literals(["idle", "pending", "failed"]),
})
type Model = typeof Model.Type

const Ready = Schema.TaggedStruct("Ready", {
  standalone: Schema.Boolean,
  preference: Schema.NullOr(Polarity),
  system: Schema.NullOr(Polarity),
})
const SystemPolarity = Schema.TaggedStruct("SystemPolarity", { polarity: Polarity })
const StoragePolarity = Schema.TaggedStruct("StoragePolarity", {
  polarity: Polarity,
  followsSystem: Schema.Boolean,
})
const Located = Schema.TaggedStruct("Located", { route: SiteRoute })
const Loaded = Schema.TaggedStruct("Loaded", { route: SiteRoute, failed: Schema.Boolean })
class LoadPage extends Command.Service<LoadPage>()("@radiantops/motive-site/LoadPage", {
  args: { route: SiteRoute },
  mode: "switch",
  success: Loaded,
}) {}
const Complete = Schema.TaggedStruct("Complete", {})
const Action = Schema.Union([
  Ready,
  SystemPolarity,
  StoragePolarity,
  Located,
  Loaded,
  Complete,
  Schema.TaggedStruct("Search", { open: Schema.Boolean }),
  Schema.TaggedStruct("Toggle", {}),
  Schema.TaggedStruct("Navigate", { route: SiteRoute, hash: Schema.optionalKey(Schema.String) }),
])
type Action = typeof Action.Type

class Observe extends Command.Service<Observe>()("@radiantops/motive-site/Observe", {
  args: {},
  stream: true,
  success: Schema.Union([Ready, SystemPolarity, StoragePolarity]),
}) {}
class Navigate extends Command.Service<Navigate>()("@radiantops/motive-site/Navigate", {
  args: { route: SiteRoute, hash: Schema.String },
  success: Schema.Union([Located, Complete]),
}) {}
class SetTheme extends Command.Service<SetTheme>()("@radiantops/motive-site/SetTheme", {
  args: { polarity: Polarity, persist: Schema.Boolean },
  success: Complete,
}) {}
function systemPolarity(): ResolvedPolarity | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

const theme = SetTheme.toLayer(({ polarity, persist }) =>
  Effect.sync(() => {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.polarity = polarity
      document.documentElement.dataset.motiveTheme = polarity
      document.documentElement.style.colorScheme = polarity
      if (persist) {
        try {
          window.localStorage.setItem(storageKey, polarity)
        } catch {
          // The visit still keeps its chosen theme.
        }
      }
    }
    return Complete.make({})
  }),
)

const themeChanges = Stream.callback<typeof SystemPolarity.Type | typeof StoragePolarity.Type>((queue) => {
  if (typeof window === "undefined") return Effect.void
  const media =
    typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null
  const system = () => (media?.matches ? "dark" : "light")
  const onMedia = () => {
    Queue.offerUnsafe(queue, SystemPolarity.make({ polarity: system() }))
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== storageKey && event.key !== null) return
    const value = event.key === null ? null : event.newValue
    const preference = value === "light" || value === "dark" ? value : null
    Queue.offerUnsafe(
      queue,
      StoragePolarity.make({
        polarity: preference ?? system(),
        followsSystem: preference === null,
      }),
    )
  }
  return Effect.acquireRelease(
    Effect.sync(() => {
      media?.addEventListener("change", onMedia)
      window.addEventListener("storage", onStorage)
    }),
    () =>
      Effect.sync(() => {
        media?.removeEventListener("change", onMedia)
        window.removeEventListener("storage", onStorage)
      }),
  )
})

const observe = Observe.toLayer(
  Effect.gen(function* () {
    const router = yield* Effect.serviceOption(routerService)
    return () =>
      Stream.concat(
        Stream.sync(() =>
          Ready.make({
            standalone: Option.isNone(router),
            preference: savedTheme(),
            system: systemPolarity(),
          }),
        ),
        themeChanges,
      )
  }),
)

const navigate = Navigate.toLayer(
  Effect.gen(function* () {
    const router = yield* Effect.serviceOption(routerService)
    return ({ route, hash }) => {
      if (Option.isSome(router)) {
        const destination = hash
          ? router.value.navigate(SiteRoute.print(route) + hash)
          : router.value.push(route)
        return Effect.as(destination, Complete.make({}))
      }
      // A standalone mount has no history service to settle anchor scroll.
      return Effect.sync(() => {
        if (hash && typeof window !== "undefined") {
          const id = hash.slice(1)
          window.requestAnimationFrame(() =>
            document.getElementById(decodeURIComponent(id))?.scrollIntoView(),
          )
        }
        return Located.make({ route })
      })
    }
  }),
)

function services(props: SiteAppProps) {
  const load = LoadPage.toLayer(({ route }) =>
    Effect.tryPromise(async () => {
      await props.loader?.(route)?.()
    }).pipe(
      Effect.match({
        onFailure: () => Loaded.make({ route, failed: true }),
        onSuccess: () => Loaded.make({ route, failed: false }),
      }),
    ),
  )
  // Forward the host Router for the subscription. Standalone renders have
  // only a static location and receive navigation directly from Navigate.
  const location = Layer.unwrap(
    Effect.map(Effect.serviceOption(routerService), (router) =>
      Option.isSome(router)
        ? Layer.succeed(routerService, router.value)
        : Router.static({ routes: SiteRoute, url: SiteRoute.print(props.initialRoute) }),
    ),
  )
  return Layer.mergeAll(load, observe, navigate, theme, location)
}

type DocumentationRoute = Extract<SiteRoute, { _tag: "DocsSection" | "DocsLesson" }>

function documentation(catalog: SiteCatalog, route: DocumentationRoute) {
  const section = catalog.curriculum.find(({ id }) => id === route.params.section)
  if (!section) return
  const id = route._tag === "DocsSection" ? section.landing : lessonId(route.params)
  const lesson = catalog.getLesson(id)
  if (route._tag === "DocsLesson" && !lesson) return
  return { section, lesson }
}

const missingPage = {
  title: "Not Found · Motive",
  description: "Start with the docs, edit an example in the Playground, or open the Workbench.",
}

function metadata({ route }: Model, catalog: SiteCatalog) {
  switch (route._tag) {
    case "Home":
      return { title: "Motive · Durable TypeScript state machines for Effect", description: thesis }
    case "Playground": {
      const example = route.search.example && catalog.getPlaygroundExample(route.search.example)
      return example
        ? { title: example.title + " · Motive Playground", description: playgroundSummary(example) }
        : {
            title: "Playground · Motive",
            description: "Edit, typecheck, and run Motive state machine examples in the browser.",
          }
    }
    case "DocsIndex":
      return {
        title: "Motive Docs",
        description: "Interactive TypeScript state machine guides and API reference for Motive 0.1.3.",
      }
    case "DocsSection":
    case "DocsLesson": {
      const doc = documentation(catalog, route)
      if (!doc) return missingPage
      const { lesson, section } = doc
      return {
        title: (lesson?.title ?? section.title) + " · Motive Docs",
        description: lesson ? plainText(lesson.deck) : "Motive guides for " + section.title + ".",
      }
    }
    case "Workbench":
      return {
        title: "Workbench · Motive",
        description: "Inspect a live state machine, scrub its history, and fork simulations from any step.",
      }
    case "NotFound":
      return missingPage
  }
}

// BrowserRouter owns ordinary anchors when provided. Standalone mounts have
// no history service. Intercept only local, unmodified links in this root.
const host = "motive-site-app"
const navigationEvent = "motive-navigate"
function installHost() {
  if (typeof customElements === "undefined" || customElements.get(host)) return
  customElements.define(
    host,
    class extends HTMLElement {
      standalone = false
      constructor() {
        super()
        this.addEventListener("click", (event) => {
          if (
            !this.standalone ||
            event.defaultPrevented ||
            !event.cancelable ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          )
            return
          const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null
          if (!(anchor instanceof HTMLAnchorElement) || anchor.target || anchor.hasAttribute("download"))
            return
          const href = anchor.getAttribute("href")
          if (!href?.startsWith("/") || href.startsWith("//")) return
          const route = SiteRoute.parse(href)
          if (Option.isNone(route)) return
          event.preventDefault()
          this.dispatchEvent(new CustomEvent(navigationEvent, { bubbles: true, detail: route.value }))
        })
      }
    },
  )
}

function workbench(
  h: SiteView<Action>,
  scenario: WorkbenchScenarioId,
  polarity: ResolvedPolarity,
  render: WorkbenchSlotRenderer | undefined,
  ownsBar: boolean,
): View.Content<Action> {
  const route = (next: WorkbenchScenarioId) => SiteRoute.Workbench({ search: { scenario: next } })
  const onScenarioChange = (next: WorkbenchScenarioId) => {
    if (typeof document !== "undefined")
      document
        .getElementById(h.id("site"))
        ?.dispatchEvent(new CustomEvent(navigationEvent, { bubbles: true, detail: route(next) }))
  }
  return h.main
    .class("ms-workbench")
    .attr("data-workbench-scenario", scenario)
    .children(
      h.h1.class("ms-sr-only").children("Workbench"),
      !(render && ownsBar) &&
        h.div
          .class("ms-workbench-bar")
          .attrs({ role: "group", "aria-label": "Workbench scenario" })
          .children(
            h.strong("Scenario"),
            (["incident", "ticket", "desk", "send"] as const).map((id) =>
              h.button
                .key(id)
                .attrs({
                  type: "button",
                  "data-scenario": id,
                  "aria-pressed": scenario === id ? "true" : "false",
                })
                .on("click", { _tag: "Navigate", route: route(id) })
                .children(workbenchLabels[id]),
            ),
          ),
      render && h.h2.class("ms-sr-only").children(workbenchLabels[scenario]),
      h.div.class("ms-workbench-frame").children(
        render
          ? render({ scenario, polarity, onScenarioChange })
          : h.section
              .class("ms-workbench-fallback")
              .attr("role", "status")
              .children(
                h.span.class("ms-eyebrow").children("Workbench"),
                h.h2(workbenchLabels[scenario]),
                h.p(
                  "No live Workbench is attached to this preview. Open the Playground to explore the charts instead.",
                ),
                h.a
                  .class("ms-button")
                  .attr("href", SiteRoute.Playground.href({ search: { example: "ticket" } }))
                  .children("Open Playground →"),
              ),
      ),
    )
}

function page(
  h: SiteView<Action>,
  model: Model,
  { catalog, renderWorkbench, workbenchOwnsBar, renderPlayground }: SiteAppProps,
) {
  const { route } = model
  if (model.loading !== "idle")
    return h.main
      .class("ms-curriculum")
      .children(
        model.loading === "pending"
          ? h.p.attr("role", "status").children("Loading…")
          : h.p
              .attr("role", "alert")
              .children(
                "Could not load this page. ",
                h.button.attr("type", "button").on("click", Located.make({ route })).children("Retry"),
              ),
      )
  switch (route._tag) {
    case "Home":
      return HomePage(h)
    case "Playground": {
      const exampleId = route.search.example
      if (renderPlayground)
        return renderPlayground({
          ...(exampleId === undefined ? {} : { exampleId }),
          polarity: model.polarity,
          mounted: model.mounted,
        })
      return PlaygroundPage(h, { catalog, exampleId, polarity: model.polarity, mounted: model.mounted })
    }
    case "DocsIndex":
    case "DocsSection":
    case "DocsLesson": {
      const doc = route._tag === "DocsIndex" ? undefined : documentation(catalog, route)
      const path = SiteRoute.printPath(route)
      if (!doc && route._tag !== "DocsIndex") return NotFoundPage(h, path)
      const lesson = doc?.lesson
      const steps = lesson?.beats.map(({ id, title }) => ({ id, heading: title })) ?? []
      const sections = lesson?.proseSections.filter((section) => section.heading) ?? []
      const nav = {
        catalog,
        activePath: lesson ? lessonHref(lesson.sectionId, lesson.slug) : path,
        outline:
          lesson && catalog.lessonView.proseLeads(lesson)
            ? [...sections, ...steps]
            : [...steps, ...sections],
      }
      const slots = {
        catalog,
        sidebar: DocsSidebar(h, nav),
        mobileSidebar: DocsSidebar(h, { ...nav, variant: "mobile" }),
      }
      if (doc && lesson)
        return DocsPage(h, { ...slots, section: doc.section, lesson, polarity: model.polarity })
      return DocsIndex(h, { ...slots, ...(doc && { section: doc.section }) })
    }
    case "Workbench":
      return workbench(
        h,
        route.search.scenario ?? "incident",
        model.polarity,
        renderWorkbench,
        workbenchOwnsBar === true,
      )
    case "NotFound":
      return NotFoundPage(h, "/" + route.params["*"])
  }
}

const isRoute = Schema.is(SiteRoute)
export const SiteApp = Component.provide(
  Html.component({
    name: "MotiveSite",
    props: Schema.declare<SiteAppProps>(
      (value): value is SiteAppProps =>
        Predicate.hasProperty(value, "catalog") &&
        Predicate.hasProperty(value, "initialRoute") &&
        isRoute(value.initialRoute),
    ),
    model: Model,
    message: Action,
    restore: false,
  }).make({
    init: ($) =>
      $.set({
        route: $.props.initialRoute,
        polarity: $.props.initialPolarity ?? "light",
        followsSystem: true,
        search: false,
        mounted: false,
        standalone: false,
        loading: "idle",
      }).run(Observe.make({})),
    subscriptions: ({ model }) =>
      model.mounted && !model.standalone
        ? [Router.subscription(SiteRoute, model.route, (route) => Located.make({ route }))]
        : [],
    update: ($, action) => {
      const { model, props } = $
      switch (action._tag) {
        case "Ready": {
          const preference = props.initialPolarity ?? action.preference
          const polarity = preference ?? action.system ?? model.polarity
          return $.set({
            ...model,
            mounted: true,
            standalone: action.standalone,
            polarity,
            followsSystem: preference === null,
          }).run(SetTheme.make({ polarity, persist: false }))
        }
        case "SystemPolarity":
        case "StoragePolarity": {
          if (action._tag === "SystemPolarity" && !model.followsSystem) return model
          const followsSystem = action._tag === "SystemPolarity" || action.followsSystem
          return $.set({ ...model, polarity: action.polarity, followsSystem }).run(
            SetTheme.make({ polarity: action.polarity, persist: false }),
          )
        }
        case "Toggle": {
          const polarity = model.polarity === "light" ? "dark" : "light"
          return $.set({ ...model, polarity, followsSystem: false }).run(
            SetTheme.make({ polarity, persist: true }),
          )
        }
        case "Complete":
          return model
        case "Search":
          return { ...model, search: action.open }
        case "Navigate":
          return $.set({ ...model, search: false }).run(
            Navigate.make({ route: action.route, hash: action.hash ?? "" }),
          )
        case "Loaded":
          if (SiteRoute.print(model.route) !== SiteRoute.print(action.route)) return model
          return { ...model, loading: action.failed ? ("failed" as const) : ("idle" as const) }
        case "Located": {
          const route = action.route
          if (model.loading !== "failed" && SiteRoute.print(model.route) === SiteRoute.print(route))
            return model
          const next = { ...model, route, search: false }
          return props.loader?.(route)
            ? $.set({ ...next, loading: "pending" }).run(LoadPage.make({ route }))
            : { ...next, loading: "idle" as const }
        }
      }
    },
    head: ({ model, props }) => {
      const { title, description } = metadata(model, props.catalog)
      return [
        Head.title(title),
        HtmlHead.lang("en"),
        HtmlHead.meta({ name: "description", content: description }),
        HtmlHead.meta({ name: "theme-color", content: siteThemeColor(model.polarity) }),
        { _tag: "HtmlData", name: "data-polarity", value: model.polarity } satisfies HtmlHead.Entry,
        ...(model.route._tag === "Workbench"
          ? [{ _tag: "HtmlData", name: "data-route", value: "workbench" } satisfies HtmlHead.Entry]
          : [HtmlHead.style(siteEditorialStyles)]),
      ]
    },
    view(h, model) {
      installHost()
      const onSearch = (): Action => ({ _tag: "Search", open: true })
      return h
        .el(host)
        .attrs({ id: h.id("site"), "data-motive-site": "", "data-polarity": model.polarity })
        .prop("standalone", model.standalone)
        .on(navigationEvent, (payload) =>
          Predicate.hasProperty(payload, "detail") && isRoute(payload.detail)
            ? { _tag: "Navigate", route: payload.detail }
            : undefined,
        )
        .children(
          Header(h, {
            route: model.route,
            polarity: model.polarity,
            onSearch,
            onToggleTheme: () => ({ _tag: "Toggle" }),
          }),
          page(h, model, h.props),
          model.route._tag !== "Workbench" && Footer(h),
          CommandPalette(h, {
            catalog: h.props.catalog,
            open: model.search,
            onOpen: onSearch,
            onClose: () => ({ _tag: "Search", open: false }),
            polarity: model.polarity,
            assetBase: h.props.assetBase ?? "/assets",
            onToggleTheme: () => ({ _tag: "Toggle" }),
            onNavigate: (route, hash = "") => ({ _tag: "Navigate", route, hash }),
          }),
        )
    },
  }),
  services,
)
