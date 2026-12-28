import { createHash } from "node:crypto"
import { once } from "node:events"
import { readFile, realpath, stat } from "node:fs/promises"
import { createServer } from "node:http"
import { extname, join, relative, resolve, sep } from "node:path"
import { pathToFileURL } from "node:url"

const mime = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
  [".xml", "application/xml; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".webp", "image/webp"],
  [".woff2", "font/woff2"],
])

export async function startStaticServer({
  rootDir = resolve(import.meta.dirname, "../dist-site"),
  host = "127.0.0.1",
  port = 4173,
} = {}) {
  const root = await realpath(rootDir)
  async function fileAt(path: string, directory = true): Promise<string | undefined> {
    try {
      const file = await realpath(join(root, path))
      if (!file.startsWith(root + sep) && file !== root) return
      const info = await stat(file)
      if (info.isDirectory()) return directory ? fileAt(join(path, "index.html"), false) : undefined
      if (info.isFile()) return file
    } catch (error) {
      if (
        !["ENOENT", "ENOTDIR", "ENAMETOOLONG", "ELOOP"].includes(
          error instanceof Error && "code" in error ? String(error.code) : "",
        )
      )
        throw error
    }
  }
  const document = await fileAt("404.html")
  if (!document) throw new Error("Missing 404.html. Run the static build first.")
  const fallback = document
  // The only executable inline script in a site document is the fixed
  // pre-paint theme and worker bootstrap. Keep eval and arbitrary inline scripts off the host.
  const prepaint = /<script>([^]*?)<\/script>/u.exec(await readFile(fallback, "utf8"))?.[1]
  const theme = prepaint ? " 'sha256-" + createHash("sha256").update(prepaint).digest("base64") + "'" : ""
  const sitePolicy = [
    "default-src 'none'",
    "script-src 'self'" + theme,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "worker-src 'self'",
    "frame-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ")
  async function serve(
    request: import("node:http").IncomingMessage,
    response: import("node:http").ServerResponse,
  ) {
    response.setHeader("Cache-Control", "no-store")
    response.setHeader("X-Content-Type-Options", "nosniff")
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end()
      return
    }
    let path
    try {
      path = decodeURIComponent((request.url ?? "").split("?", 1)[0]!)
    } catch {
      response.writeHead(400).end()
      return
    }
    if (
      !path.startsWith("/") ||
      path.startsWith("//") ||
      path.includes("\\") ||
      path.includes("\0") ||
      path.split("/").includes("..")
    ) {
      response.writeHead(400).end()
      return
    }
    const file = path.split("/").some((part) => part.startsWith("."))
      ? fallback
      : ((await fileAt(path)) ?? fallback)
    const isolated = /^playground-types[\\/][\w-]+[\\/]sandbox\.html$/u.test(relative(root, file))
    response.setHeader(
      "Content-Security-Policy",
      isolated
        ? "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
        : sitePolicy,
    )
    const data = await readFile(file)
    response.writeHead(file === fallback ? 404 : 200, {
      "Content-Type": mime.get(extname(file)) ?? "application/octet-stream",
      "Content-Length": data.length,
    })
    response.end(request.method === "HEAD" ? undefined : data)
  }
  const server = createServer((req, res) => {
    void serve(req, res).catch((error) => {
      console.error(error)
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })
  server.listen(port, host)
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Expected a TCP listener")
  const url = "http://" + (host.includes(":") ? "[" + host + "]" : host) + ":" + address.port
  return {
    server,
    url,
    close: () => server[Symbol.asyncDispose](),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = process.argv.indexOf("--port")
  const flag = process.argv.find((part) => part.startsWith("--port="))
  const port = Number(arg > 0 ? process.argv[arg + 1] : (flag?.slice(7) ?? process.env.PORT ?? "4173"))
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError("Invalid port")
  const { url, close } = await startStaticServer({ port })
  console.log("Motive is listening at " + url)
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      void close()
    })
}
