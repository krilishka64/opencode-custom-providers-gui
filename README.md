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
  variants are never requested. Logos are cached locally in
  `assets/vendor-icons` and drawn as CSS masks, so every icon stays grey and
  follows the light, dark or custom OpenCode theme. Vendors without a logo get
  a neutral outline.
- **RU/EN localization.** The UI language follows the OpenCode interface locale,
  then the `locale` field of your config, then the browser language, then
  English.
- **Safe `opencode.json` editing.** The global config is parsed as JSONC and
  edited with `jsonc-parser`, so comments, formatting and keys this plugin does
  not know about are preserved. A `.bak` copy of the previous file is written
  next to it on every change.

## Requirements

- [OpenCode Desktop](https://opencode.ai) with `@opencode/plugin` `2.5.1` or newer.
- Node.js 20+ and [pnpm](https://pnpm.io) (or `npm` / `bun`).

## Installation

### Clone the repository

```sh
git clone https://github.com/krilishka64/opencode-custom-providers-gui.git
cd opencode-custom-providers-gui
```

### Option 1: Automatic setup (Recommended)

Install dependencies, then let the setup script build the plugin and register
it in your OpenCode config:

```sh
bun install
bun run setup

# or with npm
npm install
npm run setup

# or with pnpm
pnpm install
pnpm run setup
```

`setup` checks `dist/`, builds it when it is missing, and adds the absolute path
of this folder to the `"plugins"` array of your global config
(`$OPENCODE_CONFIG`, else `$XDG_CONFIG_HOME/opencode/opencode.jsonc`, else
`~/.config/opencode/opencode.json`). The file is edited as JSONC, so existing
settings and comments are preserved, and the path is not added twice. When the
config does not exist yet, a minimal one is created.

Then restart OpenCode Desktop and open **Settings → Custom Providers**.

### Option 2: Manual configuration

Build the plugin:

```sh
bun run build
# or: npm run build
# or: pnpm run build
```

The build writes `dist/index.js` (the server part) and
`dist/gui-experimental.cjs` (the settings tab).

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

Version 1.0.3 adds `pnpm run update` and a quiet GitHub star link at the bottom
of the settings tab.

`update` installs a newer release next to the current folder and switches the
global config to it. The old folder is never overwritten or deleted, so it stays
as a rollback copy.

```sh
pnpm run update
```

- Without arguments it looks for `opencode-custom-providers-gui-*.zip` in your
  Downloads folder (`v1.0.3` and `1.0.3` are both accepted) and picks the
  highest version.
- Pass a path to use a specific archive:
  `pnpm run update -- "C:\path\to\opencode-custom-providers-gui-1.0.3.zip"`.
- If nothing newer is found, it exits without touching anything.
- If OpenCode Desktop is running, it asks before closing it; `--force` skips
  the question.
- The archive is unpacked into `opencode-custom-providers-gui-<version>` next to
  the current folder, the vendor icon cache is copied over, and
  `pnpm install`, `pnpm run typecheck` and `pnpm run build` run there. Only when
  all three pass does the script rewrite the plugin path in the global config,
  removing any older `opencode-custom-providers-gui*` entry so no duplicate is
  left behind. A `.bak` copy of the config is written first.

After a successful update, restart OpenCode Desktop. The previous folder can be
deleted by hand once the new version runs.

## How it works

The settings tab never touches the filesystem or the network. It talks to the
desktop app's main process over an Effect-based IPC contract
(`src/contract.ts`), and the main process owns the config file and every HTTP
request:

| File | Role |
| --- | --- |
| `src/gui.tsx` | Settings tab, forms, model picker, vendor icons |
| `src/contract.ts` | IPC schemas between the window and the main process |
| `src/config.ts` | `opencode.json` reading/editing, model fetching, connection test |
| `src/icons.ts` | Monochrome SVG download, cache versioning and resolution |
| `src/vendors.ts` | Model → vendor slug mapping |
| `src/i18n.ts` | EN/RU copy |
| `src/index.ts` | Server part that registers the plugin id |

Provider entries are written as `provider.<id>` with
`npm: "@ai-sdk/openai-compatible"`, `options.baseURL`, `options.apiKey` and a
`models` map. Existing keys of an entry are kept.

## Development

```sh
pnpm run typecheck   # tsc --noEmit
pnpm run build       # server + GUI bundle
pnpm run watch       # rebuild the GUI bundle on change
```

The GUI bundle is produced by the Vite preset
`@opencode/plugin/gui/vite`, which keeps `solid-js`, `@opencode/plugin/gui` and
Node built-ins external and inlines everything else.

Downloaded logos and the two metadata caches (`manifest.json` for the Lobe slug
list, `models-index.json` for models.dev) land in `assets/vendor-icons/` and are
ignored by git. Delete that folder to force a clean re-download; the resolver
also clears it automatically whenever `CACHE_VERSION` changes.

## Project layout

```
src/          plugin sources
scripts/      setup.mjs and remove.mjs
assets/       vendor icon cache (git-ignored, except .gitkeep)
docs/         screenshots
dist/         build output (git-ignored)
```

## License

[MIT](./LICENSE) © 2026 opencode-custom-providers-gui contributors
