/**
 * Vendor logos, cached on disk and handed to the window.
 *
 * Lobe Icons is the primary source: its files are real brand marks and already
 * draw in `currentColor`, so inlining them follows the light or dark theme.
 * Raster fallbacks travel as `data:` URIs.
 *
 * `models.dev/logos/{vendor}.svg` is deliberately not used: it answers `200`
 * with a generic placeholder for vendors it does not ship, which caches the
 * same "star" for many different companies.
 *
 * This module runs in the desktop app's main process only: it writes files and
 * goes to the network. `setup()` never calls it.
 */
import fs from "node:fs"
import path from "node:path"
import type { VendorIconSource } from "./contract"
import { UNKNOWN_VENDOR, slugCandidates, vendorOf, type VendorModel } from "./vendors"

const REQUEST_TIMEOUT_MS = 3_000
const ASSETS_DIR = "assets"
const ICONS_DIR = "vendor-icons"

const ICON_EXTENSIONS = ["svg", "png", "jpg", "jpeg", "webp", "ico"] as const
type IconExtension = (typeof ICON_EXTENSIONS)[number]

const MIME: Record<IconExtension, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  ico: "image/x-icon",
}

interface IconFile {
  readonly file: string
  readonly extension: IconExtension
}

interface Download {
  readonly body: Buffer
  readonly extension: IconExtension
}

function compiledDirectory(): string {
  if (typeof __dirname === "string" && __dirname) return __dirname
  return path.dirname(process.argv[1] ?? "")
}

/**
 * The plugin root. The compiled bundle sits in `dist/`, and `assets/` lives
 * next to `dist/`, so never derive this from `process.cwd()`.
 */
export function pluginDirectory(): string {
  const dir = compiledDirectory()
  return path.basename(dir) === "dist" ? path.dirname(dir) : dir
}

export function iconDirectory(pluginDir: string = pluginDirectory()): string {
  return path.join(pluginDir, ASSETS_DIR, ICONS_DIR)
}

/** Creates `<plugin-dir>/assets/vendor-icons` and returns it. */
export function ensureIconDirectory(pluginDir: string): string {
  const dir = iconDirectory(pluginDir)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** Removes every cached logo, so the next fetch starts from the new sources. */
export function clearIconCache(pluginDir: string = pluginDirectory()): void {
  const dir = iconDirectory(pluginDir)
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir)) {
    if (!ICON_EXTENSIONS.some((extension) => entry.endsWith(`.${extension}`))) continue
    fs.rmSync(path.join(dir, entry), { force: true })
  }
}

function sources(slug: string): readonly string[] {
  return [
    `https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/${slug}.svg`,
    `https://unpkg.com/@lobehub/icons-static-svg@latest/icons/${slug}.svg`,
    `https://github.com/${slug}.png?size=64`,
    `https://www.google.com/s2/favicons?domain=${slug}.com&sz=64`,
  ]
}

function findIcon(pluginDir: string, vendor: string): IconFile | null {
  const dir = iconDirectory(pluginDir)
  for (const extension of ICON_EXTENSIONS) {
    const file = path.join(dir, `${vendor}.${extension}`)
    if (fs.existsSync(file)) return { file, extension }
  }
  return null
}

function extensionOf(contentType: string): IconExtension | null {
  if (contentType.includes("svg")) return "svg"
  if (contentType.includes("png")) return "png"
  if (contentType.includes("jpeg") || contentType.includes("jpg")) return "jpg"
  if (contentType.includes("webp")) return "webp"
  if (contentType.includes("icon") || contentType.includes("ico")) return "ico"
  return null
}

/** An SVG must really be SVG: a CDN can answer `200` with an HTML error page. */
function isSvg(body: Buffer): boolean {
  const head = body.toString("utf8", 0, 200).trimStart()
  return head.startsWith("<svg") || head.startsWith("<?xml")
}

async function fetchSource(url: string): Promise<Download | null> {
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) return null

    const type = (response.headers.get("content-type") ?? "").toLowerCase()
    if (!type.startsWith("image/")) return null

    const extension = extensionOf(type)
    if (!extension) return null

    const body = Buffer.from(await response.arrayBuffer())
    if (body.length === 0) return null

    if (extension === "svg" && !isSvg(body)) return null

    return { body, extension }
  } catch {
    // A missing logo must not fail the model fetch: try the next source.
    return null
  }
}

async function downloadIcon(pluginDir: string, vendor: string): Promise<void> {
  // `xiaomimimo` is not in Lobe Icons; its alternate `xiaomi` is. Both are
  // stored under the vendor key, so the window always finds the same name.
  for (const slug of slugCandidates(vendor)) {
    for (const url of sources(slug)) {
      const download = await fetchSource(url)
      if (!download) continue

      const dir = ensureIconDirectory(pluginDir)
      fs.writeFileSync(path.join(dir, `${vendor}.${download.extension}`), download.body)
      return
    }
  }
}

function toIconSource(icon: IconFile): VendorIconSource {
  if (icon.extension === "svg") {
    return { type: "svg", content: fs.readFileSync(icon.file, "utf8") }
  }
  const base64 = fs.readFileSync(icon.file).toString("base64")
  return { type: "img", src: `data:${MIME[icon.extension]};base64,${base64}` }
}

function vendorsOf(models: readonly VendorModel[]): string[] {
  const vendors = new Set<string>()
  for (const model of models) {
    const vendor = vendorOf(model)
    if (vendor !== UNKNOWN_VENDOR) vendors.add(vendor)
  }
  return [...vendors]
}

/** Icons already cached on disk. Never touches the network. */
export function cachedIcons(
  pluginDir: string,
  models: readonly VendorModel[],
): Record<string, VendorIconSource> {
  const icons: Record<string, VendorIconSource> = {}
  for (const vendor of vendorsOf(models)) {
    const icon = findIcon(pluginDir, vendor)
    if (!icon) continue
    try {
      icons[vendor] = toIconSource(icon)
    } catch {
      // An unreadable file is treated as missing.
    }
  }
  return icons
}

/** Downloads every missing logo in parallel, waits for all, then reads the cache. */
export async function ensureIcons(
  pluginDir: string,
  models: readonly VendorModel[],
): Promise<Record<string, VendorIconSource>> {
  const missing = vendorsOf(models).filter((vendor) => !findIcon(pluginDir, vendor))
  await Promise.allSettled(missing.map((vendor) => downloadIcon(pluginDir, vendor)))
  return cachedIcons(pluginDir, models)
}
