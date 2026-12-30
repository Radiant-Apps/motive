import { Result } from "effect"
import { Close, Unlock } from "./simulation-door.js"
import { boot } from "./start-door.js"

export const opened: typeof boot = Result.getOrThrow(boot.send(Unlock.make({ badge: "B-12" })))

export const manualClose: typeof boot = Result.getOrThrow(opened.send(Close.make({})))
export const timedClose: typeof boot = Result.getOrThrow(opened.advance("10 seconds"))
