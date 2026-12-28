import { Query } from "@radiantops/motive"
import { deep, Chosen } from "@radiantops/motive-proof-cases/Laws"
deep.select(Query.gen(function* () { return yield* Chosen }))
