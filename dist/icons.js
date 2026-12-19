/**
 * Vendor logos: a small resolution pipeline with a local metadata cache.
 *
 * 1. The Lobe Icons file list is cached for seven days. Only slugs that really
 *    exist are requested, and a failed download is never written to disk.
 * 2. models.dev contributes a compact model → lab index (24 h), which resolves
 *    families that do not appear as their own Lobe icon (`nemotron` → `nvidia`).
 * 3. Resolution tries Lobe tokens, then the models.dev index, then a minimal
 *    built-in fallback, then the provider id and `models.dev/logos`.
 *
 * Only monochrome SVGs are downloaded: Lobe's `/icons/<slug>.svg` and
 * models.dev's `/logos/<slug>.svg`. `-color` and `-text` variants are filtered
 * out of the manifest before they can be requested.
 *
 * This module runs in the desktop app's main process only: it writes files and
 * goes to the network. `setup()` never calls it.
 */
import fs from "node:fs";
import path from "node:path";
import { FALLBACK_SLUGS, fallbackSlug, isCandidateToken, normalise, tokenize, versionStem, } from "./vendors.js";
const ICON_TIMEOUT_MS = 3_000;
const META_TIMEOUT_MS = 5_000;
const MANIFEST_TTL_MS = 7 * 24 * 60 * 60 * 1_000;
const INDEX_TTL_MS = 24 * 60 * 60 * 1_000;
const MAX_INDEX_ENTRIES = 80_000;
/**
 * Bumped whenever the resolver or the cached data layout changes. A cache with
 * any other version is removed as a whole (SVGs, manifest and index) and
 * rebuilt on the next fetch.
 */
export const CACHE_VERSION = 3;
/**
 * Vendor spellings that name the same model family. They collapse to one
 * current Lobe monochrome slug so a model gets the same icon with and without a
 * vendor prefix.
 */
const SLUG_ALIASES = {
    // GLM / Z.AI: the Z mark.
    glm: "zai",
    chatglm: "zai",
    zhipu: "zai",
    zhipuai: "zai",
    zai: "zai",
    "z-ai": "zai",
    "zai-org": "zai",
    // Qwen family: the calligraphic Qwen mark, not the corporate Alibaba one.
    qwen: "qwen",
    qwq: "qwen",
    qvq: "qwen",
    tongyi: "qwen",
    alibaba: "qwen",
    alibabacloud: "qwen",
    // Baidu: ERNIE is preferred when Lobe ships it, otherwise Baidu.
    ernie: "baidu",
    baidu: "baidu",
    // ByteDance: Doubao is preferred, otherwise ByteDance.
    doubao: "doubao",
    bytedance: "doubao",
    // Tencent: Hunyuan is preferred, otherwise Tencent.
    hunyuan: "hunyuan",
    tencent: "hunyuan",
    // Amazon: AWS is preferred, otherwise Bedrock.
    amazon: "aws",
    "amazon-bedrock": "aws",
    bedrock: "aws",
    nova: "aws",
    titan: "aws",
    // BAAI's BGE family.
    bge: "baai",
    baai: "baai",
    // Other common spellings.
    llama: "meta",
    "meta-llama": "meta",
    mistralai: "mistral",
    "x-ai": "xai",
};
/**
 * Manifest slugs to try, in order, for a canonical family. The first one that
 * actually exists in the cached Lobe manifest wins, so `baidu` becomes `ernie`
 * the day Lobe ships that icon and falls back to `baidu` until then.
 */
const FAMILY_TARGETS = {
    zai: ["zai"],
    qwen: ["qwen"],
    baidu: ["ernie", "baidu"],
    doubao: ["doubao", "bytedance"],
    hunyuan: ["hunyuan", "tencent"],
    aws: ["aws", "bedrock"],
    baai: ["baai"],
};
/** Normalises a slug and collapses vendor aliases to one canonical slug. */
function canonicalSlug(value) {
    const slug = normalise(value);
    return SLUG_ALIASES[slug] ?? slug;
}
const ASSETS_DIR = "assets";
const ICONS_DIR = "vendor-icons";
const MANIFEST_FILE = "manifest.json";
const INDEX_FILE = "models-index.json";
const CACHE_VERSION_FILE = ".cache-version";
const LOBE_MANIFEST_URL = "https://data.jsdelivr.com/v1/packages/npm/@lobehub/icons-static-svg@latest?structure=flat";
const LOBE_PACKAGE_URL = "https://data.jsdelivr.com/v1/package/npm/@lobehub/icons-static-svg";
const LOBE_VERSION_URL = (version) => `https://data.jsdelivr.com/v1/packages/npm/@lobehub/icons-static-svg@${version}?structure=flat`;
const LOBE_ICON_URLS = (slug) => [
    `https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/${slug}.svg`,
    `https://unpkg.com/@lobehub/icons-static-svg@latest/icons/${slug}.svg`,
];
const MODELS_INDEX_URL = "https://models.dev/api.json?type=all";
const MODELS_LOGO_URL = (slug) => `https://models.dev/logos/${slug}.svg`;
function compiledDirectory() {
    if (typeof __dirname === "string" && __dirname)
        return __dirname;
    return path.dirname(process.argv[1] ?? "");
}
/**
 * The plugin root. The compiled bundle sits in `dist/`, and `assets/` lives
 * next to `dist/`, so never derive this from `process.cwd()`.
 */
export function pluginDirectory() {
    const dir = compiledDirectory();
    return path.basename(dir) === "dist" ? path.dirname(dir) : dir;
}
export function iconDirectory(pluginDir = pluginDirectory()) {
    return path.join(pluginDir, ASSETS_DIR, ICONS_DIR);
}
/** Creates `<plugin-dir>/assets/vendor-icons` and returns it. */
export function ensureIconDirectory(pluginDir) {
    const dir = iconDirectory(pluginDir);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}
/** Removes cached logos and metadata, so the next fetch starts from scratch. */
export function clearIconCache(pluginDir = pluginDirectory()) {
    const dir = iconDirectory(pluginDir);
    if (!fs.existsSync(dir))
        return;
    for (const entry of fs.readdirSync(dir)) {
        if (entry === ".gitkeep")
            continue;
        fs.rmSync(path.join(dir, entry), { force: true, recursive: true });
    }
}
function manifestFile(pluginDir) {
    return path.join(iconDirectory(pluginDir), MANIFEST_FILE);
}
function indexFile(pluginDir) {
    return path.join(iconDirectory(pluginDir), INDEX_FILE);
}
function cacheVersionFile(pluginDir) {
    return path.join(iconDirectory(pluginDir), CACHE_VERSION_FILE);
}
/**
 * Removes a cache written by another resolver version as a whole, then stamps
 * the directory with the current version. SVGs, the manifest and the
 * models.dev index are rebuilt on the next fetch.
 */
export function ensureCacheVersion(pluginDir = pluginDirectory()) {
    const marker = readJson(cacheVersionFile(pluginDir));
    if (marker?.version === CACHE_VERSION)
        return;
    clearIconCache(pluginDir);
    writeJson(cacheVersionFile(pluginDir), { version: CACHE_VERSION });
}
function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"));
    }
    catch {
        return null;
    }
}
function writeJson(file, value) {
    const temp = `${file}.${process.pid}.tmp`;
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(temp, JSON.stringify(value), "utf8");
        fs.rmSync(file, { force: true });
        fs.renameSync(temp, file);
    }
    catch {
        try {
            fs.rmSync(temp, { force: true });
        }
        catch {
            // A failed cache write is not worth failing the request over.
        }
    }
}
async function fetchJson(url, timeout) {
    try {
        const response = await fetch(url, {
            redirect: "follow",
            headers: { accept: "application/json" },
            signal: AbortSignal.timeout(timeout),
        });
        if (!response.ok)
            return null;
        return (await response.json());
    }
    catch {
        return null;
    }
}
function readManifest(pluginDir) {
    const cached = readJson(manifestFile(pluginDir));
    if (!cached || cached.cacheVersion !== CACHE_VERSION)
        return { fetchedAt: 0, slugs: [] };
    return {
        fetchedAt: typeof cached.fetchedAt === "number" ? cached.fetchedAt : 0,
        version: typeof cached.version === "string" ? cached.version : undefined,
        cacheVersion: cached.cacheVersion,
        slugs: Array.isArray(cached.slugs)
            ? cached.slugs.filter((slug) => typeof slug === "string")
            : [],
    };
}
function readIndex(pluginDir) {
    const cached = readJson(indexFile(pluginDir));
    if (!cached || cached.cacheVersion !== CACHE_VERSION) {
        return { fetchedAt: 0, entries: {} };
    }
    if (!cached.entries || typeof cached.entries !== "object") {
        return { fetchedAt: 0, entries: {} };
    }
    return {
        fetchedAt: typeof cached.fetchedAt === "number" ? cached.fetchedAt : 0,
        cacheVersion: cached.cacheVersion,
        entries: cached.entries,
    };
}
function fresh(fetchedAt, ttl) {
    return Number.isFinite(fetchedAt) && fetchedAt > 0 && Date.now() - fetchedAt < ttl;
}
const pending = new Map();
/** Shares one in-flight cache refresh between the window and the background. */
function once(key, task) {
    const running = pending.get(key);
    if (running)
        return running;
    const promise = task().finally(() => pending.delete(key));
    pending.set(key, promise);
    return promise;
}
/**
 * Extracts the monochrome `/icons/<slug>.svg` entries from a jsDelivr listing.
 * `-color` and `-text` variants (including localized `-text-cn` ones) are
 * dropped here, before any URL is built.
 */
export function parseManifest(body) {
    const names = [];
    const visit = (node) => {
        if (Array.isArray(node)) {
            for (const item of node)
                visit(item);
            return;
        }
        if (!node || typeof node !== "object")
            return;
        const record = node;
        if (typeof record.name === "string")
            names.push(record.name);
        for (const [key, value] of Object.entries(record)) {
            if (key === "name")
                continue;
            visit(value);
        }
    };
    visit(body);
    const slugs = new Set();
    for (const name of names) {
        const match = /^\/?icons\/([^/]+)\.svg$/i.exec(name);
        if (!match)
            continue;
        const slug = match[1].toLowerCase();
        if (/(^|-)(color|text)(-|$)/.test(slug))
            continue;
        if (!/^[a-z0-9][a-z0-9._-]*$/.test(slug))
            continue;
        slugs.add(slug);
    }
    return [...slugs].sort();
}
function readLatestVersion(value) {
    if (!value || typeof value !== "object")
        return null;
    const tags = value.tags;
    if (!tags || typeof tags !== "object")
        return null;
    const latest = tags.latest;
    return typeof latest === "string" && latest.trim() ? latest.trim() : null;
}
async function downloadManifest() {
    // `@latest` on the jsDelivr data API is currently a 404, so this is only a
    // shortcut for the day it starts working; the tag lookup below is reliable.
    const direct = await fetchJson(LOBE_MANIFEST_URL, META_TIMEOUT_MS);
    if (direct) {
        const slugs = parseManifest(direct);
        if (slugs.length > 0)
            return { slugs };
    }
    const meta = await fetchJson(LOBE_PACKAGE_URL, META_TIMEOUT_MS);
    const version = readLatestVersion(meta);
    if (!version)
        return null;
    const flat = await fetchJson(LOBE_VERSION_URL(version), META_TIMEOUT_MS);
    const slugs = flat ? parseManifest(flat) : [];
    return slugs.length > 0 ? { slugs, version } : null;
}
async function loadManifest(pluginDir, allowNetwork) {
    ensureCacheVersion(pluginDir);
    const file = manifestFile(pluginDir);
    return once(`manifest:${file}`, async () => {
        const cached = readManifest(pluginDir);
        if (fresh(cached.fetchedAt, MANIFEST_TTL_MS))
            return cached;
        if (!allowNetwork)
            return cached;
        const download = await downloadManifest();
        if (!download)
            return cached;
        const next = {
            fetchedAt: Date.now(),
            cacheVersion: CACHE_VERSION,
            ...(download.version ? { version: download.version } : {}),
            slugs: download.slugs,
        };
        writeJson(file, next);
        return next;
    });
}
function indexKeys(value) {
    const keys = new Set([normalise(value)]);
    const slash = value.lastIndexOf("/");
    if (slash >= 0)
        keys.add(normalise(value.slice(slash + 1)));
    const colon = value.lastIndexOf(":");
    if (colon >= 0)
        keys.add(normalise(value.slice(colon + 1)));
    keys.delete("");
    return [...keys];
}
/**
 * Turns the models.dev payload into a compact `normalised model id → lab slug`
 * map. The provider key is the fallback lab; `canonical_model_id` wins when it
 * carries an explicit `lab/model` prefix.
 */
export function parseModelsIndex(body) {
    const entries = Object.create(null);
    let count = 0;
    const add = (value, slug) => {
        if (count >= MAX_INDEX_ENTRIES)
            return;
        const key = normalise(value);
        const target = canonicalSlug(slug);
        if (!key || !target || key.length > 160)
            return;
        if (key in entries)
            return;
        entries[key] = target;
        count += 1;
    };
    const addModel = (model, fallbackId, provider) => {
        if (!model || typeof model !== "object" || Array.isArray(model))
            return;
        const record = model;
        const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : fallbackId;
        if (!id)
            return;
        const canonical = typeof record.canonical_model_id === "string"
            ? record.canonical_model_id
            : typeof record.canonicalModelId === "string"
                ? record.canonicalModelId
                : "";
        // A bare provider key is often a hosting aggregator (`openrouter`), not
        // the lab. Prefer `canonical_model_id`, then the `vendor/model` id prefix,
        // and use the provider only when the model id carries no owner.
        const canonicalLab = canonical.includes("/") ? canonical.slice(0, canonical.indexOf("/")) : "";
        const idLab = id.includes("/") ? id.slice(0, id.indexOf("/")) : "";
        const lab = canonicalLab || idLab || provider;
        for (const key of indexKeys(id))
            add(key, lab);
        if (canonical)
            for (const key of indexKeys(canonical))
                add(key, lab);
        if (fallbackId)
            add(fallbackId, lab);
    };
    const addProvider = (provider, providerKey) => {
        if (!provider || typeof provider !== "object" || Array.isArray(provider))
            return;
        const record = provider;
        const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : providerKey;
        const models = record.models;
        if (Array.isArray(models)) {
            for (const model of models)
                addModel(model, "", id);
            return;
        }
        if (!models || typeof models !== "object")
            return;
        for (const [modelKey, model] of Object.entries(models)) {
            addModel(model, modelKey, id);
        }
    };
    if (Array.isArray(body)) {
        for (const model of body)
            addModel(model, "", "");
        return entries;
    }
    if (!body || typeof body !== "object")
        return entries;
    const root = body;
    // A flat `{ models: { ... } }` payload, as opposed to the provider-keyed one.
    if (root.models && typeof root.models === "object" && !Array.isArray(root.models)) {
        for (const [modelKey, model] of Object.entries(root.models)) {
            addModel(model, modelKey, "");
        }
        return entries;
    }
    for (const [key, provider] of Object.entries(root)) {
        if (key === "providers" && Array.isArray(provider)) {
            for (const item of provider)
                addProvider(item, "");
            continue;
        }
        addProvider(provider, key);
    }
    return entries;
}
async function loadIndex(pluginDir, allowNetwork) {
    ensureCacheVersion(pluginDir);
    const file = indexFile(pluginDir);
    return once(`index:${file}`, async () => {
        const cached = readIndex(pluginDir);
        if (fresh(cached.fetchedAt, INDEX_TTL_MS))
            return cached;
        if (!allowNetwork)
            return cached;
        const body = await fetchJson(MODELS_INDEX_URL, META_TIMEOUT_MS);
        if (!body)
            return cached;
        const entries = parseModelsIndex(body);
        if (Object.keys(entries).length === 0)
            return cached;
        const next = { fetchedAt: Date.now(), cacheVersion: CACHE_VERSION, entries };
        writeJson(file, next);
        return next;
    });
}
/**
 * Refreshes stale metadata without awaiting it. The settings page calls this
 * on load, so the 7 MB models.dev payload never delays the first paint.
 */
export function scheduleMetadataRefresh(pluginDir) {
    ensureCacheVersion(pluginDir);
    const manifest = readManifest(pluginDir);
    if (!fresh(manifest.fetchedAt, MANIFEST_TTL_MS)) {
        void loadManifest(pluginDir, true).catch(() => undefined);
    }
    const index = readIndex(pluginDir);
    if (!fresh(index.fetchedAt, INDEX_TTL_MS)) {
        void loadIndex(pluginDir, true).catch(() => undefined);
    }
}
function valuesOf(value) {
    const normalised = normalise(value);
    const compact = value.toLowerCase().replace(/[^a-z0-9]+/g, "");
    return [...new Set([normalised, compact].filter(Boolean))];
}
function scopeOf(value, extras = []) {
    return {
        values: valuesOf(value),
        tokens: tokenize(value),
        extraTokens: [...new Set(extras.flatMap((extra) => tokenize(extra)))],
    };
}
function modelCandidates(model) {
    const id = model.id.trim();
    const slash = id.lastIndexOf("/");
    const afterSlash = slash >= 0 ? id.slice(slash + 1) : id;
    const colon = afterSlash.lastIndexOf(":");
    // `glm-5.3:free` and `llama3:8b` carry a variant or size tag after the
    // model name; the name itself is the part before the tag.
    const modelPart = colon > 0 ? afterSlash.slice(0, colon) : afterSlash;
    const firstSlash = id.indexOf("/");
    const prefix = slash > 0 && firstSlash > 0 ? id.slice(0, firstSlash) : "";
    return {
        model: scopeOf(modelPart, [model.name ?? "", model.ownedBy ?? ""]),
        prefix: prefix ? scopeOf(prefix) : null,
    };
}
/** A manifest slug, accepting the compact spelling jsDelivr sometimes uses. */
function manifestSlug(manifest, value) {
    const slug = canonicalSlug(value);
    if (!slug)
        return null;
    const targets = FAMILY_TARGETS[slug] ?? [slug];
    for (const target of targets) {
        if (manifest.has(target))
            return target;
        const compact = target.replace(/-/g, "");
        if (compact !== target && manifest.has(compact))
            return compact;
    }
    return null;
}
/** Expands tokens with version/size-stripped stems (`qwen3` → `qwen`). */
function tokenVariants(tokens) {
    const out = [];
    const seen = new Set();
    for (const token of tokens) {
        for (const candidate of [token, versionStem(token)]) {
            if (!candidate || seen.has(candidate))
                continue;
            seen.add(candidate);
            out.push(candidate);
        }
    }
    return out;
}
const familyCache = new WeakMap();
/**
 * Known model families that can appear glued to a prefix or suffix:
 * `embeddinggemma` → `gemma`, `codellama` → `llama`, `qwen3vl` → `qwen`.
 * Only names of four or more characters are used, so short slugs such as `yi`
 * or `o1` cannot match inside unrelated words.
 */
function knownFamilies(manifest) {
    const cached = familyCache.get(manifest);
    if (cached)
        return cached;
    const families = new Set();
    for (const slug of manifest)
        if (slug.length >= 4)
            families.add(slug);
    for (const needle of Object.keys(FALLBACK_SLUGS))
        if (needle.length >= 4)
            families.add(needle);
    for (const needle of Object.keys(SLUG_ALIASES))
        if (needle.length >= 4)
            families.add(needle);
    for (const targets of Object.values(FAMILY_TARGETS)) {
        for (const target of targets)
            if (target.length >= 4)
                families.add(target);
    }
    const ordered = [...families].sort((a, b) => b.length - a.length);
    familyCache.set(manifest, ordered);
    return ordered;
}
/** Families found at the start or end of a longer token, longest first. */
function embeddedTokens(tokens, manifest) {
    const families = knownFamilies(manifest);
    const found = [];
    for (const token of tokens) {
        if (token.length <= 4)
            continue;
        for (const family of families) {
            if (family.length >= token.length)
                continue;
            if (token.startsWith(family) || token.endsWith(family))
                found.push(family);
        }
    }
    return [...new Set(found)];
}
function manifestMatch(manifest, values, tokens) {
    for (const value of values) {
        const slug = manifestSlug(manifest, value);
        if (slug)
            return slug;
    }
    for (const token of tokenVariants(tokens)) {
        if (!isCandidateToken(token))
            continue;
        const slug = manifestSlug(manifest, token);
        if (slug)
            return slug;
    }
    return null;
}
function manifestEmbedded(manifest, tokens) {
    for (const value of embeddedTokens(tokenVariants(tokens), manifest)) {
        const direct = manifestSlug(manifest, value);
        if (direct)
            return direct;
        const fallback = fallbackSlug(value);
        if (fallback) {
            const slug = manifestSlug(manifest, fallback.slug);
            if (slug)
                return slug;
        }
    }
    return null;
}
/** `bge-m3-rus1` → [`bge-m3-rus1`, `bge-m3`, `bge`]. */
function trimmedPrefixes(value) {
    const parts = value.split("-").filter(Boolean);
    const out = [];
    for (let n = parts.length; n >= 1; n -= 1)
        out.push(parts.slice(0, n).join("-"));
    return out;
}
/**
 * Lab slugs from the models.dev index, in lookup order. A custom suffix such as
 * `-rus1` is dropped one `-segment` at a time until something matches, so
 * `bge-m3-rus1` still finds `bge-m3` → `baai`.
 */
function fromIndex(index, scope) {
    const labs = [];
    const seen = new Set();
    for (const value of scope.values) {
        for (const variant of trimmedPrefixes(value)) {
            if (seen.has(variant))
                continue;
            seen.add(variant);
            const slug = index[variant];
            if (!slug)
                continue;
            const lab = canonicalSlug(slug);
            if (lab && !labs.includes(lab))
                labs.push(lab);
        }
    }
    return labs;
}
function fromFallback(manifest, scope) {
    let best = null;
    const values = [
        ...scope.values,
        ...tokenVariants(scope.tokens),
        ...tokenVariants(scope.extraTokens),
        ...embeddedTokens(tokenVariants(scope.tokens), manifest),
        ...embeddedTokens(tokenVariants(scope.extraTokens), manifest),
    ];
    for (const value of values) {
        const match = fallbackSlug(value);
        if (match && (best === null || match.length > best.length))
            best = match;
    }
    return best;
}
function resolveScope(scope, manifest, index) {
    // Step A: a family/brand token that Lobe ships as its own monochrome icon.
    const direct = manifestMatch(manifest, scope.values, scope.tokens);
    if (direct)
        return { lobe: direct };
    // `name` and `owned_by` are reserved hints. They are checked before the
    // loose models.dev lookup, so a brand that exists only in the display name
    // is not lost to a generic trimmed id prefix such as `custom`.
    const extra = manifestMatch(manifest, [], scope.extraTokens);
    if (extra)
        return { lobe: extra, lab: canonicalSlug(extra) };
    const extraEmbedded = manifestEmbedded(manifest, scope.extraTokens);
    if (extraEmbedded)
        return { lobe: extraEmbedded, lab: canonicalSlug(extraEmbedded) };
    // Step B: the models.dev lab slug. It wins over a glued family inside the
    // token, so `bge-multilingual-gemma2` stays with BAAI rather than Gemma.
    const labs = fromIndex(index, scope);
    for (const lab of labs) {
        const lobe = manifestSlug(manifest, lab);
        if (lobe)
            return { lobe, lab };
    }
    // Step A2: a known family glued into a longer id token:
    // `embeddinggemma` → `gemma`, `qwen3` → `qwen`, `deepseekr1` → `deepseek`.
    const embedded = manifestEmbedded(manifest, scope.tokens);
    if (embedded)
        return { lobe: embedded, lab: canonicalSlug(embedded) };
    // Step C: the small built-in fallback, again preferring a real Lobe icon.
    const fallback = fromFallback(manifest, scope);
    const fallbackLab = fallback ? canonicalSlug(fallback.slug) : "";
    if (fallbackLab) {
        const lobe = manifestSlug(manifest, fallbackLab);
        if (lobe)
            return { lobe, lab: fallbackLab };
    }
    const lab = labs[0] || fallbackLab;
    return lab ? { lab } : {};
}
/**
 * Resolves a `(model, providerId)` pair against the cached metadata.
 * `manifest` is the set of monochrome Lobe slugs; `index` maps normalised
 * models.dev ids to lab slugs.
 *
 * The model itself always decides the icon first: only the id part after the
 * last `/` (plus `name` and `owned_by`) is checked, so `z-ai/glm-5.3` and
 * `glm-5.3` resolve the same way. The vendor prefix before `/` and the
 * provider id are fallbacks for models the metadata does not recognise.
 */
export function resolveVendor(model, providerId, manifest, index) {
    const candidates = modelCandidates(model);
    const modelResult = resolveScope(candidates.model, manifest, index);
    if (modelResult.lobe)
        return { slug: modelResult.lobe, source: "lobe" };
    const prefixResult = candidates.prefix
        ? resolveScope(candidates.prefix, manifest, index)
        : {};
    const provider = providerId.trim();
    const providerResult = provider
        ? resolveScope(scopeOf(provider), manifest, index)
        : {};
    // The model itself wins over the vendor prefix even when it only resolved
    // to a models.dev lab slug. The prefix and provider are real fallbacks only
    // when the model id carries no known family at all.
    if (!modelResult.lab) {
        if (prefixResult.lobe)
            return { slug: prefixResult.lobe, source: "lobe" };
        if (providerResult.lobe)
            return { slug: providerResult.lobe, source: "lobe" };
    }
    // Step D: a monochrome models.dev logo for the best lab slug found.
    const labs = [
        ...new Set([modelResult.lab, prefixResult.lab, providerResult.lab].filter((value) => Boolean(value))),
    ];
    const primary = labs[0];
    if (!primary)
        return null;
    const alternates = labs.slice(1);
    return {
        slug: primary,
        source: "models",
        ...(alternates.length > 0 ? { alternates } : {}),
    };
}
function isSvg(body) {
    const lower = body.toLowerCase();
    if (lower.includes("<!doctype html") || lower.includes("<html"))
        return false;
    return lower.includes("<svg");
}
/** Refuses rasters embedded in an SVG and anything executable. */
function isMonochrome(svg) {
    const lower = svg.toLowerCase();
    return !lower.includes("<script") && !lower.includes("<foreignobject") && !lower.includes("<image");
}
/** models.dev answers 200 with this generic mark for vendors it does not ship. */
function isModelsPlaceholder(svg) {
    return svg.includes("M9.8132 15.9038L9 18.75");
}
async function fetchSvg(url) {
    try {
        const response = await fetch(url, {
            redirect: "follow",
            headers: { accept: "image/svg+xml,image/*;q=0.8" },
            signal: AbortSignal.timeout(ICON_TIMEOUT_MS),
        });
        if (!response.ok)
            return null;
        const body = await response.text();
        if (!body || !isSvg(body) || !isMonochrome(body))
            return null;
        return body;
    }
    catch {
        return null;
    }
}
function iconFile(pluginDir, slug) {
    return path.join(iconDirectory(pluginDir), `${slug}.svg`);
}
function findIcon(pluginDir, slug) {
    const file = iconFile(pluginDir, slug);
    if (!fs.existsSync(file))
        return null;
    try {
        const body = fs.readFileSync(file, "utf8");
        if (!isSvg(body) || !isMonochrome(body)) {
            fs.rmSync(file, { force: true });
            return null;
        }
        return file;
    }
    catch {
        return null;
    }
}
function writeIcon(pluginDir, slug, svg) {
    if (!isSvg(svg) || !isMonochrome(svg))
        return false;
    const dir = ensureIconDirectory(pluginDir);
    const file = path.join(dir, `${slug}.svg`);
    const temp = `${file}.${process.pid}.tmp`;
    try {
        fs.writeFileSync(temp, svg, "utf8");
        fs.rmSync(file, { force: true });
        fs.renameSync(temp, file);
        return true;
    }
    catch {
        try {
            fs.rmSync(temp, { force: true });
        }
        catch {
            // Nothing else to clean up.
        }
        return false;
    }
}
function readIcon(pluginDir, slug) {
    const file = findIcon(pluginDir, slug);
    if (!file)
        return null;
    try {
        return { type: "svg", content: fs.readFileSync(file, "utf8") };
    }
    catch {
        return null;
    }
}
/** Reads the primary slug, then any alternate that was cached earlier. */
function readResolutionIcon(pluginDir, resolution) {
    const primary = readIcon(pluginDir, resolution.slug);
    if (primary)
        return primary;
    for (const slug of resolution.alternates ?? []) {
        const alternate = readIcon(pluginDir, slug);
        if (alternate)
            return alternate;
    }
    return null;
}
async function downloadIcon(pluginDir, resolution) {
    const slugs = [resolution.slug, ...(resolution.alternates ?? [])];
    for (const slug of slugs) {
        const lobe = LOBE_ICON_URLS(slug);
        const models = MODELS_LOGO_URL(slug);
        const urls = resolution.source === "lobe" ? [...lobe, models] : [models, ...lobe];
        for (const url of urls) {
            const svg = await fetchSvg(url);
            if (!svg)
                continue;
            if (url === models && isModelsPlaceholder(svg))
                continue;
            // Cache under the primary slug: the window looks the icon up by the
            // resolution, not by the source that happened to answer.
            if (writeIcon(pluginDir, resolution.slug, svg))
                return;
        }
    }
}
/** Icons already cached on disk. Never touches the network. */
export function cachedIcons(pluginDir, requests) {
    ensureCacheVersion(pluginDir);
    scheduleMetadataRefresh(pluginDir);
    const manifest = new Set(readManifest(pluginDir).slugs);
    const index = readIndex(pluginDir).entries;
    const icons = {};
    for (const request of requests) {
        const resolution = resolveVendor(request.model, request.providerId, manifest, index);
        const icon = resolution ? readResolutionIcon(pluginDir, resolution) : null;
        if (icon) {
            icons[request.model.id] = icon;
            continue;
        }
        // A cache filled by the old resolver used the raw vendor token as the file
        // name (`claude.svg`, `openai.svg`), so try the model tokens before giving
        // up. The files are still monochrome SVGs.
        const candidates = modelCandidates(request.model);
        const legacy = [
            ...candidates.model.values,
            ...candidates.model.tokens,
            ...candidates.model.extraTokens,
            ...(candidates.prefix?.values ?? []),
        ]
            .filter((value) => /^[a-z0-9][a-z0-9._-]*$/.test(value))
            .map((value) => readIcon(pluginDir, value))
            .find((value) => value !== null);
        if (legacy)
            icons[request.model.id] = legacy;
    }
    return icons;
}
/**
 * Resolves every request, downloads the missing logos in parallel, then reads
 * the cache back. A failed download leaves no file behind, so it is retried on
 * the next fetch instead of being served as a valid icon.
 */
export async function ensureIcons(pluginDir, requests) {
    ensureCacheVersion(pluginDir);
    const [manifestCache, indexCache] = await Promise.all([
        loadManifest(pluginDir, true),
        loadIndex(pluginDir, true),
    ]);
    const manifest = new Set(manifestCache.slugs);
    const index = indexCache.entries;
    const resolutions = new Map();
    for (const request of requests) {
        resolutions.set(request.model.id, resolveVendor(request.model, request.providerId, manifest, index));
    }
    const unique = new Map();
    for (const resolution of resolutions.values()) {
        if (resolution)
            unique.set(resolution.slug, resolution);
    }
    const missing = [...unique.values()].filter((resolution) => {
        const slugs = [resolution.slug, ...(resolution.alternates ?? [])];
        return slugs.every((slug) => findIcon(pluginDir, slug) === null);
    });
    await Promise.allSettled(missing.map((resolution) => downloadIcon(pluginDir, resolution)));
    const icons = {};
    for (const [modelId, resolution] of resolutions) {
        if (!resolution)
            continue;
        const icon = readResolutionIcon(pluginDir, resolution);
        if (icon)
            icons[modelId] = icon;
    }
    return icons;
}
