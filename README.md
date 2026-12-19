# OpenCode Custom Providers GUI

A settings tab for **[OpenCode Desktop](https://opencode.ai)** that manages
OpenAI-compatible custom providers from the UI instead of hand-editing JSON.

## Screenshots

The plugin interface ships in English and Russian (EN / RU) and follows the
language selected in OpenCode settings. The screenshots below use the Russian
localization.

### Providers overview

![Providers Overview](./docs/preview-1.png)

Main settings tab showing configured OpenAI-compatible providers.

### Provider configuration

![Provider Configuration](./docs/preview-2.png)

Provider editing form with Display Name, Provider ID, Base URL, and masked API
Key fields.

### Model fetching and vendor icons

![Model Fetching & Vendor Icons](./docs/preview-3.png)

Model search, connection testing, and fetched model list with auto-downloaded
vendor logos.

### Selected models and actions

![Selected Models & Actions](./docs/preview-4.png)

Managing selected models and saving or deleting a provider configuration.

## Features

- **`Custom Providers` tab under Settings.** Create, edit and delete custom
  providers without leaving the app: display name, provider ID, base URL and API
  key. Built-in provider IDs are rejected, so an existing provider is never
  shadowed by accident.
- **Fetch Models.** Reads `GET <baseURL>/models` with your API key, retrying
  `<baseURL>/v1/models` when the API answers `404`, and lists what the provider
  actually serves.
- **Search and bulk selection.** Filter the fetched list, select or deselect
  everything visible, and add model IDs by hand when an API does not expose a
  list.
- **Connection test.** Checks the endpoint and reports the HTTP status and how
  many models were found before you save anything.
- **Automatic monochrome vendor icons.** Every model row shows the vendor
  logo, resolved from the model id, name, `owned_by` field and provider id. A
  cached Lobe Icons manifest supplies the real monochrome slug set, a cached
  models.dev index maps model families to their lab (`nemotron` → `nvidia`),
  and a small built-in map covers the first offline run. `-color` and `-text`
  variants are never requested. Logos are cached locally and drawn as small
  tinted images next to each model. Vendors without a logo get the built-in
  models icon.
- **RU/EN localization.** The UI language follows the OpenCode interface
  language; the copy ships as `gui/locales/en.json` and `gui/locales/ru.json`.
- **Safe `opencode.json` editing.** The global config is parsed as JSONC and
  edited with `jsonc-parser`, so comments, formatting and keys this plugin does
  not know about are preserved. A `.bak` copy of the previous file is written
  next to it on every change.

## Requirements

- [OpenCode Desktop](https://opencode.ai) `2.6.4` or newer, with the
  Psychoscript GUI plugin API (manifest `contract = "1.22"`).
- Node.js 20+ and [pnpm](https://pnpm.io) (or `npm` / `bun`).

## Installation

### Clone the repository

```sh
git clone https://github.com/krilishka64/opencode-custom-providers-gui.git
cd opencode-custom-providers-gui
```

### Option 1: Automatic setup (Recommended)

Release archives already carry the compiled server half in `dist/`, so
installing needs no compiler: install the runtime dependency and let the setup
script register the folder.

```sh
pnpm install --prod
pnpm run setup

# or with npm
npm install --omit=dev
npm run setup

# or with bun
bun install --production
bun run setup
```

`setup` checks that `node_modules` holds the packages the plugin imports, runs
`pnpm install --prod` itself when they are missing, and adds the absolute path of
this folder to the `"plugins"` array of your global config (`$OPENCODE_CONFIG`,
else `$XDG_CONFIG_HOME/opencode/opencode.jsonc`, else
`~/.config/opencode/opencode.json`). The file is edited as JSONC, so existing
settings and comments are preserved, and the path is not added twice. When the
config does not exist yet, a minimal one is created. `dist/` is built only when
it is missing, which happens in a source checkout.

Then restart OpenCode Desktop and open **Settings → Custom Providers**.

### Option 2: Manual configuration

Install the runtime dependency. A source checkout also has to build the server
half; a release archive already contains it.

```sh
pnpm install --prod
pnpm run build   # source checkout only, when dist/ is missing
```

`dist/index.js` is the server part, which also owns the config file and HTTP
requests. The settings tab is plain Psychoscript in `gui/` (`plugin.toml`,
`init.ts` and `locales/`) and is loaded as-is, with no build step.

Then add the absolute path of this folder to the `"plugins"` array in your
global config at `~/.config/opencode/opencode.json`
(`%USERPROFILE%\.config\opencode\opencode.json` on Windows):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-custom-providers-gui"]
}
```

On Windows use forward slashes, for example
`"C:/absolute/path/to/opencode-custom-providers-gui"`.

Restart OpenCode Desktop, open **Settings → Custom Providers**, add a provider,
then press **Fetch Models**.

## Uninstall

Remove the plugin path from your OpenCode config:

```sh
bun run remove
# or: npm run remove
# or: pnpm run remove
```

The script deletes this folder's path from the `"plugins"` array (leaving the
rest of the config untouched) and writes a `.bak` copy next to it. Restart
OpenCode Desktop afterwards — the project folder can then be deleted by hand.

To uninstall a manually registered plugin, just remove its path from the
`"plugins"` array yourself.

## Updating

`update` accepts plain and letter-suffixed versions and an optional `v` prefix;
a letter suffix sorts after its base version and before the next patch release.

`update` installs a newer release next to the current folder and switches the
global config to it. The old folder is never overwritten or deleted, so it stays
as a rollback copy.

```sh
pnpm run update
```

- Without arguments it looks for `opencode-custom-providers-gui-*.zip` in your
  Downloads folder (a plain version, a letter-suffixed one and a `v` prefix are
  all accepted) and picks the highest version.
- Pass a path to use a specific archive:
  `pnpm run update -- "C:\path\to\opencode-custom-providers-gui-<version>.zip"`.
- If nothing newer is found, it exits without touching anything.
- If OpenCode Desktop is running, it asks before closing it; `--force` skips
  the question.
- The archive is unpacked into `opencode-custom-providers-gui-<version>` next to
  the current folder and the vendor icon cache is copied over. A release archive
  ships `dist/`, so only `pnpm install --prod` runs there; an archive without a
  compiled server half falls back to `pnpm install`, `pnpm run typecheck` and
  `pnpm run build`. Only when the new folder is runnable does the script rewrite
  the plugin path in the global config, removing any older
  `opencode-custom-providers-gui*` entry so no duplicate is left behind. A
  `.bak` copy of the config is written first.

After a successful update, restart OpenCode Desktop. The previous folder can be
deleted by hand once the new version runs.

## How it works

The settings tab never touches the filesystem or the network. It is declarative
Psychoscript in `gui/init.ts`, loaded by the desktop app from `gui/plugin.toml`,
and it calls the server half over the `custom-providers` RPC contract
(`src/contract.ts`). The server half owns the config file and every HTTP
request:

| File | Role |
| --- | --- |
| `gui/plugin.toml` | Psychoscript plugin manifest (id, version, entry, capabilities) |
| `gui/init.ts` | Settings tab, forms, model picker, vendor icons |
| `gui/locales/en.json`, `gui/locales/ru.json` | EN/RU copy, loaded by the host `I18n` service |
| `src/contract.ts` | RPC schemas shared by the window and the server half |
| `src/config.ts` | `opencode.json` reading/editing, model fetching, connection test |
| `src/icons.ts` | Monochrome SVG download, cache versioning and resolution |
| `src/vendors.ts` | Model → vendor slug mapping |
| `src/index.ts` | Server part: registers the plugin id and the RPC handlers |

Provider entries are written as `provider.<id>` with
`npm: "@ai-sdk/openai-compatible"`, `options.baseURL`, `options.apiKey` and a
`models` map. Existing keys of an entry are kept.

## Development

```sh
pnpm install         # full toolchain: TypeScript and the host GUI types
pnpm run typecheck   # server tsc --noEmit + gui/init.ts typecheck
pnpm run build       # compile the server half to dist/
pnpm run pack        # typecheck, build and write the release archive
```

`pnpm run pack` refuses to start when `package.json` and `gui/plugin.toml`
disagree on the version, and writes
`opencode-custom-providers-gui-<version>.zip` with `dist/`, `gui/`, `scripts/`,
`package.json`, the lockfile, `README.md` and `LICENSE` — no sources, no
`node_modules`.

The window half in `gui/` has no build step: the app transpiles and loads
`gui/plugin.toml` + `gui/init.ts` directly. In development,
`opencode-desktop.exe --plugin-dir <this folder> --plugin-hot` runs this folder
and reloads the plugin when a file is saved.

Downloaded logos and the two metadata caches (`manifest.json` for the Lobe slug
list, `models-index.json` for models.dev) go into a `vendor-icons` cache folder
the server half creates on first use. Delete that folder to force a clean
re-download; the resolver also clears it automatically whenever `CACHE_VERSION`
changes.

## Project layout

```
gui/          window half: plugin.toml, init.ts, locales/*.json (no build)
src/          server sources: RPC contract, config editing, icons (dev only)
dist/         compiled server half, shipped in releases
scripts/      setup.mjs, remove.mjs, update.mjs, pack.mjs
docs/         screenshots
```

## License

[MIT](./LICENSE) © 2026 opencode-custom-providers-gui contributors
