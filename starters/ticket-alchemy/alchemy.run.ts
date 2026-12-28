import * as AWS from "@alchemy.run/aws"
import * as DockerProvider from "@alchemy.run/docker"
import * as FlyProvider from "@alchemy.run/fly"
import * as Aws from "@radiantops/motive-alchemy/aws"
import * as Database from "@radiantops/motive-alchemy/database"
import * as Docker from "@radiantops/motive-alchemy/docker"
import * as Fly from "@radiantops/motive-alchemy/fly"
import * as Local from "@radiantops/motive-alchemy/local"
import * as Motive from "@radiantops/motive-alchemy/platform"
import * as Alchemy from "alchemy"
import * as Command from "alchemy/Command"
import { passphraseEncryption } from "alchemy/State/PassphraseEncryption"
import { Effect, Layer } from "effect"
import DeskLive from "./src/desk.live.ts"
import { Desk } from "./src/desk.ts"

const state = Alchemy.localState()
const cloudState = Alchemy.localState().pipe(Layer.provide(passphraseEncryption()), Layer.orDie)

const endpoints = Effect.gen(function* () {
  const desk = yield* Desk.resource
  return { url: desk.url, rpcUrl: desk.rpcUrl, readyUrl: desk.readyUrl }
}).pipe(Effect.provide(DeskLive))

// Check the services required by each Host before passing the Layer to Stack.
type ProvidersFor<H extends Motive.HostLayer<unknown>> = Layer.Layer<
  Layer.Services<H>,
  never,
  Alchemy.StackServices
>

export const targets = {
  local: () => {
    const host = Local.host().pipe(Layer.provide(Database.sqlite({ filename: "ticket.sqlite" })))
    const vendor = Command.providers() satisfies ProvidersFor<typeof host>
    return Alchemy.Stack(
      "TicketLocal",
      { providers: Motive.providers(vendor), state },
      endpoints.pipe(Effect.provide(host)),
    )
  },
  docker: () => {
    const host = Docker.host().pipe(Layer.provide(Docker.postgres({ volume: "ticket-pg18" })))
    const vendor = DockerProvider.providers() satisfies ProvidersFor<typeof host>
    return Alchemy.Stack(
      "TicketDocker",
      { providers: Motive.providers(vendor), state },
      endpoints.pipe(Effect.provide(host)),
    )
  },
  aws: (domain: string) => {
    const host = Aws.fargate({ domain }).pipe(Layer.provide(Aws.rds({ database: "ticket" })))
    const vendor = AWS.providers() satisfies ProvidersFor<typeof host>
    return Alchemy.Stack(
      "TicketAws",
      { providers: Motive.providers(vendor), state: cloudState },
      endpoints.pipe(Effect.provide(host)),
    )
  },
  fly: (appName: string) => {
    const host = Fly.service({ appName }).pipe(Layer.provide(Fly.postgres()))
    const vendor = FlyProvider.providers() satisfies ProvidersFor<typeof host>
    return Alchemy.Stack(
      "TicketFly",
      { providers: Motive.providers(vendor), state: cloudState },
      endpoints.pipe(Effect.provide(host)),
    )
  },
}

export default targets.docker()
