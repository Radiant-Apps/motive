import { Query } from "@radiantops/motive"
import { desk, Legal, Editorial } from "@radiantops/motive-proof-cases"
desk.at(Legal.Waiting).select(Query.gen(function* () { return yield* Editorial.Waiting }))
