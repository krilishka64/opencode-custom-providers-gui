#!/usr/bin/env node
/**
 * Installs a newer release of this plugin next to the current folder.
 *
 * The script never overwrites the current folder: it unpacks the archive into
 * `<parent>/opencode-custom-providers-gui-<version>`, installs its dependencies,
 * and only then points the global OpenCode config at the new folder. A release
 * archive ships `dist/`, so it needs `pnpm install --prod` alone; a source
 * checkout falls back to install, typecheck and build. The config is JSONC and
 * is edited with `jsonc-parser`, so comments, formatting and unrelated keys
 * survive. Nothing is written to the config until the new folder is ready.
 */
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createInterface } from "node:readline/promises"
import { fileURLToPath } from "node:url"
import { applyEdits, modify, parse, printParseErrorCode } from "jsonc-parser"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "..")
const BASE_CONFIG = `${JSON.stringify({ $schema: "https://opencode.ai/config.json" }, null, 2)}\n`

// A version is `major.minor.patch` plus an optional suffix, either attached
// (`1.0.3a`) or dash-separated (`1.0.3-beta.1`). The bare `.zip` extension is
// never taken for a suffix.
const VERSION_SOURCE = String.raw`v?(\d+)\.(\d+)\.(\d+)(?:([a-z][0-9a-z]*)|-([0-9a-z]+(?:[.-][0-9a-z]+)*))?`
const ARCHIVE_NAME = new RegExp(`^opencode-custom-providers-gui-${VERSION_SOURCE}\\.zip$`, "i")
const VERSION_PATTERN = new RegExp(VERSION_SOURCE, "i")
const PLUGIN_FOLDER = /^opencode-custom-providers-gui/i

const args = process.argv.slice(2)
const force = args.includes("--force")
const explicitArchive = args.find((value) => !value.startsWith("--")) ?? null

export function parseVersion(value) {
  // Strip the archive extension first so a dash suffix cannot swallow it.
  const match = VERSION_PATTERN.exec(value.replace(/\.zip$/i, ""))
  if (!match) return null
  // Keep the dash of a dash-separated suffix so formatting round-trips it.
  const suffix = match[4] ? match[4].toLowerCase() : match[5] ? `-${match[5].toLowerCase()}` : ""
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], suffix }
}

export function formatVersion(version) {
  return `${version.core.join(".")}${version.suffix}`
}

/**
 * A suffix builds on the plain release (`1.0.3` < `1.0.3a` < `1.0.3b`), and
 * the next patch wins over any suffix (`1.0.3b` < `1.0.4`).
 */
export function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left.core[index] !== right.core[index]) return left.core[index] - right.core[index]
  }
  if (left.suffix === right.suffix) return 0
  return left.suffix < right.suffix ? -1 : 1
}

function currentVersion() {
  const file = path.join(ROOT, "package.json")
  const data = JSON.parse(fs.readFileSync(file, "utf8"))
  const version = parseVersion(String(data.version ?? ""))
  if (!version) throw new Error(`cannot read a version from ${file}`)
  return version
}

function downloads() {
  return path.join(os.homedir(), "Downloads")
}

/** Every `opencode-custom-providers-gui-<version>.zip` in Downloads. */
function localArchives() {
  const dir = downloads()
  if (!fs.existsSync(dir)) return []
  const found = []
  for (const name of fs.readdirSync(dir)) {
    if (!ARCHIVE_NAME.test(name)) continue
    const version = parseVersion(name)
    if (!version) continue
    found.push({ file: path.join(dir, name), version })
  }
  return found.sort((left, right) => compareVersions(right.version, left.version))
}

function pickArchive() {
  if (explicitArchive) {
    const file = path.resolve(explicitArchive)
    if (!fs.existsSync(file)) {
      return { error: `Archive not found: ${file}`, hint: "Pass the full path to a .zip file or drop it into Downloads." }
    }
    const version = parseVersion(path.basename(file))
    if (!version) {
      return { error: `Cannot read a version from ${path.basename(file)}`, hint: "Rename it like opencode-custom-providers-gui-1.0.3a.zip." }
    }
    return { file, version }
  }

  const found = localArchives()
  if (found.length === 0) {
    return { error: `No opencode-custom-providers-gui-*.zip in ${downloads()}`, hint: "Download a release archive or pass a path: pnpm run update -- \"C:\\path\\to.zip\"" }
  }
  return found[0]
}

function powershell(script, options = {}) {
  return execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
    ...options,
  })
}

/** Process names that look like OpenCode Desktop or its CLI. */
function runningProcesses() {
  if (process.platform !== "win32") return []
  try {
    const output = powershell(
      "Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like '*opencode*' } | Select-Object -ExpandProperty ProcessName -Unique",
    )
    return [...new Set(output.split(/\r?\n/).map((name) => name.trim()).filter(Boolean))]
  } catch {
    return []
  }
}

function closeProcesses(names) {
  const list = names.map((name) => `'${name.replace(/'/g, "''")}'`).join(", ")
  powershell(
    `$names = @(${list}); Get-Process -Name $names -ErrorAction SilentlyContinue | ForEach-Object { $_.CloseMainWindow() | Out-Null }; Start-Sleep -Seconds 2; Get-Process -Name $names -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue`,
    { stdio: "inherit" },
  )
}

async function stopOpenCode() {
  const names = runningProcesses()
  if (names.length === 0) return true

  console.log(`OpenCode is running: ${names.join(", ")}`)
  if (!force) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout })
    const answer = await prompt.question("Close OpenCode? [y/N] ")
    prompt.close()
    if (!/^y(es)?$/i.test(answer.trim())) {
      console.log("")
      console.log("Close OpenCode by hand, then run the update again.")
      console.log("")
      return false
    }
  }

  console.log("→ Closing OpenCode…")
  closeProcesses(names)
  return true
}

function extract(archive, parentDir) {
  const temp = path.join(parentDir, `.opencode-update-${process.pid}`)
  fs.rmSync(temp, { recursive: true, force: true })
  fs.mkdirSync(temp, { recursive: true })

  const quote = (value) => value.replace(/'/g, "''")
  console.log(`→ Extracting ${path.basename(archive)}`)
  try {
    powershell(`Expand-Archive -LiteralPath '${quote(archive)}' -DestinationPath '${quote(temp)}' -Force`, {
      stdio: "inherit",
    })
  } catch (cause) {
    fs.rmSync(temp, { recursive: true, force: true })
    throw cause
  }

  const entries = fs.readdirSync(temp)
  const single = entries.length === 1 && fs.statSync(path.join(temp, entries[0])).isDirectory()
  return { temp, source: single ? path.join(temp, entries[0]) : temp }
}

function move(source, target, temp) {
  try {
    fs.renameSync(source, target)
  } catch {
    fs.cpSync(source, target, { recursive: true })
  }
  fs.rmSync(temp, { recursive: true, force: true })
}

function copyIcons(target) {
  const from = path.join(ROOT, "assets", "vendor-icons")
  if (!fs.existsSync(from)) return false
  const to = path.join(target, "assets", "vendor-icons")
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.cpSync(from, to, { recursive: true })
  return true
}

function run(command, commandArgs, cwd) {
  console.log(`→ ${command} ${commandArgs.join(" ")}`)
  const result = spawnSync(command, commandArgs, { cwd, stdio: "inherit", shell: true })
  if (result.status !== 0) {
    throw new Error(`${command} ${commandArgs.join(" ")} failed with exit code ${result.status ?? "unknown"}`)
  }
}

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

/** True for any plugins entry that points at a copy of this plugin. */
function isPluginEntry(entry) {
  if (typeof entry !== "string") return false
  const base = entry.split(/[\\/]/).filter(Boolean).pop() ?? ""
  return PLUGIN_FOLDER.test(base)
}

/** Replaces the old plugin entry, appends when missing, drops duplicate entries. */
function pointConfigAt(file, target) {
  const pluginPath = target.split(path.sep).join("/")
  const exists = fs.existsSync(file)
  const text = exists ? fs.readFileSync(file, "utf8") : BASE_CONFIG

  const errors = []
  const data = parse(text, errors, { allowTrailingComma: true, disallowComments: false })
  if (errors.length > 0) {
    const first = errors[0]
    throw new Error(`cannot parse ${file}: ${printParseErrorCode(first.error)} at offset ${first.offset}`)
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error(`${file} does not contain a JSON object`)
  }

  const plugins = data.plugins
  if (plugins !== undefined && !Array.isArray(plugins)) {
    throw new Error(`"plugins" in ${file} is not an array; fix it by hand, then run the update again`)
  }

  const eol = text.includes("\r\n") ? "\r\n" : "\n"
  const formattingOptions = { insertSpaces: true, tabSize: 2, eol }

  let next = text
  const indexes = Array.isArray(plugins)
    ? plugins.map((entry, index) => (isPluginEntry(entry) ? index : -1)).filter((index) => index >= 0)
    : []

  if (!Array.isArray(plugins)) {
    next = applyEdits(next, modify(next, ["plugins"], [pluginPath], { formattingOptions }))
  } else if (indexes.length === 0) {
    next = applyEdits(
      next,
      modify(next, ["plugins", -1], pluginPath, { formattingOptions, isArrayInsertion: true }),
    )
  } else {
    // Highest index first: earlier offsets stay valid while the text is edited.
    const sorted = [...indexes].sort((left, right) => right - left)
    const kept = sorted[0]
    for (const index of sorted.slice(1)) {
      next = applyEdits(next, modify(next, ["plugins", index], undefined, { formattingOptions }))
    }
    next = applyEdits(next, modify(next, ["plugins", kept], pluginPath, { formattingOptions }))
  }

  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (exists) fs.copyFileSync(file, `${file}.bak`)
  fs.writeFileSync(file, next, "utf8")

  return { configPath: file, backupPath: exists ? `${file}.bak` : null }
}

/** Whether a folder can run as is: compiled server half plus the window half. */
function isReady(dir) {
  return ["dist/index.js", "dist/contract.js", "gui/plugin.toml", "gui/init.ts"].every((rel) =>
    fs.existsSync(path.join(dir, rel)),
  )
}

async function main() {
  const current = currentVersion()
  console.log(`Current version: ${formatVersion(current)}`)

  const archive = pickArchive()
  if (archive.error) {
    console.log("")
    console.log(`✓ Nothing to do: ${archive.error}`)
    if (archive.hint) console.log(`  ${archive.hint}`)
    console.log("")
    return
  }

  if (compareVersions(archive.version, current) <= 0) {
    console.log("")
    console.log(`✓ Nothing to do: ${path.basename(archive.file)} is ${formatVersion(archive.version)}, current is ${formatVersion(current)}.`)
    console.log("")
    return
  }

  const version = formatVersion(archive.version)
  const parentDir = path.dirname(ROOT)
  const target = path.join(parentDir, `opencode-custom-providers-gui-${version}`)

  if (fs.existsSync(target)) {
    console.log("")
    console.log(`✗ ${target} already exists; nothing was changed.`)
    console.log("  Move or delete it by hand, then run the update again.")
    console.log("")
    process.exitCode = 1
    return
  }

  if (!(await stopOpenCode())) return

  const { temp, source } = extract(archive.file, parentDir)
  try {
    move(source, target, temp)
    if (copyIcons(target)) console.log("→ Copied the vendor icon cache")

    console.log("")
    if (isReady(target)) {
      // A release archive already carries the compiled server half, so the
      // install is the whole job: no compiler, no typecheck, no build.
      run("pnpm", ["install", "--prod"], target)
    } else {
      run("pnpm", ["install"], target)
      run("pnpm", ["run", "typecheck"], target)
      run("pnpm", ["run", "build"], target)
    }
    if (!isReady(target)) throw new Error(`the new folder is not runnable: ${target}`)
    console.log("")
  } catch (cause) {
    // The half-built folder would block the next run: drop it, the old one stays.
    fs.rmSync(target, { recursive: true, force: true })
    throw cause
  }

  const { configPath, backupPath } = pointConfigAt(globalConfigPath(), target)

  console.log(`✓ Updated ${formatVersion(current)} → ${version}`)
  console.log(`  New folder: ${target}`)
  console.log(`  Plugin path in: ${configPath}`)
  if (backupPath) console.log(`  Backup: ${backupPath}`)
  console.log("")
  console.log("Restart OpenCode Desktop, then open Settings → Custom Providers.")
  console.log(`The old folder ${ROOT} can be deleted by hand once the new version runs.`)
  console.log("")
}

function invokedDirectly() {
  if (typeof process.argv[1] !== "string") return false
  const run = path.resolve(process.argv[1])
  const self = path.resolve(fileURLToPath(import.meta.url))
  return process.platform === "win32" ? run.toLowerCase() === self.toLowerCase() : run === self
}

if (invokedDirectly()) {
  try {
    await main()
  } catch (cause) {
    console.error("")
    console.error(`✗ Update failed: ${cause instanceof Error ? cause.message : String(cause)}`)
    console.error("  The global config was not changed.")
    console.error("")
    process.exitCode = 1
  }
}