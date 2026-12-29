export type RuleSeverity = "off" | "warn" | "error"

export type RuleName =
  | "motive/chart-group-order"
  | "motive/state-topology-order"
  | "motive/component-definition-form"
  | "motive/state-class-tag-identity"
  | "motive/no-root-region-suffix"
  | "motive/no-redundant-readonly-statics"
  | "motive/no-unsourced-listeners"
  | "motive/no-shadowed-handlers"
  | "motive/no-unconditional-self-loops"

export type RuleConfiguration = Partial<Readonly<Record<RuleName, RuleSeverity>>>

/** Ordinary Oxlint configuration. Consumers can override each rule independently. */
export interface Config {
  readonly jsPlugins: ReadonlyArray<string>
  readonly rules: RuleConfiguration
}

const jsPlugins = ["@radiantops/motive-lint/oxlint"]

export const recommended: Config = {
  jsPlugins,
  rules: {
    "motive/component-definition-form": "error",
    "motive/state-class-tag-identity": "error",
    "motive/no-redundant-readonly-statics": "error",
  },
}

export const application: Config = {
  jsPlugins,
  rules: {
    ...recommended.rules,
    "motive/chart-group-order": "error",
    "motive/state-topology-order": "error",
    "motive/no-root-region-suffix": "error",
  },
}

export const migration: Config = {
  jsPlugins,
  rules: {
    "motive/chart-group-order": "warn",
    "motive/state-topology-order": "warn",
    "motive/component-definition-form": "warn",
    "motive/state-class-tag-identity": "warn",
    "motive/no-root-region-suffix": "warn",
    "motive/no-redundant-readonly-statics": "warn",
  },
}
