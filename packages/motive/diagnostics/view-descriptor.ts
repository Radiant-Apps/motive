import type { Engine } from "@radiantops/motive/driver"
import { reader } from "@radiantops/motive-proof-cases/Boundaries"
declare const driver: Engine.Driver
const fake = { chart: reader.chart, views: reader.views }
export const leaked = driver.readView(fake, "42", "banner")
