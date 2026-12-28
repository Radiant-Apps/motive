import { expect, expectTypeOf, it } from "vitest"
import {
  application,
  migration,
  recommended,
  type Config,
  type RuleConfiguration,
  type RuleName,
  type RuleSeverity,
} from "../src/config.js"
import * as Lint from "../src/index.js"

const names: ReadonlyArray<RuleName> = [
  "motive/chart-group-order",
  "motive/state-topology-order",
  "motive/component-definition-form",
  "motive/state-class-tag-identity",
  "motive/no-root-region-suffix",
  "motive/no-redundant-readonly-statics",
]

it("exposes the original config types and the same presets from the package root", () => {
  expectTypeOf<Lint.MotiveLintConfig>().toEqualTypeOf<Config>()
  expectTypeOf<Lint.MotiveLintRuleName>().toEqualTypeOf<RuleName>()
  expectTypeOf<Lint.MotiveLintRuleConfiguration>().toEqualTypeOf<RuleConfiguration>()
  expectTypeOf<Lint.MotiveLintRuleSeverity>().toEqualTypeOf<RuleSeverity>()
  expectTypeOf<RuleSeverity>().toEqualTypeOf<"off" | "warn" | "error">()
  expect(Lint.recommended).toBe(recommended)
  expect(Lint.application).toBe(application)
  expect(Lint.migration).toBe(migration)
})

it("enables only component form, class identity and redundant statics by default", () => {
  expect(recommended).toEqual({
    jsPlugins: ["@radiantops/motive-lint/oxlint"],
    rules: {
      "motive/component-definition-form": "error",
      "motive/state-class-tag-identity": "error",
      "motive/no-redundant-readonly-statics": "error",
    },
  })
})

it("enables all six application rules as errors and all six migration rules as warnings", () => {
  expect(application).toEqual({
    jsPlugins: ["@radiantops/motive-lint/oxlint"],
    rules: Object.fromEntries(names.map((rule) => [rule, "error"])),
  })
  expect(migration).toEqual({
    jsPlugins: ["@radiantops/motive-lint/oxlint"],
    rules: Object.fromEntries(names.map((rule) => [rule, "warn"])),
  })
})

it("overrides topology independently of grouping", () => {
  const overrides: RuleConfiguration = { ...application.rules, "motive/state-topology-order": "off" }
  expect(overrides["motive/chart-group-order"]).toBe("error")
  expect(overrides["motive/state-topology-order"]).toBe("off")
  expect(application.rules["motive/state-topology-order"]).toBe("error")
})
