import { application, migration, recommended, type RuleName } from "@radiantops/motive-lint/config"

export const presets = { recommended, application, migration }
export const rules = {
  CS1: "motive/chart-group-order",
  CS2: "motive/state-topology-order",
  CS3: "motive/component-definition-form",
  CS4: "motive/state-class-tag-identity",
  CS5: "motive/no-root-region-suffix",
  CS6: "motive/no-redundant-readonly-statics",
} as const satisfies Record<string, RuleName>

export function severity(code: keyof typeof rules, preset: keyof typeof presets) {
  return presets[preset].rules[rules[code]] ?? "off"
}
