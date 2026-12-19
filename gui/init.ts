/**
 * The window part: a `Custom Providers` page under Settings.
 *
 * The page never touches the filesystem or the network itself. It calls the
 * `custom-providers` RPC implemented by the server part (`src/index.ts`).
 */
import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

interface ProviderModel {
  id: string
  name: string
  ownedBy?: string
}

interface ProviderInfo {
  id: string
  name: string
  baseURL: string
  apiKey: string
  models: ProviderModel[]
}

interface VendorIconSource {
  type: "svg"
  content: string
}

interface ListResult {
  configPath: string
  locale: string
  builtins: string[]
  providers: ProviderInfo[]
  icons: Record<string, VendorIconSource>
}

interface SaveResult {
  ok: boolean
  configPath: string
  error: string
}

interface DeleteResult {
  ok: boolean
  error: string
}

interface TestResult {
  ok: boolean
  status: number
  count: number
  message: string
}

interface FetchResult {
  ok: boolean
  url: string
  error: string
  models: ProviderModel[]
  icons: Record<string, VendorIconSource>
}

type Tone = "info" | "ok" | "error"

interface Status {
  readonly tone: Tone
  readonly text: string
}

interface Draft {
  name: string
  id: string
  baseURL: string
  apiKey: string
  models: ProviderModel[]
  idTouched: boolean
}

const RPC = "custom-providers"
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/
const URL_PATTERN = /^https?:\/\/\S+$/i
const REPO_URL = "https://github.com/krilishka64/opencode-custom-providers-gui"

const FALLBACK_BUILTINS: readonly string[] = [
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

const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
  и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
}

/** `My Provider` → `my-provider`, `Мой провайдер` → `moy-provayder`. */
function slugify(value: string): string {
  const latin = Array.from(value.toLowerCase(), (char) => CYRILLIC[char] ?? char).join("")
  return latin
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/-+$/, "")
    .replace(/-{2,}/g, "-")
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/**
 * The server answers `POST /api/rpc/...` with `{ output }`; `Server.RpcAsync`
 * hands that body over as `json`. Some hosts unwrap it for the caller, so accept
 * both shapes — otherwise every result reads as empty and every error as blank.
 */
function rpcResult<T>(json: unknown): T | null {
  if (!json || typeof json !== "object") return null
  if ("output" in json) {
    const output = (json as { output?: unknown }).output
    return output && typeof output === "object" ? (output as T) : null
  }
  return json as T
}

/**
 * Monochrome vendor logos paint with `currentColor`. An image drawn from an SVG
 * handle inherits no CSS, so `currentColor` would fall back to black and vanish
 * on the dark theme. Substituting a neutral grey keeps every logo readable on
 * both.
 */
const ICON_TINT = "#9ca3af"

function tintIcon(markup: string): string {
  return markup.replace(/currentColor/gi, ICON_TINT)
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const I18n = ctx.GetService("I18n")
  const Dialog = ctx.GetService("Dialog")
  const System = ctx.GetService("System")
  const Images = ctx.GetService("Images")

  const t = (key: string, args?: Record<string, any>): string => I18n.T(key, args)

  const changed = ctx.CreateSignal()

  let loaded = false
  let loadError = ""
  let configPath = ""
  let builtinList: string[] = [...FALLBACK_BUILTINS]
  let providers: ProviderInfo[] = []
  let icons: Record<string, VendorIconSource> = {}
  let selectedId: string | null = null
  let draft: Draft | null = null
  let fetched: ProviderModel[] | null = null
  let fetching = false
  let testing = false
  let saving = false
  let deleting = false
  let status: Status | null = null
  let statusExpanded = false
  let modelsExpanded = false
  let modelsPage = 0
  let search = ""
  let manual = ""
  let showKey = false

  // Fixed creation order: the host keeps one instance per field across reloads.
  const nameField = ctx.CreateEditor()
  const idField = ctx.CreateEditor()
  const urlField = ctx.CreateEditor()
  const keyField = ctx.CreateEditor()
  const searchField = ctx.CreateEditor()
  const manualField = ctx.CreateEditor()
  // The API key needs a second editor: `ui.field` locks in the `secure` flag of
  // the editor it first mounted with, so un-masking means showing another field.
  // Appended last so the earlier editor ordinals keep their host instances.
  const keyPlainField = ctx.CreateEditor()

  let lastIdInvalid = false
  let lastUrlInvalid = false

  // `ui.image` given only `src` loads off the UI thread: the rows of a freshly
  // shown page paint their 20x20 boxes before the logo lands, which reads as
  // black squares until another render rebuilds them from the image cache.
  // `Images.FromSvg` decodes the markup on the spot (measured on 2.6.4: the
  // handle is already `loaded` in the same tick), so the cache keeps one handle
  // per logo and a warmed cache paints every row on its first frame.
  const iconHandles = new Map<string, ImageId | null>()

  function iconHandle(markup: string): ImageId | null {
    const tinted = tintIcon(markup)
    const cached = iconHandles.get(tinted)
    if (cached !== undefined) return cached
    const handle = Images.FromSvg(tinted) ?? null
    iconHandles.set(tinted, handle)
    return handle
  }

  /**
   * Decodes every logo of a fresh listing before the page renders, so a row
   * never paints the fallback glyph for an icon that does exist. Call it before
   * the `changed.Fire()` that shows the list: a logo decoded during the render
   * would need another frame, and at rest the window does not draw one.
   */
  function prewarmIcons(): void {
    for (const icon of Object.values(icons)) {
      if (icon && icon.type === "svg" && icon.content) iconHandle(icon.content)
    }
  }

  const builtins = (): readonly string[] => (builtinList.length > 0 ? builtinList : FALLBACK_BUILTINS)

  function idInvalid(): boolean {
    return !!draft && !!draft.id && (!ID_PATTERN.test(draft.id) || builtins().includes(draft.id))
  }

  function urlInvalid(): boolean {
    return !!draft && !!draft.baseURL && !URL_PATTERN.test(draft.baseURL)
  }

  /** Redraw only when a field's validity border actually changed while typing. */
  function syncValidation(): void {
    const idBad = idInvalid()
    const urlBad = urlInvalid()
    if (idBad !== lastIdInvalid || urlBad !== lastUrlInvalid) {
      lastIdInvalid = idBad
      lastUrlInvalid = urlBad
      changed.Fire()
    }
  }

  nameField.Changed.Connect((text) => {
    if (!draft) return
    draft.name = text
    if (!draft.idTouched) {
      draft.id = slugify(text)
      idField.SetText(draft.id)
    }
    syncValidation()
  })

  idField.Changed.Connect((text) => {
    if (!draft) return
    const next = text.toLowerCase().replace(/\s+/g, "-")
    if (next !== text) idField.SetText(next)
    draft.id = next
    // Keep deriving the id from the name while it still matches the name's
    // slug: SetText lands as its own Changed call, and a flag around it races
    // with that delivery, so compare values instead.
    if (next !== slugify(draft.name)) draft.idTouched = true
    syncValidation()
  })

  urlField.Changed.Connect((text) => {
    if (!draft) return
    draft.baseURL = text
    syncValidation()
  })

  // One value, two fields: the masked and the plain editor mirror each other,
  // and only the equal-text guard keeps that from looping.
  function mirrorKey(text: string): void {
    if (keyField.Text() !== text) keyField.SetText(text)
    if (keyPlainField.Text() !== text) keyPlainField.SetText(text)
  }

  keyField.Changed.Connect((text) => {
    if (!draft) return
    draft.apiKey = text
    if (keyPlainField.Text() !== text) keyPlainField.SetText(text)
  })

  keyPlainField.Changed.Connect((text) => {
    if (!draft) return
    draft.apiKey = text
    if (keyField.Text() !== text) keyField.SetText(text)
  })

  searchField.Changed.Connect((text) => {
    search = text
    modelsPage = 0
    changed.Fire()
  })

  manualField.Changed.Connect((text) => {
    const wasEmpty = !manual.trim()
    manual = text
    if (wasEmpty !== !manual.trim()) changed.Fire()
  })

  manualField.Submitted.Connect((text) => {
    if (typeof text === "string") manual = text
    addManualModel()
  })

  let page: Contribution | null = null
  I18n.Changed.Connect(() => {
    if (page) page.Refresh()
    changed.Fire()
  })

  function setStatus(tone: Tone, text: string): void {
    status = { tone, text }
    statusExpanded = false
    changed.Fire()
  }

  function filteredModels(): ProviderModel[] {
    const list = fetched ?? []
    const query = search.trim().toLowerCase()
    if (!query) return list
    return list.filter(
      (model) => model.id.toLowerCase().includes(query) || model.name.toLowerCase().includes(query),
    )
  }

  function applyProvider(provider: ProviderInfo): void {
    selectedId = provider.id
    draft = {
      name: provider.name,
      id: provider.id,
      baseURL: provider.baseURL,
      apiKey: provider.apiKey,
      models: provider.models.map((model) => ({ id: model.id, name: model.name })),
      idTouched: true,
    }
    fetched = null
    status = null
    modelsExpanded = false
    modelsPage = 0
    search = ""
    manual = ""
    showKey = false
    nameField.SetText(draft.name)
    idField.SetText(draft.id)
    urlField.SetText(draft.baseURL)
    mirrorKey(draft.apiKey)
    searchField.SetText("")
    manualField.SetText("")
    lastIdInvalid = idInvalid()
    lastUrlInvalid = false
    changed.Fire()
  }

  async function refresh(select: string | null = null): Promise<void> {
    try {
      const res = await Server.RpcAsync<ListResult>(RPC, "list", {})
      if (task.signal.aborted) return
      const result = rpcResult<ListResult>(res.json)
      if (!res.ok || !result || !Array.isArray(result.providers)) {
        throw new Error(res.error || res.text || `HTTP ${res.status}`)
      }
      loaded = true
      loadError = ""
      configPath = result.configPath
      builtinList = result.builtins?.length ? result.builtins : [...FALLBACK_BUILTINS]
      providers = result.providers ?? []
      icons = result.icons ?? {}
      prewarmIcons()
      if (select) {
        const found = providers.find((provider) => provider.id === select)
        if (found) applyProvider(found)
      }
      changed.Fire()
    } catch (cause) {
      if (task.signal.aborted) return
      loaded = true
      loadError = errorText(cause)
      changed.Fire()
    }
  }

  function clearFields(): void {
    nameField.SetText("")
    idField.SetText("")
    urlField.SetText("")
    mirrorKey("")
    searchField.SetText("")
    manualField.SetText("")
  }

  function newProvider(): void {
    selectedId = null
    draft = { name: "", id: "", baseURL: "", apiKey: "", models: [], idTouched: false }
    fetched = null
    status = null
    modelsExpanded = false
    modelsPage = 0
    search = ""
    manual = ""
    showKey = false
    clearFields()
    lastIdInvalid = false
    lastUrlInvalid = false
    changed.Fire()
  }

  function cancelEdit(): void {
    selectedId = null
    draft = null
    fetched = null
    status = null
    modelsExpanded = false
    modelsPage = 0
    search = ""
    manual = ""
    showKey = false
    clearFields()
    lastIdInvalid = false
    lastUrlInvalid = false
    changed.Fire()
  }

  function addManualModel(): void {
    const id = manual.trim()
    if (!id || !draft) return
    if (!draft.models.some((model) => model.id === id)) {
      draft.models = [...draft.models, { id, name: id }]
    }
    manual = ""
    manualField.SetText("")
    changed.Fire()
  }

  function toggleModel(model: ProviderModel): void {
    if (!draft) return
    const exists = draft.models.some((item) => item.id === model.id)
    draft.models = exists
      ? draft.models.filter((item) => item.id !== model.id)
      : [
          ...draft.models,
          {
            id: model.id,
            name: model.name || model.id,
            ...(model.ownedBy ? { ownedBy: model.ownedBy } : {}),
          },
        ]
    changed.Fire()
  }

  function removeModel(id: string): void {
    if (!draft) return
    draft.models = draft.models.filter((model) => model.id !== id)
    changed.Fire()
  }

  function selectAllVisible(): void {
    if (!draft) return
    const selected = new Set(draft.models.map((model) => model.id))
    const added = filteredModels()
      .filter((model) => !selected.has(model.id))
      .map((model) => ({
        id: model.id,
        name: model.name || model.id,
        ...(model.ownedBy ? { ownedBy: model.ownedBy } : {}),
      }))
    if (added.length === 0) return
    draft.models = [...draft.models, ...added]
    changed.Fire()
  }

  function deselectAllVisible(): void {
    if (!draft) return
    const visible = new Set(filteredModels().map((model) => model.id))
    draft.models = draft.models.filter((model) => !visible.has(model.id))
    changed.Fire()
  }

  function saveErrorText(error: string): string {
    switch (error) {
      case "invalid-name":
        return t("errInvalidName")
      case "invalid-id":
        return t("errInvalidId")
      case "builtin-id":
        return t("errBuiltinId")
      case "invalid-url":
        return t("errInvalidURL")
      case "no-models":
        return t("errNoModels")
      default:
        return t("errSave", { error })
    }
  }

  async function save(): Promise<void> {
    const current = draft
    if (!current) return

    const name = current.name.trim()
    const id = current.id.trim()
    const baseURL = current.baseURL.trim()
    const apiKey = current.apiKey

    if (!name) return setStatus("error", t("errInvalidName"))
    if (!ID_PATTERN.test(id)) return setStatus("error", t("errInvalidId"))
    if (builtins().includes(id)) return setStatus("error", t("errBuiltinId"))
    if (!URL_PATTERN.test(baseURL)) return setStatus("error", t("errInvalidURL"))
    if (current.models.length === 0) return setStatus("error", t("errNoModels"))

    const clash = providers.find((provider) => provider.id === id && provider.id !== selectedId)
    if (clash) {
      const overwrite = await Dialog.ConfirmAsync({
        title: t("overwriteTitle", { name: clash.name }),
        body: t("overwriteDescription"),
        confirmLabel: t("overwrite"),
        cancelLabel: t("cancel"),
        destructive: true,
      })
      if (!overwrite) return
    }

    saving = true
    setStatus("info", t("saving"))
    try {
      const input: Record<string, unknown> = {
        provider: {
          id,
          name,
          baseURL,
          apiKey,
          models: current.models.map((model) => ({ id: model.id, name: model.name })),
        },
      }
      if (selectedId && selectedId !== id) input.previousId = selectedId
      const res = await Server.RpcAsync<SaveResult>(RPC, "save", input)
      if (task.signal.aborted) return
      const result = rpcResult<SaveResult>(res.json)
      if (!res.ok || !result) throw new Error(res.error || res.text || `HTTP ${res.status}`)
      if (!result.ok) {
        saving = false
        setStatus("error", saveErrorText(result.error || `HTTP ${res.status}`))
        return
      }
      saving = false
      await refresh(id)
      if (task.signal.aborted) return
      if (draft) draft.idTouched = true
      setStatus("ok", t("statusSaved", { path: result.configPath }))
    } catch (cause) {
      if (task.signal.aborted) return
      saving = false
      setStatus("error", t("errSave", { error: errorText(cause) }))
    } finally {
      if (saving) {
        saving = false
        changed.Fire()
      }
    }
  }

  async function removeProvider(): Promise<void> {
    const id = selectedId
    const provider = providers.find((item) => item.id === id)
    if (!id || !provider) return

    const confirmed = await Dialog.ConfirmAsync({
      title: t("deleteTitle", { name: provider.name }),
      body: t("deleteDescription"),
      confirmLabel: t("deleteProvider"),
      cancelLabel: t("cancel"),
      destructive: true,
    })
    if (!confirmed) return

    deleting = true
    changed.Fire()
    try {
      const res = await Server.RpcAsync<DeleteResult>(RPC, "remove", { id })
      if (task.signal.aborted) return
      const result = rpcResult<DeleteResult>(res.json)
      if (!res.ok || !result) throw new Error(res.error || res.text || `HTTP ${res.status}`)
      if (!result.ok) {
        deleting = false
        setStatus("error", t("errDelete", { error: result.error || `HTTP ${res.status}` }))
        return
      }
      selectedId = null
      draft = null
      fetched = null
      status = { tone: "ok", text: t("statusDeleted") }
      clearFields()
      deleting = false
      await refresh(null)
      if (task.signal.aborted) return
      setStatus("ok", t("statusDeleted"))
    } catch (cause) {
      if (task.signal.aborted) return
      deleting = false
      setStatus("error", t("errDelete", { error: errorText(cause) }))
    }
  }

  async function fetchModels(): Promise<void> {
    const current = draft
    if (!current) return
    const baseURL = current.baseURL.trim()
    if (!URL_PATTERN.test(baseURL)) return setStatus("error", t("errInvalidURL"))

    fetching = true
    setStatus("info", t("fetching"))
    try {
      const res = await Server.RpcAsync<FetchResult>(RPC, "fetchModels", {
        baseURL,
        apiKey: current.apiKey,
        providerId: current.id,
      })
      if (task.signal.aborted) return
      const result = rpcResult<FetchResult>(res.json)
      if (!res.ok || !result) throw new Error(res.error || res.text || `HTTP ${res.status}`)
      if (!result.ok) {
        fetching = false
        if (result.error === "invalid-url") return setStatus("error", t("errInvalidURL"))
        return setStatus("error", t("errFetch", { error: result.error || `HTTP ${res.status}` }))
      }
      fetching = false
      fetched = result.models ?? []
      icons = { ...icons, ...(result.icons ?? {}) }
      // Decode the new logos before the status line fires the redraw that shows
      // the list, so the very first frame of every page carries real icons.
      prewarmIcons()
      modelsPage = 0
      setStatus("ok", t("statusFetched", { count: fetched.length }))
    } catch (cause) {
      if (task.signal.aborted) return
      fetching = false
      setStatus("error", t("errFetch", { error: errorText(cause) }))
    }
  }

  async function testConnection(): Promise<void> {
    const current = draft
    if (!current) return
    const baseURL = current.baseURL.trim()
    if (!URL_PATTERN.test(baseURL)) return setStatus("error", t("errInvalidURL"))

    testing = true
    setStatus("info", t("testing"))
    try {
      const res = await Server.RpcAsync<TestResult>(RPC, "test", { baseURL, apiKey: current.apiKey })
      if (task.signal.aborted) return
      const result = rpcResult<TestResult>(res.json)
      if (!res.ok || !result) throw new Error(res.error || res.text || `HTTP ${res.status}`)
      testing = false
      if (!result.ok) {
        if (result.message === "invalid-url") return setStatus("error", t("errInvalidURL"))
        return setStatus("error", t("errTest", { error: result.message || `HTTP ${res.status}` }))
      }
      if (result.count === 0) return setStatus("ok", t("statusTestEmpty", { status: result.status }))
      return setStatus("ok", t("statusTestOk", { status: result.status, count: result.count }))
    } catch (cause) {
      if (task.signal.aborted) return
      testing = false
      setStatus("error", t("errTest", { error: errorText(cause) }))
    }
  }

  // The real logo, or - only when the vendor ships no SVG, the decode failed or
  // the handle is still loading - the built-in glyph. `Images.State` is read in
  // the render, so the host redraws once a pending handle lands or fails.
  function vendorIcon(model: ProviderModel): UiNode {
    const icon = icons[model.id]
    const fallback = ui.icon("models", { size: 18, color: "text-weaker" })
    const handle = icon && icon.type === "svg" && icon.content ? iconHandle(icon.content) : null
    if (!handle || Images.State(handle).status !== "loaded") {
      return ui.box({ key: `cp-vi-${model.id}`, w: 20, h: 20, center: true }, [fallback])
    }
    return ui.box({ key: `cp-vi-${model.id}`, w: 20, h: 20, center: true }, [
      ui.image({ key: `cp-img-${model.id}`, image: handle, w: 20, h: 20, fit: "contain", radius: 4 }, fallback),
    ])
  }

  function modelRow(model: ProviderModel): UiNode {
    const checked = !!draft && draft.models.some((item) => item.id === model.id)
    const label = model.name && model.name !== model.id ? model.name : model.id
    return ui.row({ key: `cp-m-${model.id}`, align: "center", gap: 12, w: "full", py: 6, px: 2 }, [
      ui.checkbox({
        key: `cp-mc-${model.id}`,
        text: "",
        label,
        checked,
        onChange: () => toggleModel(model),
      }),
      vendorIcon(model),
      ui.col({ key: `cp-mt-${model.id}`, gap: 2, grow: 1, shrink: true }, [
        ui.text(model.id, {
          key: `cp-mi-${model.id}`,
          size: 14,
          maxLines: 1,
          shrink: true,
        }),
        ...(model.name && model.name !== model.id
          ? [ui.text(model.name, { key: `cp-mn-${model.id}`, size: 12, color: "text-weak", maxLines: 1, shrink: true })]
          : []),
      ]),
    ])
  }

  function providersSection(view: View): UiNode {
    const rows: UiNode[] = []
    if (!loaded) {
      rows.push(ui.settingsRow({ key: "cp-loading", id: "cp-loading", title: t("loading") }, ui.loader({ size: 14 })))
    } else if (loadError) {
      rows.push(
        ui.settingsRow(
          { key: "cp-load-error", id: "cp-load-error", title: t("errConfig", { error: loadError }) },
          ui.button({ text: t("retry"), size: "small", icon: "refresh", onPress: () => task.spawn(() => refresh(null)) }),
        ),
      )
    } else if (providers.length === 0) {
      rows.push(ui.settingsRow({ key: "cp-empty", id: "cp-empty", title: t("noProviders") }))
    } else {
      for (const provider of providers) {
        rows.push(
          ui.settingsRow(
            {
              key: `cp-p-${provider.id}`,
              id: `cp-provider-${provider.id}`,
              title: provider.name,
              description: `${provider.baseURL || "—"} · ${t("modelsCount", { count: provider.models.length })}`,
            },
            ui.button({
              text: t("edit"),
              size: "small",
              variant: selectedId === provider.id ? "contrast" : "neutral",
              onPress: () => applyProvider(provider),
            }),
          ),
        )
      }
    }

    return ui.col({ key: "cp-providers", gap: 8, w: "full" }, [
      ui.row({ align: "center", justify: "between", w: "full" }, [
        ui.text(t("providers"), { size: 13, weight: "semibold" }),
        ui.button({ text: t("addProvider"), size: "small", onPress: newProvider }),
      ]),
      ui.settingsList({}, rows),
    ])
  }

  function editorSections(): UiNode[] {
    const current = draft
    if (!current) return []
    const provider = providers.find((item) => item.id === selectedId)
    const title = !selectedId
      ? t("newProvider")
      : t("editing", { name: provider?.name || current.name || current.id })

    const fields = ui.settingsList({ title }, [
      ui.settingsRow(
        { key: "r-name", id: "cp-name", title: t("displayName") },
        ui.field({
          key: "f-name",
          editor: nameField,
          label: t("displayName"),
          placeholder: t("displayNamePlaceholder"),
          w: 320,
        }),
      ),
      ui.settingsRow(
        {
          key: "r-id",
          id: "cp-id",
          title: t("providerId"),
          description: builtins().includes(current.id) ? t("errBuiltinId") : t("providerIdHint"),
        },
        ui.field({
          key: "f-id",
          editor: idField,
          label: t("providerId"),
          placeholder: t("providerIdPlaceholder"),
          w: 320,
          invalid: idInvalid(),
        }),
      ),
      ui.settingsRow(
        { key: "r-url", id: "cp-url", title: t("baseURL") },
        ui.field({
          key: "f-url",
          editor: urlField,
          label: t("baseURL"),
          placeholder: t("baseURLPlaceholder"),
          w: 320,
          invalid: urlInvalid(),
        }),
      ),
      ui.settingsRow(
        { key: "r-key", id: "cp-key", title: t("apiKey") },
        ui.row({ gap: 6, align: "center" }, [
          // Two fields, one value: the masked field cannot be un-masked in
          // place, so "Show" swaps in the plain editor.
          showKey
            ? ui.field({
                key: "f-key-shown",
                editor: keyPlainField,
                label: t("apiKey"),
                placeholder: t("apiKeyPlaceholder"),
                w: 300,
                secure: false,
              })
            : ui.field({
                key: "f-key",
                editor: keyField,
                label: t("apiKey"),
                placeholder: t("apiKeyPlaceholder"),
                w: 300,
                secure: true,
              }),
          ui.button({
            key: "b-key",
            text: showKey ? t("hideKey") : t("showKey"),
            size: "small",
            variant: "ghost",
            icon: showKey ? "outline-eye-slash" : "eye",
            onPress: () => {
              showKey = !showKey
              changed.Fire()
            },
          }),
        ]),
      ),
    ])

    const nodes: UiNode[] = [fields]
    const models = modelsSection()
    if (models) nodes.push(models)
    nodes.push(actionsRow(current))
    return nodes
  }

  function modelsSection(): UiNode | null {
    const current = draft
    if (!current) return null

    const list = fetched
    const visible = filteredModels()
    const selected = new Set(current.models.map((model) => model.id))
    const visibleSelected = visible.filter((model) => selected.has(model.id)).length
    const countText = `${t("selectedCount", { count: current.models.length })}${
      list ? ` · ${t("visibleCount", { selected: visibleSelected, total: visible.length })}` : ""
    }`

    const body: UiNode[] = []

    body.push(
      ui.row({ key: "cp-toolbar", gap: 8, align: "center", wrap: true, w: "full" }, [
        ui.field({
          key: "f-search",
          editor: searchField,
          label: t("searchModels"),
          placeholder: t("searchModels"),
          icon: "magnifying-glass",
          clearable: true,
          grow: 1,
          minW: 160,
        }),
        ui.button({
          key: "b-fetch",
          text: t("fetchModels"),
          icon: "download",
          size: "small",
          loading: fetching,
          disabled: fetching || testing,
          onPress: () => task.spawn(() => fetchModels()),
        }),
        ui.button({
          key: "b-test",
          text: t("testConnection"),
          icon: "status",
          size: "small",
          loading: testing,
          disabled: fetching || testing,
          onPress: () => task.spawn(() => testConnection()),
        }),
      ]),
    )

    body.push(ui.text(countText, { key: "cp-count", size: 11, color: "text-weak" }))

    body.push(
      ui.row({ key: "cp-manual", gap: 8, align: "center", w: "full" }, [
        ui.field({
          key: "f-manual",
          editor: manualField,
          label: t("manualModel"),
          placeholder: t("manualModelPlaceholder"),
          grow: 1,
        }),
        ui.button({
          key: "b-add",
          text: t("add"),
          icon: "plus",
          size: "small",
          disabled: !manual.trim(),
          onPress: addManualModel,
        }),
      ]),
    )

    if (list) {
      body.push(
        ui.row({ key: "cp-select-actions", gap: 6, wrap: true }, [
          ui.button({ key: "b-all", text: t("selectAll"), size: "small", variant: "ghost", onPress: selectAllVisible }),
          ui.button({
            key: "b-none",
            text: t("deselectAll"),
            size: "small",
            variant: "ghost",
            onPress: deselectAllVisible,
          }),
        ]),
      )
      if (visible.length === 0) {
        body.push(
          ui.text(list.length === 0 ? t("noModels") : t("noMatch"), {
            key: "cp-nomatch",
            size: 12,
            color: "text-weak",
          }),
        )
      } else {
        const pageSize = 8
        const pages = Math.max(1, Math.ceil(visible.length / pageSize))
        const page = Math.min(modelsPage, pages - 1)
        const offset = Math.min(page * pageSize, Math.max(0, visible.length - pageSize))
        const shown = modelsExpanded ? visible : visible.slice(offset, offset + pageSize)
        const first = modelsExpanded ? 1 : offset + 1
        const last = modelsExpanded ? visible.length : Math.min(offset + pageSize, visible.length)
        body.push(
          ui.box(
            {
              key: "cp-window",
              w: "full",
              border: "border-weak",
              radius: 8,
              fill: "surface-1",
              pad: 10,
            },
            [ui.col({ key: "cp-list", w: "full", gap: 0 }, shown.map((model) => modelRow(model)))],
          ),
        )
        if (visible.length > 8) {
          body.push(
            ui.row({ key: "cp-models-more", w: "full", align: "center", justify: "between", gap: 8 }, [
              ui.row({ key: "cp-models-pager", align: "center", gap: 4 }, [
                ui.button({
                  key: "cp-page-up",
                  text: "↑",
                  size: "small",
                  variant: "ghost",
                  disabled: modelsExpanded || page === 0,
                  onPress: () => {
                    modelsPage = Math.max(0, page - 1)
                    changed.Fire()
                  },
                }),
                ui.button({
                  key: "cp-page-down",
                  text: "↓",
                  size: "small",
                  variant: "ghost",
                  disabled: modelsExpanded || page >= pages - 1,
                  onPress: () => {
                    modelsPage = Math.min(pages - 1, page + 1)
                    changed.Fire()
                  },
                }),
                ui.text(`${first}–${last} / ${visible.length}`, {
                  key: "cp-page-label",
                  size: 11,
                  color: "text-weak",
                }),
              ]),
              ui.button({
                key: "cp-models-toggle",
                text: t(modelsExpanded ? "collapse" : "expand"),
                size: "small",
                variant: "ghost",
                onPress: () => {
                  modelsExpanded = !modelsExpanded
                  changed.Fire()
                },
              }),
            ]),
          )
        }
      }
    }

    if (current.models.length > 0) {
      body.push(ui.text(t("selectedModels"), { key: "cp-sel-title", size: 12, weight: "medium", color: "text-weak" }))
      body.push(
        ui.col(
          { key: "cp-selected", gap: 2, w: "full" },
          current.models.map((model) =>
            ui.row({ key: `cp-s-${model.id}`, align: "center", gap: 8, py: 3 }, [
              vendorIcon(model),
              ui.text(model.id, { key: `cp-st-${model.id}`, size: 13, grow: 1, shrink: true, maxLines: 1 }),
              ui.iconButton({
                key: `cp-sx-${model.id}`,
                icon: "close-small",
                size: "small",
                label: t("remove"),
                onPress: () => removeModel(model.id),
              }),
            ]),
          ),
        ),
      )
    } else if (!list) {
      body.push(ui.text(t("noModels"), { key: "cp-empty-models", size: 12, color: "text-weak" }))
    }

    body.push(ui.text(t("modelsDescription"), { key: "cp-models-hint", size: 12, color: "text-weaker" }))

    return ui.settingsList({ key: "cp-models", title: t("models") }, [
      ui.col({ key: "cp-models-body", pad: 12, gap: 10, w: "full" }, body),
    ])
  }

  function actionsRow(current: Draft): UiNode {
    const nodes: UiNode[] = [
      ui.button({
        key: "cp-save",
        text: t("saveProvider"),
        variant: "contrast",
        loading: saving,
        disabled: saving || deleting,
        onPress: () => task.spawn(() => save()),
      }),
    ]
    if (selectedId) {
      nodes.push(
        ui.button({
          key: "cp-del",
          text: t("deleteProvider"),
          variant: "danger",
          loading: deleting,
          disabled: saving || deleting,
          onPress: () => task.spawn(() => removeProvider()),
        }),
      )
    }
    nodes.push(ui.spacer({ key: "cp-spacer" }))
    nodes.push(ui.button({ key: "cp-cancel", text: t("cancel"), variant: "ghost", onPress: cancelEdit }))
    return ui.row({ key: "cp-actions", gap: 8, align: "center", wrap: true, w: "full" }, nodes)
  }

  // No view.Memo here: a ui.field inside a memoized subtree cannot take focus
  // (verified on Desktop 2.6.4), which left every input in this page dead.
  // A plain render keeps the editors live and still costs one script call.
  function renderPage(view: View): UiNode {
    const nodes: (UiNode | null)[] = [providersSection(view)]

    if (!draft) {
      nodes.push(ui.text(t("unsaved"), { key: "cp-unsaved", size: 12, color: "text-weak" }))
    } else {
      nodes.push(...editorSections())
    }

    if (status) {
      const long = status.text.length > 220 || status.text.includes("\n")
      const color =
        status.tone === "ok" ? "status-success" : status.tone === "error" ? "status-danger" : "status-info"
      const fill =
        status.tone === "ok"
          ? "status-success-bg"
          : status.tone === "error"
            ? "status-danger-bg"
            : "status-info-bg"
      const statusChildren: UiNode[] = [
        ui.text(status.text, {
          key: "cp-status-text",
          size: 12,
          color,
          wrap: true,
          selectable: true,
          ...(long && !statusExpanded ? { maxLines: 3 } : {}),
        }),
      ]
      if (long) {
        statusChildren.push(
          ui.button({
            key: "cp-status-toggle",
            text: t(statusExpanded ? "collapse" : "expand"),
            size: "small",
            variant: "ghost",
            onPress: () => {
              statusExpanded = !statusExpanded
              changed.Fire()
            },
          }),
        )
      }
      nodes.push(
        ui.box({ key: "cp-status", w: "full", fill, radius: 8, pad: 10 }, [
          ui.col({ key: "cp-status-body", w: "full", gap: 6 }, statusChildren),
        ]),
      )
    }

    if (configPath) {
      nodes.push(
        ui.text(t("configPath", { path: configPath }), { key: "cp-config", size: 11, color: "text-weaker" }),
      )
    }

    // A row keeps the link at its own content width: clicking empty space
    // to the right of the text must not open the repository.
    // A quiet text link, not a button: the call to star is a hint, so it sits
    // at hint size and color and only brightens under the pointer.
    nodes.push(
      ui.row({ key: "cp-star-row", w: "full", align: "center" }, [
        ui.box(
          {
            key: "cp-star",
            role: "button",
            label: t("starCta"),
            cursor: "pointer",
            hoverGroup: true,
            onPress: () => System.OpenExternal(REPO_URL),
          },
          [
            ui.text(`★ ${t("starCta")}`, {
              size: 13,
              color: "text-weaker",
              hoverGroupColor: "text-weak",
            }),
          ],
        ),
      ]),
    )

    return ui.col({ gap: 14, w: "full", pb: 24 }, nodes)
  }

  page = ctx.AddSettingsPage({
    id: "custom-providers",
    title: t("title"),
    description: t("description"),
    icon: "providers",
    render: (view) => renderPage(view),
  })

  task.spawn(() => refresh(null))
})
