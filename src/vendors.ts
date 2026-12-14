/**
 * Model → vendor slug. Shared by the window, which looks icons up, and the
 * main process, which downloads them.
 *
 * The slug names the cached logo file (`openai.svg`) and keys the icon map. It
 * matches the file names of `@lobehub/icons-static-svg`, which is where the
 * logos come from first.
 */

export const UNKNOWN_VENDOR = "unknown"

const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]*$/

export interface VendorModel {
  readonly id: string
  readonly name?: string
  readonly ownedBy?: string
}

/**
 * Keywords per slug, checked against `id`, `name` and `owned_by` in lower case.
 * The order matters: the first row with a hit wins.
 */
const FAMILIES: ReadonlyArray<readonly [string, readonly string[]]> = [
  [
    "openai",
    ["openai", "gpt-", "o1-", "o3-", "o4-", "chatgpt", "text-embedding-", "whisper-", "dall-e"],
  ],
  ["claude", ["anthropic", "claude"]],
  ["deepseek", ["deepseek"]],
  ["gemini", ["google", "gemini"]],
  ["gemma", ["gemma"]],
  ["qwen", ["qwen", "qwq"]],
  ["meta", ["meta", "llama"]],
  ["mistral", ["mistral", "mixtral", "codestral", "pixtral"]],
  ["grok", ["xai", "grok"]],
  ["doubao", ["doubao", "seed-"]],
  ["bytedance", ["bytedance"]],
  ["zai", ["glm", "chatglm", "z-ai", "zai", "zhipu"]],
  ["xiaomimimo", ["xiaomi", "mimo"]],
  ["kimi", ["kimi", "moonshot"]],
  ["minimax", ["minimax"]],
  ["hunyuan", ["tencent", "hunyuan", "hy3", "hy4"]],
  ["baidu", ["baidu", "ernie"]],
  ["baai", ["baai", "bge-"]],
  ["aws", ["amazon", "aws", "nova-", "titan-"]],
  ["aionlabs", ["aion"]],
  ["cohere", ["cohere", "command-r"]],
  ["perplexity", ["perplexity", "sonar"]],
  ["yi", ["yi-"]],
  ["yandex", ["yandex"]],
  ["sber", ["giga", "frida", "kandinsky", "sber"]],
]

/**
 * Slugs to try in the icon sources before giving up, best first. Only the first
 * one is the vendor key, so the cached file always matches what the window asks
 * for: `xiaomimimo` is not in Lobe Icons, `xiaomi` is (via a raster fallback).
 */
const ALTERNATES: Readonly<Record<string, readonly string[]>> = {
  xiaomimimo: ["xiaomimimo", "xiaomi"],
}

/** Every slug worth downloading for a vendor, best first. */
export function slugCandidates(vendor: string): readonly string[] {
  return ALTERNATES[vendor] ?? [vendor]
}

function match(field: string): string {
  for (const [slug, needles] of FAMILIES) {
    if (needles.some((needle) => field.includes(needle))) return slug
  }
  return UNKNOWN_VENDOR
}

/**
 * `gpt-4o` → `openai`, `doubao-seed-2.0-lite` → `doubao`,
 * `z-ai/glm-5.2` → `zai`, `MiMo V2.6 Flash` → `xiaomimimo`, `gigachat` →
 * `sber`, unknown → `unknown`.
 *
 * Keywords are tried over the whole lower-case `id`, `name` and `owned_by`
 * first, so `z-ai/glm-5.2` and `glm-5.3` land on the same icon. Only when no
 * keyword hits does the `vendor/model` prefix decide, which keeps a provider
 * that is not in the icon set from hiding the family that is.
 */
export function vendorOf(model: VendorModel): string {
  const id = model.id.trim().toLowerCase()
  const fields = [id, (model.name ?? "").trim().toLowerCase(), (model.ownedBy ?? "").trim().toLowerCase()]

  const byKeyword = match(fields.join(" "))
  if (byKeyword !== UNKNOWN_VENDOR) return byKeyword

  const slash = id.indexOf("/")
  if (slash <= 0) return UNKNOWN_VENDOR

  const prefix = id.slice(0, slash)
  const byPrefix = match(prefix)
  if (byPrefix !== UNKNOWN_VENDOR) return byPrefix

  // `aion-labs` → `aionlabs`, the spelling Lobe Icons uses.
  const normalised = prefix.replace(/-/g, "")
  if (!SLUG_PATTERN.test(normalised)) return UNKNOWN_VENDOR
  const byNormalised = match(normalised)
  return byNormalised !== UNKNOWN_VENDOR ? byNormalised : normalised
}
