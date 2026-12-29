# @radiantops/motive-lint

Checks that Motive state machines are written in one consistent style, as an Oxlint plugin and as the `motive-lint` command. The rules cover order and naming only; TypeScript checks reads, targets, and payloads, and `Statechart.make` validates the whole graph at closure.

## With Oxlint

```sh
pnpm add -D @radiantops/motive-lint effect@~4.2.1 oxlint
```

Add the plugin and the rules you want to `.oxlintrc.json`. These three are the `recommended` preset.

```json
{
  "jsPlugins": ["@radiantops/motive-lint/oxlint"],
  "rules": {
    "motive/component-definition-form": "error",
    "motive/state-class-tag-identity": "error",
    "motive/no-redundant-readonly-statics": "error"
  }
}
```

| Code | Rule                                   | Asks for                                                                                          | Presets                      |
| ---- | -------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------- |
| CS1  | `motive/chart-group-order`             | Events and schemas, then activities, timers and resources, then states, then `Statechart.make`    | `application`                |
| CS2  | `motive/state-topology-order`          | A parent declared before its children, in the order it lists them                                 | `application`                |
| CS3  | `motive/component-definition-form`     | `Component.make` with a block that declares its root state and returns it by the component's name | `recommended`, `application` |
| CS4  | `motive/state-class-tag-identity`      | A class named after its tag, when that name is free. A state with a brand can keep its own name   | `recommended`, `application` |
| CS5  | `motive/no-root-region-suffix`         | State names and tags without a trailing `Root` or `Region`                                        | `application`                |
| CS6  | `motive/no-redundant-readonly-statics` | `static states`, `rules` and `default` without `readonly`                                         | `recommended`, `application` |

`@radiantops/motive-lint/config` exports the presets as objects. `migration` contains all six rules as warnings. Oxlint can autofix only CS6. The rules recognize `State`, `Component` and the other Motive names as written, and skip a state machine that imports them under an alias.

## With the command

```sh
pnpm exec motive-lint src/charts
pnpm exec motive-lint src/charts/*.ts
```

The command always applies all six rules. Use Oxlint to choose them. Without arguments it checks `src`, `test`, `tests` and `examples` in the current project and in each folder of `packages` and `apps`, and also `scripts`. It skips `node_modules` and does not follow symbolic links. Name a linked file to check it.

| Exit code | Meaning                                                   |
| --------- | --------------------------------------------------------- |
| 0         | Every file was read and no rule reported anything         |
| 1         | A rule reported something, or a file could not be parsed  |
| 2         | No source files were found, or the options do not combine |

`--fix` preserves exported names and saved tags by default (`sourceFixAuthority`). A private class named `Foo` with the tag `Bar` can become `Bar` when that name is available.

Add `--allow-api-changes` to rename exported classes too. It also updates every use in the files it read: the files you name and the ones it finds in the directories above. It cannot see other consumers, so name them as well, and typecheck the project afterwards.

```sh
pnpm exec motive-lint --fix --allow-api-changes src/charts/ticket.ts e2e/ticket.ts
```

Add `--allow-identity-changes` to change state tags. For example, removing `Root` from an exported `DeskRoot` class and its matching tag needs both flags (`migrationFixAuthority`). The command prints an `identity migration` line for each changed tag. The same manifest is available as `fixChartStyle(...).identityChanges`. Stored checkpoints still need a separate migration.

Nothing is rewritten while any file it reads does not parse, or if the result would not. A long chain of renames, where each one frees the name for the next, can need another run.

`effect` is a peer dependency. This release accepts 4.2.1 and later 4.2 releases.
