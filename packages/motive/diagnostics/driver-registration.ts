import type { Engine } from "@radiantops/motive/driver"
declare const driver: Engine.Driver
declare const descriptor: Engine.Registration
export const installed = driver.register({})
