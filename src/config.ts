/**
 * Everything that touches the filesystem or the network. It runs in the desktop
 * app's main process, never in a window.
 *
 * The global config keeps the user's other settings: it is parsed as JSONC and
 * edited with `jsonc-parser`, which rewrites only the provider entry and leaves
 * comments, formatting and unknown keys alone.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { applyEdits, modify, parse, printParseErrorCode, type ParseError } from "jsonc-parser"
import { cachedIcons, ensureIcons } from "./icons.js"
import type {
  DeleteResult,
  FetchResult,
  ListResult,
  ProviderInfo,
  ProviderModel,
  SaveResult,
  TestResult,
} from "./contract.js"

/**
 * Provider ids OpenCode ships or resolves itself. A custom provider must never
 * shadow one of these, so both the UI and this module refuse them.
 */
export const BUILTIN_PROVIDERS: readonly string[] = [
  "opencode",
  "openai",
  "anthropic",
  "google",
  "google-vertex",
  "github-copilot",
  "claude-agent",
  "amazon-bedrock",
  "azure",
  "openrouter",
  "mistral",
  "gitlab",
  "deepseek",
  "xai",
  "groq",
  "cerebras",
  "perplexity",
  "together",
  "fireworks",
  "moonshot",
  "qwen",
  "zhipu",
  "ollama",
  "lmstudio",
]

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/
const URL_PATTERN = /^https?:\/\/\S+$/i
const REQUEST_TIMEOUT_MS = 20_000

type JsonObject = Record<string, unknown>
type RootProviderKey = "provider" | "providers"

interface ConfigDoc {
  readonly path: string
  readonly text: string
  readonly data: unknown
  readonly exists: boolean
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function asObject(value: unknown): JsonObject {
  return isObject(value) ? value : {}
}

function errorMessage(cause: unknown): string {
  if (cause instanceof Error) {
    if (cause.name === "TimeoutError" || cause.name === "AbortError") return "request timed out"
    return cause.message
  }
  return String(cause)
}

/** `$OPENCODE_CONFIG`, else `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`. */
export function globalConfigPath(): string {
  const explicit = process.env.OPENCODE_CONFIG?.trim()
  if (explicit) return path.resolve(explicit)

  const xdg = process.env.XDG_CONFIG_HOME?.trim()
  const dir = xdg ? path.join(xdg, "opencode") : path.join(os.homedir(), ".config", "opencode")
  const jsonc = path.join(dir, "opencode.jsonc")
  const json = path.join(dir, "opencode.json")

  if (fs.existsSync(jsonc)) return jsonc
  if (fs.existsSync(json)) return json
  return json
}

function parseConfig(text: string): unknown {
  const errors: ParseError[] = []
  const data = parse(text, errors, { allowTrailingComma: true, disallowComments: false })
  if (errors.length > 0) {
    const first = errors[0]!
    throw new Error(`${printParseErrorCode(first.error)} at offset ${first.offset}`)
  }
  return data
}

function readConfig(): ConfigDoc {
  const file = globalConfigPath()
  if (!fs.existsSync(file)) {
    return { path: file, text: "{\n}\n", data: {}, exists: false }
  }
  const text = fs.readFileSync(file, "utf8")
  return { path: file, text, data: parseConfig(text), exists: true }
}

function providerKey(root: unknown): RootProviderKey {
  if (isObject(root) && isObject(root.providers) && !isObject(root.provider)) return "providers"
  return "provider"
}

function toProvider(id: string, raw: unknown): ProviderInfo {
  const entry = asObject(raw)
  const options = asObject(entry.options)
  const models = asObject(entry.models)

  return {
    id,
    name: typeof entry.name === "string" && entry.name.trim() ? entry.name : id,
    baseURL:
      typeof options.baseURL === "string"
        ? options.baseURL
        : typeof entry.baseURL === "string"
          ? entry.baseURL
          : "",
    apiKey:
      typeof options.apiKey === "string" ? options.apiKey : typeof entry.apiKey === "string" ? entry.apiKey : "",
    models: Object.entries(models).map(([modelID, rawModel]): ProviderModel => {
      const model = asObject(rawModel)
      return {
        id: modelID,
        name: typeof model.name === "string" && model.name.trim() ? model.name : modelID,
      }
    }),
  }
}

export function listProviders(pluginDir: string): ListResult {
  const doc = readConfig()
  const root = asObject(doc.data)
  const key = providerKey(root)
  const raw = asObject(root[key])
  const providers = Object.entries(raw).map(([id, entry]) => toProvider(id, entry))

  return {
    configPath: doc.path,
    locale: typeof root.locale === "string" ? root.locale : "",
    builtins: BUILTIN_PROVIDERS,
    providers,
    icons: cachedIcons(
      pluginDir,
      providers.flatMap((provider) =>
        provider.models.map((model) => ({ model, providerId: provider.id })),
      ),
    ),
  }
}

function writeProvider(doc: ConfigDoc, key: RootProviderKey, id: string, value: unknown): void {
  const eol = doc.text.includes("\r\n") ? "\r\n" : "\n"
  const edits = modify(doc.text, [key, id], value, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol },
  })
  const next = applyEdits(doc.text, edits)
  if (next === doc.text) return

  fs.mkdirSync(path.dirname(doc.path), { recursive: true })
  if (doc.exists) {
    // Keep the immediately previous file next to the config.
    fs.copyFileSync(doc.path, `${doc.path}.bak`)
  }
  fs.writeFileSync(doc.path, next, "utf8")
}

function writeRemoval(doc: ConfigDoc, key: RootProviderKey, id: string): void {
  const eol = doc.text.includes("\r\n") ? "\r\n" : "\n"
  const edits = modify(doc.text, [key, id], undefined, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol },
  })
  const next = applyEdits(doc.text, edits)
  if (next === doc.text) return

  if (doc.exists) fs.copyFileSync(doc.path, `${doc.path}.bak`)
  fs.writeFileSync(doc.path, next, "utf8")
}

function normalizeBaseURL(value: string): string {
  const trimmed = value.trim()
  if (!URL_PATTERN.test(trimmed)) return ""
  return trimmed.replace(/\/+$/, "")
}

export function saveProvider(provider: ProviderInfo, previousId?: string): SaveResult {
  let doc: ConfigDoc
  try {
    doc = readConfig()
  } catch (cause) {
    return { ok: false, configPath: globalConfigPath(), error: errorMessage(cause) }
  }

  const id = provider.id.trim()
  const name = provider.name.trim()
  const baseURL = normalizeBaseURL(provider.baseURL)

  if (!name) return { ok: false, configPath: doc.path, error: "invalid-name" }
  if (!ID_PATTERN.test(id)) return { ok: false, configPath: doc.path, error: "invalid-id" }
  if (BUILTIN_PROVIDERS.includes(id)) return { ok: false, configPath: doc.path, error: "builtin-id" }
  if (!baseURL) return { ok: false, configPath: doc.path, error: "invalid-url" }
  if (provider.models.length === 0) return { ok: false, configPath: doc.path, error: "no-models" }

  const root = asObject(doc.data)
  const key = providerKey(root)
  const existing = asObject(asObject(root[key])[id])
  const existingModels = asObject(existing.models)
  const options = asObject(existing.options)

  const models: Record<string, unknown> = {}
  for (const model of provider.models) {
    const modelID = model.id.trim()
    if (!modelID) continue
    models[modelID] = { ...asObject(existingModels[modelID]), name: model.name.trim() || modelID }
  }

  const nextOptions: Record<string, unknown> = { ...options, baseURL }
  const apiKey = provider.apiKey.trim()
  if (apiKey) nextOptions.apiKey = apiKey
  else delete nextOptions.apiKey

  const next = {
    ...existing,
    npm: "@ai-sdk/openai-compatible",
    name,
    options: nextOptions,
    models,
  }

  try {
    writeProvider(doc, key, id, next)
    if (previousId && previousId !== id) {
      writeRemoval(readConfig(), key, previousId)
    }
    return { ok: true, configPath: doc.path, error: "" }
  } catch (cause) {
    return { ok: false, configPath: doc.path, error: errorMessage(cause) }
  }
}

export function deleteProvider(id: string): DeleteResult {
  let doc: ConfigDoc
  try {
    doc = readConfig()
  } catch (cause) {
    return { ok: false, error: errorMessage(cause) }
  }

  const key = providerKey(doc.data)
  try {
    writeRemoval(doc, key, id)
    return { ok: true, error: "" }
  } catch (cause) {
    return { ok: false, error: errorMessage(cause) }
  }
}

interface Probe {
  readonly ok: boolean
  readonly status: number
  readonly url: string
  readonly error: string
  readonly models: readonly ProviderModel[]
}

function requestHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json" }
  const key = apiKey.trim()
  if (key) headers.authorization = `Bearer ${key}`
  return headers
}

function parseModels(body: string): ProviderModel[] {
  let payload: unknown
  try {
    payload = JSON.parse(body)
  } catch {
    return []
  }

  const candidates = Array.isArray(payload)
    ? payload
    : isObject(payload)
      ? (Array.isArray(payload.data)
          ? payload.data
          : Array.isArray(payload.models)
            ? payload.models
            : Array.isArray(payload.result)
              ? payload.result
              : [])
      : []

  const seen = new Set<string>()
  const models: ProviderModel[] = []
  for (const candidate of candidates) {
    const id =
      typeof candidate === "string"
        ? candidate
        : isObject(candidate)
          ? typeof candidate.id === "string"
            ? candidate.id
            : typeof candidate.model === "string"
              ? candidate.model
              : typeof candidate.name === "string"
                ? candidate.name
                : ""
          : ""
    if (!id || seen.has(id)) continue
    seen.add(id)
    const name =
      isObject(candidate) && typeof candidate.name === "string" && candidate.name.trim() ? candidate.name : id
    const ownedBy = isObject(candidate)
      ? typeof candidate.owned_by === "string"
        ? candidate.owned_by
        : typeof candidate.ownedBy === "string"
          ? candidate.ownedBy
          : ""
      : ""
    models.push(ownedBy ? { id, name, ownedBy } : { id, name })
  }

  return models.sort((left, right) => left.id.localeCompare(right.id))
}

async function probeModels(baseURL: string, apiKey: string): Promise<Probe> {
  const base = normalizeBaseURL(baseURL)
  if (!base) return { ok: false, status: 0, url: "", error: "invalid-url", models: [] }

  const urls = [`${base}/models`]
  if (!/\/v1$/i.test(base)) urls.push(`${base}/v1/models`)

  let lastError = "request failed"
  for (const url of urls) {
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: requestHeaders(apiKey),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      const body = await response.text().catch(() => "")

      if (response.status === 404) {
        lastError = `404 Not Found at ${url}`
        continue
      }
      if (!response.ok) {
        const detail = body.trim().slice(0, 240)
        return {
          ok: false,
          status: response.status,
          url,
          error: `${response.status} ${response.statusText}${detail ? `: ${detail}` : ""}`.trim(),
          models: [],
        }
      }

      return { ok: true, status: response.status, url, error: "", models: parseModels(body) }
    } catch (cause) {
      lastError = errorMessage(cause)
    }
  }

  return { ok: false, status: 0, url: urls[0]!, error: lastError, models: [] }
}

export async function fetchModels(
  baseURL: string,
  apiKey: string,
  pluginDir: string,
  providerId = "",
): Promise<FetchResult> {
  const probe = await probeModels(baseURL, apiKey)
  const icons = probe.ok
    ? await ensureIcons(
        pluginDir,
        probe.models.map((model) => ({ model, providerId })),
      )
    : {}
  return { ok: probe.ok, url: probe.url, error: probe.error, models: probe.models, icons }
}

export async function testConnection(baseURL: string, apiKey: string): Promise<TestResult> {
  const probe = await probeModels(baseURL, apiKey)
  return { ok: probe.ok, status: probe.status, count: probe.models.length, message: probe.error }
}
