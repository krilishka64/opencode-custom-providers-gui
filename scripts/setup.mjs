#!/usr/bin/env node
/**
 * Registers this plugin folder in the global OpenCode config.
 *
 * The config is JSONC, so it is edited with `jsonc-parser`: only the `plugins`
 * array changes, and comments, formatting and unrelated settings survive.
 */
import { execSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { applyEdits, modify, parse, printParseErrorCode } from "jsonc-parser"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "..")
const BASE_CONFIG = `${JSON.stringify({ $schema: "https://opencode.ai/config.json" }, null, 2)}\n`

/** The plugin path as it is written to the config: forward slashes everywhere. */
const PLUGIN_PATH = ROOT.split(path.sep).join("/")

function globalConfigPath() {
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

function isBuilt() {
  // The server half is compiled to dist/index.js. The window half is plain
  // Psychoscript loaded from gui/ and needs no build step.
  return (
    fs.existsSync(path.join(ROOT, "dist", "index.js")) &&
    fs.existsSync(path.join(ROOT, "gui", "plugin.toml")) &&
    fs.existsSync(path.join(ROOT, "gui", "init.ts"))
  )
}

function packageManager() {
  const agent = (process.env.npm_config_user_agent ?? "").split("/")[0]
  if (agent === "pnpm" || agent === "yarn" || agent === "bun") return agent
  if (fs.existsSync(path.join(ROOT, "pnpm-lock.yaml"))) return "pnpm"
  if (fs.existsSync(path.join(ROOT, "bun.lockb")) || fs.existsSync(path.join(ROOT, "bun.lock"))) return "bun"
  if (fs.existsSync(path.join(ROOT, "yarn.lock"))) return "yarn"
  return "npm"
}

function build() {
  const manager = packageManager()
  const command = manager === "yarn" ? "yarn build" : `${manager} run build`
  console.log(`→ dist/ is missing, building with: ${command}`)
  execSync(command, { cwd: ROOT, stdio: "inherit" })
  if (!isBuilt()) throw new Error("build finished but dist/index.js or gui/plugin.toml is missing")
}

function readConfig(file) {
  if (!fs.existsSync(file)) return { text: BASE_CONFIG, exists: false }
  return { text: fs.readFileSync(file, "utf8"), exists: true }
}

function parseConfig(text, file) {
  const errors = []
  const data = parse(text, errors, { allowTrailingComma: true, disallowComments: false })
  if (errors.length > 0) {
    const first = errors[0]
    throw new Error(`cannot parse ${file}: ${printParseErrorCode(first.error)} at offset ${first.offset}`)
  }
  return data
}

/** Paths are compared the way the OS compares them: resolved and case-folded on Windows. */
function samePath(left, right) {
  const normalise = (value) => {
    const resolved = path.resolve(value).split(path.sep).join("/")
    return process.platform === "win32" ? resolved.toLowerCase() : resolved
  }
  return normalise(left) === normalise(right)
}

function main() {
  const file = globalConfigPath()
  const doc = readConfig(file)
  const data = parseConfig(doc.text, file)

  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error(`${file} does not contain a JSON object`)
  }

  const plugins = data.plugins
  if (plugins !== undefined && !Array.isArray(plugins)) {
    throw new Error(`"plugins" in ${file} is not an array; fix it by hand, then run setup again`)
  }

  const existing = Array.isArray(plugins) ? plugins : []
  const already = existing.some((entry) => typeof entry === "string" && samePath(entry, ROOT))

  let next = doc.text
  if (!already) {
    const eol = doc.text.includes("\r\n") ? "\r\n" : "\n"
    const formattingOptions = { insertSpaces: true, tabSize: 2, eol }
    const edits = Array.isArray(plugins)
      ? modify(doc.text, ["plugins", -1], PLUGIN_PATH, {
          formattingOptions,
          isArrayInsertion: true,
        })
      : modify(doc.text, ["plugins"], [PLUGIN_PATH], { formattingOptions })
    next = applyEdits(doc.text, edits)

    fs.mkdirSync(path.dirname(file), { recursive: true })
    if (doc.exists) fs.copyFileSync(file, `${file}.bak`)
    fs.writeFileSync(file, next, "utf8")
  }

  console.log("")
  if (already) {
    console.log(`✓ Already installed: ${PLUGIN_PATH}`)
  } else {
    console.log(`✓ Installed: ${PLUGIN_PATH}`)
    console.log(`  Added to "plugins" in ${file}`)
  }
  console.log("")
  console.log("Restart OpenCode Desktop, then open Settings → Custom Providers.")
  console.log("")
}

try {
  if (!isBuilt()) build()
  main()
} catch (cause) {
  console.error("")
  console.error(`✗ Setup failed: ${cause instanceof Error ? cause.message : String(cause)}`)
  console.error("")
  process.exitCode = 1
}
