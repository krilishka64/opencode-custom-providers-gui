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
 * Monochrome vendor logos paint with `currentColor`. An image drawn from a data
 * URL inherits no CSS, so `currentColor` would fall back to black and vanish on
 * the dark theme. Substituting a neutral grey keeps every logo readable on both.
 */
const ICON_TINT = "#9ca3af"

function svgUrl(markup: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup.replace(/currentColor/gi, ICON_TINT))}`
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const I18n = ctx.GetService("I18n")
  const Dialog = ctx.GetService("Dialog")
  const System = ctx.GetService("System")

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

  let lastIdInvalid = false
  let lastUrlInvalid = false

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
    draft.idTouched = true
    syncValidation()
  })

  urlField.Changed.Connect((text) => {
    if (!draft) return
    draft.baseURL = text
    syncValidation()
  })

  keyField.Changed.Connect((text) => {
    if (!draft) return
    draft.apiKey = text
  })

  searchField.Changed.Connect((text) => {
    search = text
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
    search = ""
    manual = ""
    showKey = false
    nameField.SetText(draft.name)
    idField.SetText(draft.id)
    urlField.SetText(draft.baseURL)
    keyField.SetText(draft.apiKey)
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
      if (!res.ok || !res.json) throw new Error(res.error || res.text || `HTTP ${res.status}`)
      const result = res.json
      loaded = true
      loadError = ""
      configPath = result.configPath
      builtinList = result.builtins?.length ? result.builtins : [...FALLBACK_BUILTINS]
      providers = result.providers ?? []
      icons = result.icons ?? {}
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
    keyField.SetText("")
    searchField.SetText("")
    manualField.SetText("")
  }

  function newProvider(): void {
    selectedId = null
    draft = { name: "", id: "", baseURL: "", apiKey: "", models: [], idTouched: false }
    fetched = null
    status = null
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
      if (!res.ok || !res.json) throw new Error(res.error || res.text || `HTTP ${res.status}`)
      const result = res.json
      if (!result.ok) {
        saving = false
        setStatus("error", saveErrorText(result.error))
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
      if (!res.ok || !res.json) throw new Error(res.error || res.text || `HTTP ${res.status}`)
      const result = res.json
      if (!result.ok) {
        deleting = false
        setStatus("error", t("errDelete", { error: result.error }))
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
      if (!res.ok || !res.json) throw new Error(res.error || res.text || `HTTP ${res.status}`)
      const result = res.json
      if (!result.ok) {
        fetching = false
        if (result.error === "invalid-url") return setStatus("error", t("errInvalidURL"))
        return setStatus("error", t("errFetch", { error: result.error }))
      }
      fetching = false
      fetched = result.models ?? []
      icons = { ...icons, ...(result.icons ?? {}) }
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
      if (!res.ok || !res.json) throw new Error(res.error || res.text || `HTTP ${res.status}`)
      const result = res.json
      testing = false
      if (!result.ok) {
        if (result.message === "invalid-url") return setStatus("error", t("errInvalidURL"))
        return setStatus("error", t("errTest", { error: result.message }))
      }
      if (result.count === 0) return setStatus("ok", t("statusTestEmpty", { status: result.status }))
      return setStatus("ok", t("statusTestOk", { status: result.status, count: result.count }))
    } catch (cause) {
      if (task.signal.aborted) return
      testing = false
      setStatus("error", t("errTest", { error: errorText(cause) }))
    }
  }

  function vendorIcon(model: ProviderModel): UiNode {
    const icon = icons[model.id]
    const fallback = ui.icon("models", { size: 15, color: "text-weaker" })
    if (!icon || icon.type !== "svg" || !icon.content) {
      return ui.box({ key: `cp-vi-${model.id}`, w: 16, h: 16, center: true }, [fallback])
    }
    return ui.box({ key: `cp-vi-${model.id}`, w: 16, h: 16, center: true }, [
      ui.image({ src: svgUrl(icon.content), w: 16, h: 16, fit: "contain", radius: 3 }, fallback),
    ])
  }

  function modelRow(model: ProviderModel): UiNode {
    const checked = !!draft && draft.models.some((item) => item.id === model.id)
    return ui.row({ key: `cp-m-${model.id}`, align: "center", gap: 8, w: "full", py: 4, px: 2 }, [
      vendorIcon(model),
      ui.checkbox({
        key: `cp-mc-${model.id}`,
        text: model.id,
        ...(model.name && model.name !== model.id ? { description: model.name } : {}),
        checked,
        onChange: () => toggleModel(model),
      }),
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
          ui.field({
            key: "f-key",
            editor: keyField,
            label: t("apiKey"),
            placeholder: t("apiKeyPlaceholder"),
            w: 300,
            secure: !showKey,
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
        body.push(
          ui.box(
            {
              key: "cp-list",
              w: "full",
              h: Math.min(320, Math.max(56, visible.length * 42)),
              border: "border-weak",
              radius: 8,
              clip: 8,
            },
            [
              ui.virtualList({
                key: "cp-vlist",
                w: "full",
                h: "full",
                count: visible.length,
                estimatedRowHeight: 42,
                version: `${visible.length}:${visibleSelected}:${search}:${selectedId ?? ""}:${current.models.length}`,
                rowKey: (index) => visible[index]?.id ?? String(index),
                renderRow: (index) => modelRow(visible[index]!),
                scrollY: true,
              }),
            ],
          ),
        )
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

  function renderPage(view: View): UiNode {
    return view.Memo("cp-page", changed.Version(), () => {
      const nodes: (UiNode | null)[] = [providersSection(view)]

      if (!draft) {
        nodes.push(ui.text(t("unsaved"), { key: "cp-unsaved", size: 12, color: "text-weak" }))
      } else {
        nodes.push(...editorSections())
      }

      if (status) {
        nodes.push(
          ui.pill({
            key: "cp-status",
            text: status.text,
            tone: status.tone === "ok" ? "success" : status.tone === "error" ? "danger" : "accent",
          }),
        )
      }

      if (configPath) {
        nodes.push(
          ui.text(t("configPath", { path: configPath }), { key: "cp-config", size: 11, color: "text-weaker" }),
        )
      }

      // A row keeps the button at its own content width: clicking empty space
      // to the right of the text must not open the repository.
      nodes.push(
        ui.row({ key: "cp-star-row", w: "full", align: "center" }, [
          ui.button({
            key: "cp-star",
            text: `★ ${t("starCta")}`,
            variant: "ghost",
            size: "small",
            onPress: () => System.OpenExternal(REPO_URL),
          }),
        ]),
      )

      return ui.col({ gap: 14, w: "full", pb: 24 }, nodes)
    })!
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
