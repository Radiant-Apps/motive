import { playgroundFile } from "../client/assetFile.js"
import type { SandboxCommand, SandboxSnapshot } from "./sandboxWorker.js"

export const sandboxPermissions = "allow-scripts"
export const sandboxTimeout = 2000

// No user text is interpolated into HTML. The frame creates its own blob so
// the worker inherits the frame's opaque origin and CSP. A worker is essential
// here: a tight loop in a frame on the UI thread would also block the watchdog.
export const sandboxDocument = `<!doctype html>
<head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-eval' 'unsafe-inline' blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="robots" content="noindex">
<title>Motive simulator</title>
</head>
<script>
addEventListener("message", function start(event) {
  if (parent === self || event.source !== parent || self.origin !== "null" || !event.ports[0]) return
  removeEventListener("message", start)
  const port = event.ports[0]
  const url = URL.createObjectURL(new Blob([event.data], {type: "text/javascript"}))
  const worker = new Worker(url, {name: "motive-simulator"})
  worker.onerror = (error) => parent.postMessage("motive-worker-error:" + (error.message || "Could not start the isolated worker."), "*")
  worker.postMessage(null, [port])
  addEventListener("pagehide", () => {
    worker.terminate()
    URL.revokeObjectURL(url)
  }, {once: true})
})
</script>`

let runtime: Promise<string> | undefined
export function loadSandboxRuntime() {
  runtime ??= fetch(playgroundFile("sandbox.js"))
    .then((response) => {
      if (!response.ok) throw new Error("Could not load the simulator.")
      return response.text()
    })
    .catch((cause: unknown) => {
      runtime = undefined
      throw cause
    })
  return runtime
}

export function createSandboxFrame(
  source: string,
  receive: (snapshot: SandboxSnapshot) => void,
  failed: (message: string) => void,
) {
  const frame = document.createElement("iframe")
  frame.hidden = true
  frame.dataset.pgSandbox = ""
  frame.title = "Motive simulator"
  frame.setAttribute("sandbox", sandboxPermissions)
  frame.referrerPolicy = "no-referrer"
  frame.src = playgroundFile("sandbox.html")
  const { port1, port2 } = new MessageChannel()
  let timer: number | undefined
  const dispose = () => {
    port1.onmessage = port1.onmessageerror = null
    window.clearTimeout(timer)
    window.removeEventListener("message", onError)
    port1.close()
    port2.close()
    frame.remove()
  }
  const stop = (message: string) => {
    dispose()
    failed(message)
  }
  function onError(event: MessageEvent<unknown>) {
    if (
      event.source === frame.contentWindow &&
      event.origin === "null" &&
      typeof event.data === "string" &&
      event.data.startsWith("motive-worker-error:")
    )
      stop("The simulator stopped. " + event.data.slice(20, 260))
  }
  window.addEventListener("message", onError)
  frame.addEventListener(
    "load",
    () => {
      // An opaque origin cannot be addressed by URL. Only this specific frame
      // receives the port. All commands and results use the private channel.
      frame.contentWindow?.postMessage(source, "*", [port2])
    },
    { once: true },
  )
  port1.onmessageerror = () => stop("The simulator returned an unreadable result.")
  port1.onmessage = ({ data }: MessageEvent<SandboxSnapshot>) => {
    window.clearTimeout(timer)
    try {
      receive(data)
    } catch {
      stop("The simulator returned an invalid chart.")
    }
  }
  document.body.append(frame)
  return {
    dispose,
    request(command: SandboxCommand) {
      timer = window.setTimeout(
        () => stop("Simulation stopped after 2 seconds. Check for an infinite loop and run again."),
        sandboxTimeout,
      )
      port1.postMessage(command)
    },
  }
}
