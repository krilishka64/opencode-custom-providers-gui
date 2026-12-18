#!/usr/bin/env node
/**
 * Removes this plugin folder from the global OpenCode config.
 *
 * Only the `plugins` array is touched, through `jsonc-parser`, so comments and
 * unrelated settings stay exactly as they were. The project folder itself is
 * left alone: delete it by hand once OpenCode no longer loads it.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { applyEdits, modify, parse, printParseErrorCode } from "jsonc-parser"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "..")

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

  if (!fs.existsSync(file)) {
    console.log("")
    console.log(`✓ Nothing to do: ${file} does not exist.`)
    console.log("")
    return
  }

  const text = fs.readFileSync(file, "utf8")
  const errors = []
  const data = parse(text, errors, { allowTrailingComma: true, disallowComments: false })
  if (errors.length > 0) {
    const first = errors[0]
    throw new Error(`cannot parse ${file}: ${printParseErrorCode(first.error)} at offset ${first.offset}`)
  }

  const plugins = typeof data === "object" && data !== null ? data.plugins : undefined
  if (!Array.isArray(plugins)) {
    console.log("")
    console.log(`✓ Nothing to do: "plugins" is missing or empty in ${file}.`)
    console.log("")
    return
  }

  const indexes = []
  plugins.forEach((entry, index) => {
    if (typeof entry === "string" && samePath(entry, ROOT)) indexes.push(index)
  })

  if (indexes.length === 0) {
    console.log("")
    console.log(`✓ Nothing to do: this plugin is not listed in ${file}.`)
    console.log("")
    return
  }

  const eol = text.includes("\r\n") ? "\r\n" : "\n"
  const formattingOptions = { insertSpaces: true, tabSize: 2, eol }

  // Highest index first: earlier offsets stay valid while the text is edited.
  let next = text
  for (const index of indexes.sort((left, right) => right - left)) {
    next = applyEdits(next, modify(next, ["plugins", index], undefined, { formattingOptions }))
  }

  fs.copyFileSync(file, `${file}.bak`)
  fs.writeFileSync(file, next, "utf8")

  console.log("")
  console.log(`✓ Uninstalled: removed from "plugins" in ${file}`)
  console.log("")
  console.log("Restart OpenCode Desktop. The project folder can now be deleted by hand.")
  console.log(`A backup of the previous config is at ${file}.bak`)
  console.log("")
}

try {
  main()
} catch (cause) {
  console.error("")
  console.error(`✗ Remove failed: ${cause instanceof Error ? cause.message : String(cause)}`)
  console.error("")
  process.exitCode = 1
}
