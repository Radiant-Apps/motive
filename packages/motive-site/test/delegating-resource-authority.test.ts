// @vitest-environment happy-dom
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { admit, delegate, handbook, publicScope } from "../src/demos/delegatingAuthority/engine.js"
import { delegatingResourceAuthority } from "../src/lessons/wave2d/delegatingResourceAuthority.js"
import { sources } from "../src/lessons/wave2d/sources.js"
import { SiteApp } from "../src/pages/SiteApp.js"

const parent = { prefix: "acme/", max: 2, tier: "normal" } as const

it("keeps the Owner grant separate from the scope Middle proposes for Reader", () => {
  for (const scope of [parent, publicScope, { ...publicScope, prefix: "acme/public/faq/" }])
    expect(delegate(scope, "Valid")).toEqual({
      incoming: parent,
      scope,
      checks: [true, true, true],
      law: undefined,
    })
  for (const [patch, checks] of [
    [{ prefix: "other/" }, [false, true, true]],
    [{ max: 3 }, [true, false, true]],
    [{ tier: "urgent" }, [true, true, false]],
  ] as const)
    expect(delegate({ ...publicScope, ...patch }, "Valid")).toEqual({
      incoming: parent,
      checks,
      law: "ResourceScopeMustNarrow",
      scope: undefined,
    })
})

it("rejects an invalid incoming grant before attempting even a wide Reader scope", () => {
  for (const incoming of ["Dropped", "Malformed"] as const)
    expect(delegate({ ...publicScope, tier: "urgent" }, incoming)).toEqual({
      incoming: incoming === "Dropped" ? undefined : {},
      law: "ChildInputMustBeAttenuated",
      checks: undefined,
      scope: undefined,
    })
})

for (const closed of [true, false]) {
  it(
    "admits the handbook only while open and checks scope before availability (closed=" + closed + ")",
    () => {
      expect(admit(handbook, closed)).toMatchObject({
        open: !closed,
        scope: publicScope,
        checks: [true, true, true],
        status: "Running",
        entries: closed ? 0 : 1,
        calls: closed ? [] : [handbook.path],
        channel: closed ? "Read.Error" : "Read.Done",
        payload: closed ? { reason: "Closed" } : "Handbook",
      })
      for (const [patch, checks] of [
        [{ path: "acme/payroll.md" }, [false, true, true]],
        [{ path: "other/readme.md" }, [false, true, true]],
        [{ permits: 2 }, [true, false, true]],
        [{ serviceClass: "urgent" }, [true, true, false]],
      ] as const) {
        const request = { ...handbook, ...patch }
        expect(admit(request, closed)).toEqual({
          open: !closed,
          scope: publicScope,
          checks,
          status: "Running",
          entries: 0,
          calls: [],
          channel: "Read.Error",
          payload: {
            _tag: "ResourceUnavailable",
            resource: "DocumentStore",
            key: request.path,
            permits: request.permits,
            path: ["document"],
            reason: "Unauthorized",
          },
        })
      }
    },
  )
}

it("keeps bookmarked programs independent of the labs", () => {
  const { lesson, examples } = delegatingResourceAuthority
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(examples.map((e) => e.sourceCode)).toEqual([sources.scope01, sources.scope02, sources.scope03])
  for (const [i, example] of examples.entries()) {
    expect(example).toMatchObject({
      id: lesson.slug + "-0" + (i + 1),
      lessonId: lesson.id,
      lessonAnchor: "beat-" + (i + 1),
      mode: "browser",
      filename: lesson.slug + ".ts",
    })
    expect(example.chart).toBeDefined()
    expect(example.beatId).toBeUndefined()
  }
})

it("hydrates both live probes and updates arbitrary edits without replacing the fields", async () => {
  const props = {
    catalog: createSiteCatalog(),
    initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/" + delegatingResourceAuthority.lesson.id)),
  }
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))
  const host = document.createElement("div")
  const scope = Scope.makeUnsafe()
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  host.append(document.createRange().createContextualFragment(page.html))
  document.body.append(host)
  for (const id of ["scope-boundary", "beat-1", "beat-2", "beat-3"])
    expect(host.querySelectorAll("#" + id)).toHaveLength(1)
  const prefix = host.querySelector<HTMLInputElement>('input[name="prefix"]')!
  const path = host.querySelector<HTMLInputElement>('input[name="path"]')!
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  const edit = (input: HTMLInputElement, value: string) => {
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  const chain = host.querySelector("[data-explorable=delegation]")!
  const claim = host.querySelector("[data-explorable=admission]")!
  edit(prefix, "acme/private/")
  await expect.poll(() => chain.querySelector(".da-chain")?.textContent).toContain("acme/private/")
  edit(prefix, "acme2/")
  await expect.poll(() => chain.textContent).toContain("ResourceScopeMustNarrow")
  chain.querySelector<HTMLButtonElement>('[data-command="Dropped"]')!.click()
  await expect.poll(() => chain.textContent).toContain("ChildInputMustBeAttenuated")
  expect(chain.querySelectorAll("dd[data-pass]")).toHaveLength(0)
  expect(prefix.closest("fieldset")?.disabled).toBe(true)
  chain.querySelector<HTMLButtonElement>('[data-command="Malformed"]')!.click()
  await expect.poll(() => chain.textContent).toContain("{} fails the Limit schema")
  expect(prefix.closest("fieldset")?.disabled).toBe(true)
  chain.querySelector<HTMLButtonElement>('[data-command="Valid"]')!.click()
  await expect.poll(() => prefix.closest("fieldset")?.disabled).toBe(false)
  expect(prefix.value).toBe("acme2/")
  expect(chain.textContent).toContain("ResourceScopeMustNarrow")
  claim.querySelector<HTMLButtonElement>('[data-command="Closed"]')!.click()
  await expect
    .poll(() => claim.querySelector('[role="status"]')?.textContent)
    .toContain("Read.Error · Closed")
  edit(path, "acme/private/salary.md")
  await expect.poll(() => claim.textContent).toContain("Unauthorized")
  expect(claim.querySelector('[role="status"]')?.textContent).toContain(path.value)
  expect(host.contains(prefix) && host.contains(path)).toBe(true)
})
