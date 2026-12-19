#!/usr/bin/env node
/**
 * Builds the release archive.
 *
 * The archive is what users install: it carries the compiled server half
 * (`dist/`), the window half (`gui/`) and the install scripts, so a fresh
 * folder needs only `pnpm install --prod` and no compiler. Sources, the vendor
 * icon cache, screenshots, `node_modules` and the archive itself stay out.
 */
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "..")

const ROOT_FILES = ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "README.md", "LICENSE"]
const HALVES = ["dist", "gui", "scripts"]

/** The files a runnable folder must ship with. */
const REQUIRED = ["dist/index.js", "dist/contract.js", "gui/plugin.toml", "gui/init.ts"]

function readVersion(file) {
  return JSON.parse(fs.readFileSync(file, "utf8")).version
}

function manifestVersion() {
  const text = fs.readFileSync(path.join(ROOT, "gui", "plugin.toml"), "utf8")
  const match = /^\s*version\s*=\s*"([^"]+)"/m.exec(text)
  if (!match) throw new Error("gui/plugin.toml has no version line")
  return match[1]
}

/**
 * `1.0.3c` and `1.0.3-c` are the same release: TOML keeps the dash because a
 * bare suffix is not valid semver there.
 */
function normalise(value) {
  return String(value).trim().replace(/^v/i, "").replace(/^(\d+\.\d+\.\d+)-([0-9a-z])/i, "$1$2")
}

function run(command, args) {
  const line = [command, ...args].join(" ")
  console.log(`→ ${line}`)
  // A single shell string: Windows needs the shell to find `pnpm.cmd`, and
  // passing an argument array alongside the shell is deprecated.
  const result = spawnSync(line, { cwd: ROOT, stdio: "inherit", shell: true })
  if (result.status !== 0) {
    throw new Error(`${line} failed with exit code ${result.status ?? "unknown"}`)
  }
}

function copyInto(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.cpSync(from, to, { recursive: true })
}

function zip(stage, output) {
  fs.rmSync(output, { force: true })
  if (process.platform === "win32") {
    const quote = (value) => value.replace(/'/g, "''")
    execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Compress-Archive -LiteralPath '${quote(stage)}' -DestinationPath '${quote(output)}' -CompressionLevel Optimal -Force`,
      ],
      { stdio: "inherit" },
    )
    return
  }
  execFileSync("zip", ["-qr", "-X", output, path.basename(stage)], { cwd: path.dirname(stage), stdio: "inherit" })
}

function main() {
  const packageVersion = readVersion(path.join(ROOT, "package.json"))
  const tomlVersion = manifestVersion()
  if (normalise(packageVersion) !== normalise(tomlVersion)) {
    throw new Error(
      `version mismatch: package.json has "${packageVersion}", gui/plugin.toml has "${tomlVersion}". ` +
        "Set both to the same release before packing.",
    )
  }

  run("pnpm", ["run", "typecheck"])
  run("pnpm", ["run", "build"])

  const missing = REQUIRED.filter((rel) => !fs.existsSync(path.join(ROOT, rel)))
  if (missing.length > 0) throw new Error(`build finished but these are missing: ${missing.join(", ")}`)

  const name = `opencode-custom-providers-gui-${packageVersion}`
  const stageRoot = path.join(os.tmpdir(), `ocp-pack-${process.pid}`)
  const stage = path.join(stageRoot, name)
  fs.rmSync(stageRoot, { recursive: true, force: true })
  fs.mkdirSync(stage, { recursive: true })

  try {
    for (const file of ROOT_FILES) {
      const source = path.join(ROOT, file)
      if (fs.existsSync(source)) copyInto(source, path.join(stage, file))
    }
    for (const dir of HALVES) copyInto(path.join(ROOT, dir), path.join(stage, dir))

    const output = path.join(ROOT, `${name}.zip`)
    zip(stage, output)

    const size = fs.statSync(output).size
    let files = 0
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(path.join(dir, entry.name))
        else files += 1
      }
    }
    walk(stage)

    console.log("")
    console.log(`✓ ${path.basename(output)}`)
    console.log(`  ${files} files, ${(size / 1024 / 1024).toFixed(2)} MB`)
    console.log(`  ${output}`)
    console.log("")
  } finally {
    fs.rmSync(stageRoot, { recursive: true, force: true })
  }
}

try {
  main()
} catch (cause) {
  console.error("")
  console.error(`✗ Pack failed: ${cause instanceof Error ? cause.message : String(cause)}`)
  console.error("")
  process.exitCode = 1
}