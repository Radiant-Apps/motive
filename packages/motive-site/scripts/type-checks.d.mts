import type { Program, SourceFile } from "typescript-ts6"
import type { TypeCheck } from "../src/data/typeChecks.js"

export interface Diagnosis {
  readonly code: string
  readonly start: number
  readonly length: number
  readonly message: string
}
export interface Compiled {
  readonly found: readonly Diagnosis[]
  readonly program: Program
  readonly source: SourceFile
}
export function diagnose(name: string, text: string): Compiled
export function checkTypeChecks(checks: Readonly<Record<string, TypeCheck>>): {
  readonly sound: Compiled
  readonly mistakes: ReadonlyArray<{ readonly id: string; readonly found: readonly Diagnosis[] }>
}
