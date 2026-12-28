import * as Alchemy from "alchemy"
import { provideFreshArtifactStore } from "alchemy/Artifacts"
import { AuthProvidersLive } from "alchemy/Auth/Registry"
import { layerNonInteractive } from "alchemy/Interaction"
import { PlatformServices } from "alchemy/Util/PlatformServices"
import * as Modal from "@alchemy.run/modal"
import * as Motive from "@radiantops/motive-alchemy/platform"
import { Effect, Layer } from "effect"

export function modalMessage(bytes: Buffer) {
  let offset = 0
  const integer = () => {
    let value = 0
    for (let shift = 0; shift < 32; shift += 7) {
      const byte = bytes.readUInt8(offset++)
      value += (byte & 127) * 2 ** shift
      if (byte < 128) return value
    }
    throw new Error("Unexpected Modal varint")
  }
  const numbers = new Map<number, number>()
  const fields = new Map<number, Buffer[]>()
  while (offset < bytes.length) {
    const tag = integer()
    const index = tag >>> 3
    if ((tag & 7) === 0) numbers.set(index, integer())
    else if ((tag & 7) === 2) {
      const size = integer()
      const values = fields.get(index) ?? []
      values.push(bytes.subarray(offset, offset + size))
      fields.set(index, values)
      offset += size
    } else throw new Error("Unexpected Modal wire type")
  }
  const all = (index: number) => fields.get(index) ?? []
  const text = (index: number) => all(index)[0]?.toString("utf8")
  const tags = (index: number): Record<string, string> =>
    Object.fromEntries(
      all(index).map((data) => {
        const tag = modalMessage(data)
        return [tag.text(1)!, tag.text(2)!] as const
      }),
    )
  return { numbers, all, text, tags }
}

function modalField(index: number, input: string | Buffer) {
  const value = typeof input === "string" ? Buffer.from(input) : input
  const header = [index * 8 + 2]
  let size = value.length
  while (size > 127) {
    header.push((size & 127) | 128)
    size >>>= 7
  }
  return Buffer.concat([Buffer.from([...header, size]), value])
}

function modalReply(...fields: Buffer[]) {
  const payload = Buffer.concat(fields)
  const header = Buffer.alloc(5)
  header.writeUInt32BE(payload.length, 1)
  return new Response(new Uint8Array(Buffer.concat([header, payload])), {
    headers: { "content-type": "application/grpc", "grpc-status": "0" },
  })
}

export function modalHttpFixture() {
  const live = new Map<string, Record<string, string>>()
  const changes: string[] = []
  const creates: ReturnType<typeof modalMessage>[] = []
  const lists: ReturnType<typeof modalMessage>[] = []
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const request = new Request(url, init)
    const body = Buffer.from(await request.arrayBuffer())
    if (body[0] !== 0 || body.readUInt32BE(1) !== body.length - 5)
      throw new Error("Invalid Modal gRPC frame")
    const input = modalMessage(body.subarray(5))
    const method = new URL(request.url).pathname.split("/").at(-1)
    if (method === "AuthTokenGet") return modalReply(modalField(1, "fixture-token"))
    if (method === "SecretDelete" || method === "ImageDelete" || method === "AppStop") {
      changes.push(method + " " + input.text(1))
      return modalReply()
    }
    if (request.headers.get("x-modal-auth-token") !== "fixture-token")
      throw new Error("Missing Modal auth token")
    if (method === "SandboxListV2") {
      lists.push(input)
      const filter = Object.entries(input.tags(5))
      return modalReply(
        ...[...live].flatMap(([id, tags]) => {
          if (!filter.every(([name, value]) => tags[name] === value)) return []
          const entries = Object.entries(tags).map(([name, value]) =>
            modalField(6, Buffer.concat([modalField(1, name), modalField(2, value)])),
          )
          return [modalField(1, Buffer.concat([modalField(1, id), ...entries]))]
        }),
      )
    }
    if (method === "SandboxCreateV2") {
      creates.push(input)
      const id = "sb-" + creates.length
      changes.push("create " + id)
      live.set(id, input.tags(4))
      return modalReply(modalField(1, id))
    }
    if (method === "SandboxTerminateV2") {
      const id = input.text(1)!
      changes.push("terminate " + id)
      live.delete(id)
      return modalReply()
    }
    throw new Error("Unexpected Modal RPC " + method)
  }
  return { fetch, live, changes, creates, lists }
}

export const modalConfig = {
  CI: "true",
  MODAL_TOKEN_ID: "ak-fixture",
  MODAL_TOKEN_SECRET: "as-fixture",
  MODAL_SERVER_URL: "https://modal.example.org",
}

// Imported by a separate Node process with no deployment modules or registry.
export async function destroyModal(boxes: [string, Record<string, string>][]) {
  const http = modalHttpFixture()
  for (const [id, tags] of boxes) http.live.set(id, tags)
  globalThis.fetch = http.fetch
  const state = Alchemy.localState()
  const stack = Alchemy.Stack(
    "Motive",
    {
      providers: Motive.providers(Modal.providers()),
      state,
    },
    Effect.die("Destroy must never evaluate the app"),
  )
  await Effect.runPromise(
    Alchemy.destroy({ stack, stage: "test" }).pipe(
      provideFreshArtifactStore,
      Effect.provide(
        Layer.mergeAll(
          AuthProvidersLive,
          layerNonInteractive(),
          state.pipe(Layer.provide(PlatformServices)),
        ),
      ),
    ),
  )
  return { changes: http.changes, live: [...http.live.keys()] }
}
