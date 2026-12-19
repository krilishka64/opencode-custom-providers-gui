/**
 * Model → vendor tokens.
 *
 * These helpers are pure: no filesystem, no network. `icons.ts` combines them
 * with the cached Lobe Icons manifest and the models.dev index, so vendor
 * aliases come from data instead of a hard-coded table.
 */
/** Lower-case words separated by any non-alphanumeric character. */
export function tokenize(value) {
    return [...new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean))];
}
/** A single slug-ish form: `MiMo V2.6` → `mimo-v2-6`. */
export function normalise(value) {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
/**
 * Words that describe a variant, a size or a hosting detail rather than the
 * vendor that owns the model. They are ignored during direct manifest matching
 * so a slug such as `make` cannot win over a real model family token.
 */
const STOPWORDS = new Set([
    "ai",
    "api",
    "app",
    "assistant",
    "audio",
    "auto",
    "automatic",
    "base",
    "bedrock",
    "beta",
    "chat",
    "cloudflare",
    "code",
    "coder",
    "custom",
    "data",
    "default",
    "dev",
    "docs",
    "embedding",
    "exp",
    "experimental",
    "fireworks",
    "free",
    "groq",
    "hub",
    "image",
    "inference",
    "instruct",
    "it",
    "lab",
    "labs",
    "lambda",
    "large",
    "latest",
    "lite",
    "make",
    "max",
    "medium",
    "mini",
    "model",
    "models",
    "nano",
    "official",
    "online",
    "open",
    "openrouter",
    "plus",
    "preview",
    "pro",
    "reasoning",
    "replicate",
    "rerank",
    "search",
    "small",
    "stable",
    "standard",
    "sync",
    "text",
    "thinking",
    "together",
    "tool",
    "tools",
    "turbo",
    "ultra",
    "v1",
    "v2",
    "v3",
    "v4",
    "v5",
    "vision",
    "web",
    "workers",
]);
/** A token worth looking up in the Lobe Icons manifest. */
export function isCandidateToken(token) {
    if (token.length < 2)
        return false;
    if (/^\d+$/.test(token))
        return false;
    if (/^\d+(?:\.\d+)?[bkm]$/.test(token))
        return false;
    if (/^\d+x\d+[bkm]?$/.test(token))
        return false;
    return !STOPWORDS.has(token);
}
/**
 * Minimal fallback for the first cold start and for a fully offline run. It is
 * intentionally small: the manifest and the models.dev index carry the real
 * aliases. The longest matching needle wins, so
 * `llama-3.1-nemotron-70b-instruct` maps to NVIDIA through `nemotron` rather
 * than to Meta through `llama`.
 */
export const FALLBACK_SLUGS = {
    nemotron: "nvidia",
    gpt: "openai",
    o1: "openai",
    o3: "openai",
    o4: "openai",
    claude: "anthropic",
    gemini: "google",
    gemma: "google",
    llama: "meta",
    grok: "xai",
    kimi: "moonshot",
    glm: "zai",
    chatglm: "zai",
    zhipu: "zai",
    zhipuai: "zai",
    zai: "zai",
    "z-ai": "zai",
    "zai-org": "zai",
    qwen: "qwen",
    qwq: "qwen",
    qvq: "qwen",
    tongyi: "qwen",
    alibaba: "qwen",
    alibabacloud: "qwen",
    abab: "minimax",
    ernie: "baidu",
    baidu: "baidu",
    phi: "microsoft",
    mimo: "xiaomimimo",
    xiaomi: "xiaomimimo",
    doubao: "doubao",
    bytedance: "doubao",
    hunyuan: "hunyuan",
    tencent: "hunyuan",
    amazon: "aws",
    "amazon-bedrock": "aws",
    bedrock: "aws",
    nova: "aws",
    titan: "aws",
    bge: "baai",
    mathstral: "mistral",
    codestral: "mistral",
    mistralai: "mistral",
    "meta-llama": "meta",
    "x-ai": "xai",
};
/**
 * Strips a trailing version or size from a model token of four or more
 * characters: `qwen3` → `qwen`, `gemma2` → `gemma`, `gpt4o` → `gpt`,
 * `deepseekv3` → `deepseek`. Short valid slugs such as `o1`, `o3`, `o4` are
 * left untouched. Returns `null` when nothing was stripped.
 */
export function versionStem(token) {
    if (token.length < 4)
        return null;
    const stem = token.replace(/(?:\d+[a-z]{0,2}|v\d+)$/, "");
    if (stem === token || stem.length < 2)
        return null;
    return stem;
}
/** The best fallback slug for a token, or `null` when nothing matches. */
export function fallbackSlug(value) {
    const key = normalise(value);
    if (!key)
        return null;
    let best = null;
    for (const [needle, slug] of Object.entries(FALLBACK_SLUGS)) {
        const exact = key === needle;
        const prefix = needle.length >= 3 && key.startsWith(needle);
        if (!exact && !prefix)
            continue;
        if (best === null || needle.length > best.length)
            best = { slug, length: needle.length };
    }
    return best;
}
