import { join, relative, resolve } from "node:path"
import { readdirSync } from "node:fs"
import assert from "node:assert/strict"
import { type Lane, compiler, config, directory, execute, json, read, root, write } from "./compiler.ts"

interface Expected {
  file: string
  code: number
  codes?: Partial<Record<Lane, number>>
  line: number
  col: number
  token: string
  tag: string
  contains: string[]
}
const expected: Expected[] = JSON.parse(read(join(root, "diagnostics/expected.json")))
export function compare(cwd: string, output: string, lane: Lane) {
  const files = readdirSync(join(cwd, "diagnostics"))
    .filter((f) => f.endsWith(".ts"))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  assert.deepEqual(
    files,
    [...new Set(expected.map((e) => e.file))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  )
  for (const file of files)
    assert.equal(expected.filter((e) => e.file === file).length, file === "refactor.ts" ? 5 : 1)
  assert(files.length >= 26)
  return checkDiagnostics(cwd, join(cwd, "diagnostics"), output, expected, lane)
}

export function checkDiagnostics(
  cwd: string,
  base: string,
  output: string,
  definitions: Expected[],
  lane: Lane,
) {
  const records = []
  const issues = []
  for (const line of output.replaceAll("\r", "").split("\n")) {
    const m = /^(.+?)\((\d+),(\d+)\): error TS(\d+): (.*)$/.exec(line)
    if (m)
      records.push({
        file: relative(base, resolve(cwd, m[1]!)),
        line: +m[2]!,
        col: +m[3]!,
        code: +m[4]!,
        message: m[5]!,
      })
    else if (/error TS\d+:/.test(line)) issues.push("unlocated " + line)
    else if (line.trim() && records.length) records.at(-1)!.message += "\n" + line
    else if (line.trim()) issues.push("unrecognized " + line)
  }
  const actual = records.slice()
  const matched = []
  for (const definition of definitions) {
    const e = { ...definition, code: definition.codes?.[lane] ?? definition.code }
    const at = actual.findIndex(
      (d) => d.file === e.file && d.code === e.code && d.line === e.line && d.col === e.col,
    )
    const label = `${e.file}:${e.line}:${e.col} TS${e.code} ${e.tag} ${e.token}`
    if (at < 0) {
      issues.push("missing " + label)
      continue
    }
    const [d] = actual.splice(at, 1)
    assert(d)
    const text = read(join(base, e.file)).split("\n")[e.line - 1]
    assert(text !== undefined)
    const offset = e.col - 1
    const end = offset + e.token.length
    if (text.slice(offset, end) !== e.token || (/[$\w]$/.test(e.token) && /[$\w]/.test(text[end] ?? "")))
      issues.push("wrong token " + label)
    const tagMatch = /^[$\w]+$/.test(e.tag)
      ? new RegExp("(?<![$\\w])" + e.tag + "(?![$\\w])").test(d.message)
      : d.message.includes(e.tag)
    if (!tagMatch) issues.push("wrong tag " + label)
    for (const word of e.contains) {
      if (!d.message.includes(word)) issues.push("wrong message " + label + " lacks " + word)
    }
    matched.push({ ...e, message: d.message })
  }
  for (const d of actual)
    issues.push(`extra ${d.file}:${d.line}:${d.col} TS${d.code} ${d.message.slice(0, 100)}`)
  return { count: records.length, issues, matched }
}
export function diagnostics(cwd: string, lane: Lane, mode: string, ordinary = false) {
  const label = lane + "-" + mode + (ordinary ? ".ordinary" : "")
  const project = config(cwd, mode, ["diagnostics/*.ts"], "reject-" + label, true)
  const { output, status } = execute(
    cwd,
    [...compiler[lane], "-p", project, "--pretty", "false", ...(ordinary ? [] : ["--noErrorTruncation"])],
    join(cwd, label + ".negative.log"),
    { failing: true },
  )
  const result = compare(cwd, output, lane)
  if (!status && !result.issues.length) result.issues.push("expected a failing compiler exit")
  json(join(cwd, label + ".diagnostics.json"), result)
  if (result.issues.length) throw Error(result.issues.join("\n"))
  return result
}

/** Type-check a minimal repair of each fixture. This file is never used to predict diagnostics. */
export function controls(cwd: string, lane: Lane, mode: string) {
  type Edit = [string, string]
  const repairs: Record<string, Edit | Edit[]> = JSON.parse(read(join(root, "diagnostics/repairs.json")))
  const files = new Set(expected.map((r) => r.file))
  const dest = directory(join(cwd, "controls"))
  assert.deepEqual(
    Object.keys(repairs)
      .map((k) => k + ".ts")
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    [...files].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  )
  for (const file of files) {
    let text = read(join(cwd, "diagnostics", file))
    const change = repairs[file.slice(0, -3)]!
    const edits = (Array.isArray(change[0]) ? change : [change]) as Edit[]
    assert.equal(edits.length, file === "refactor.ts" ? 5 : 1)
    for (const [bad, good] of edits) {
      assert.equal(text.split(bad).length, 2, "Repair must have one site in " + file)
      text = text.replace(bad, good)
    }
    write(join(dest, file), text)
  }
  const tsconfig = config(cwd, mode, ["controls/*.ts"], "controls-" + mode, true)
  execute(cwd, [...compiler[lane], "-p", tsconfig, "--pretty", "false"], join(cwd, mode + ".controls.log"))
  return files.size
}
