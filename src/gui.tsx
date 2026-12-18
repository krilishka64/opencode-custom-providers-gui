/**
 * The window part: a `Custom Providers` page under Settings.
 *
 * The page never touches the filesystem or the network itself. It asks the main
 * process through the `CustomProviders` Ipc, defined in `contract.ts` and
 * provided in `main` below.
 */
import { For, Show, createMemo, createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import { Plugin, SettingsPage, Style } from "@opencode/plugin/gui"
import { CustomProviders } from "./contract"
import type { ProviderInfo, ProviderModel, VendorIconSource } from "./contract"
import { messages, translator, type Translate } from "./i18n"
import { BUILTIN_PROVIDERS, deleteProvider, fetchModels, listProviders, saveProvider, testConnection } from "./config"
import { ensureIconDirectory, pluginDirectory } from "./icons"

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/
const URL_PATTERN = /^https?:\/\/\S+$/i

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

interface UiState {
  loaded: boolean
  loadError: string
  configPath: string
  configLocale: string
  builtins: readonly string[]
  providers: readonly ProviderInfo[]
  icons: Readonly<Record<string, VendorIconSource>>
  selectedId: string | null
  draft: Draft | null
  fetched: readonly ProviderModel[] | null
  fetching: boolean
  testing: boolean
  saving: boolean
  deleting: boolean
  status: Status | null
}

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
 * A cached SVG is used as a CSS mask, so its own colours are ignored and the
 * icon inherits the surrounding text colour in every OpenCode theme.
 */
function svgUrl(markup: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
}

function vectorOf(icon: VendorIconSource | undefined) {
  return icon?.type === "svg" ? icon : undefined
}

/**
 * The settings page scrolls inside a container the host owns, not this file.
 * Saving, deleting, fetching and testing all rebuild rows below the visible
 * area, which can make the host (or the browser) clamp the scroll position.
 *
 * Every scrollable frame above the clicked point and around the focused
 * element is recorded before the action and put back after the list has
 * re-rendered. Frame lookup follows shadow roots, so a host that hides its
 * scroller behind one is covered too. Scrolling during a long request cancels
 * the restore, so the user's own movement always wins.
 */
interface ScrollPoint {
  readonly x: number
  readonly y: number
}

interface ScrollTarget {
  readonly element: HTMLElement | null
  readonly top: number
  readonly left: number
}

interface ScrollSnapshot {
  readonly targets: readonly ScrollTarget[]
  readonly point: ScrollPoint | null
  cancelled: boolean
  detach: () => void
}

let lastPointer: ScrollPoint | null = null
let pointerTracked = false
let activeDetach: (() => void) | null = null

function trackPointer(): void {
  if (pointerTracked) return
  pointerTracked = true
  const remember = (event: MouseEvent) => {
    lastPointer = { x: event.clientX, y: event.clientY }
  }
  document.addEventListener("pointerdown", remember, { capture: true, passive: true })
  document.addEventListener("mousedown", remember, { capture: true, passive: true })
  document.addEventListener("click", remember, { capture: true, passive: true })
}

/** The element and every ancestor, crossing shadow-root boundaries. */
function ancestorsOf(node: Element | null): HTMLElement[] {
  const chain: HTMLElement[] = []
  let current: Node | null = node
  while (current) {
    if (current instanceof HTMLElement) chain.push(current)
    if (current.parentElement) {
      current = current.parentElement
      continue
    }
    const root = current.getRootNode()
    if (root instanceof ShadowRoot) {
      current = root.host
      continue
    }
    break
  }
  return chain
}

function scrollableFrames(node: Element | null): HTMLElement[] {
  return ancestorsOf(node).filter((element) => {
    const overflowY = getComputedStyle(element).overflowY
    const scrolls = overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay"
    return scrolls && element.scrollHeight - element.clientHeight > 1
  })
}

function scrollableFramesAt(point: ScrollPoint | null): HTMLElement[] {
  const frames = new Set<HTMLElement>()
  if (!point) return []
  for (const element of document.elementsFromPoint(point.x, point.y)) {
    for (const frame of scrollableFrames(element)) frames.add(frame)
  }
  return [...frames]
}

function captureScroll(point: ScrollPoint | null = lastPointer): ScrollSnapshot {
  trackPointer()
  activeDetach?.()

  const frames = new Set<HTMLElement>([
    ...scrollableFramesAt(point),
    ...scrollableFrames(document.activeElement),
  ])
  const targets: ScrollTarget[] = [...frames].map((element) => ({
    element,
    top: element.scrollTop,
    left: element.scrollLeft,
  }))
  const scrolling = document.scrollingElement
  if (scrolling instanceof HTMLElement) {
    targets.push({ element: scrolling, top: scrolling.scrollTop, left: scrolling.scrollLeft })
  }
  targets.push({ element: null, top: window.scrollY, left: window.scrollX })

  const snapshot: ScrollSnapshot = {
    targets,
    point,
    cancelled: false,
    detach: () => {},
  }

  const cancel = () => {
    snapshot.cancelled = true
  }
  const cancelOnDrag = (event: PointerEvent) => {
    if (event.buttons !== 0) snapshot.cancelled = true
  }
  const passive = { capture: true, passive: true } as const
  window.addEventListener("wheel", cancel, passive)
  window.addEventListener("touchmove", cancel, passive)
  window.addEventListener("pointermove", cancelOnDrag, passive)
  window.addEventListener("keydown", cancel, { capture: true })

  snapshot.detach = () => {
    window.removeEventListener("wheel", cancel, true)
    window.removeEventListener("touchmove", cancel, true)
    window.removeEventListener("pointermove", cancelOnDrag, true)
    window.removeEventListener("keydown", cancel, true)
    if (activeDetach === snapshot.detach) activeDetach = null
  }
  activeDetach = snapshot.detach

  return snapshot
}

function restoreScroll(snapshot: ScrollSnapshot): void {
  const apply = () => {
    if (snapshot.cancelled) return

    let connected = 0
    for (const target of snapshot.targets) {
      const element = target.element
      if (element === null) {
        window.scrollTo({ left: target.left, top: target.top, behavior: "instant" })
        continue
      }
      if (!element.isConnected) continue
      connected += 1
      element.scrollTo({ left: target.left, top: target.top, behavior: "instant" })
    }

    // The host replaced its scroll container: find the new one under the same
    // point and restore the position that belonged to the old one.
    if (connected === 0) {
      const reference = snapshot.targets.find((target) => target.element !== null)
      const frame = scrollableFramesAt(snapshot.point)[0]
      if (reference && frame) frame.scrollTop = reference.top
    }
  }

  apply()
  requestAnimationFrame(() => {
    apply()
    requestAnimationFrame(apply)
  })
  setTimeout(() => {
    apply()
    snapshot.detach()
  }, 200)
}

/** A cached vendor logo, or a neutral outline when no source had one. */
function VendorIcon(props: {
  model: { id: string; name?: string; ownedBy?: string }
  icons: Readonly<Record<string, VendorIconSource>>
}) {
  const icon = () => props.icons[props.model.id]

  return (
    <span class="cp-vendor" aria-hidden="true">
      <Show
        when={vectorOf(icon())}
        fallback={
          <span class="cp-vendor-empty">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <rect
                x="2.25"
                y="2.25"
                width="11.5"
                height="11.5"
                rx="2.5"
                stroke="currentColor"
                stroke-width="1.2"
              />
              <path
                d="M5 9.6 6.9 7.4l1.7 1.9 1.3-1.3 1.1 1.6"
                stroke="currentColor"
                stroke-width="1.1"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </span>
        }
      >
        {(vector) => (
          <span
            class="cp-vendor-mask"
            style={`--cp-icon: url("${svgUrl(vector().content)}")`}
          />
        )}
      </Show>
    </span>
  )
}

const REPO_URL = "https://github.com/krilishka64/opencode-custom-providers-gui"

const styles = `
.cp-input { width: min(420px, 46vw); }
.cp-inline { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.cp-models { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; }
.cp-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.cp-search { flex: 1 1 190px; min-width: 150px; }
.cp-search > * { width: 100%; }
.cp-count { font-size: 12px; opacity: .65; }
.cp-manual { display: flex; align-items: center; gap: 8px; }
.cp-manual > *:first-child { flex: 1 1 auto; min-width: 0; }
.cp-list { display: flex; flex-direction: column; max-height: 300px; overflow-y: auto; border: 1px solid color-mix(in srgb, currentColor 14%, transparent); border-radius: 8px; }
.cp-model { display: flex; align-items: center; gap: 8px; padding: 6px 10px; cursor: pointer; border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent); }
.cp-model:last-child { border-bottom: 0; }
.cp-model:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
.cp-model input { margin: 0; accent-color: currentColor; }
.cp-vendor { display: inline-flex; flex: none; flex-shrink: 0; width: 16px; height: 16px; align-items: center; justify-content: center; color: var(--text-base, #e4e4e7); }
.cp-vendor-mask { display: block; width: 16px; height: 16px; background-color: currentColor; -webkit-mask-image: var(--cp-icon); mask-image: var(--cp-icon); -webkit-mask-size: contain; mask-size: contain; -webkit-mask-repeat: no-repeat; mask-repeat: no-repeat; -webkit-mask-position: center; mask-position: center; }
.cp-vendor svg { display: block; width: 16px; height: 16px; }
.cp-vendor-empty { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; color: var(--text-subtle, #71717a); }
.cp-model-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.cp-model-id { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-model-name { font-size: 11px; opacity: .6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-selected { display: flex; flex-direction: column; gap: 6px; }
.cp-subhead { font-size: 12px; font-weight: 500; opacity: .8; }
.cp-selected-row { display: flex; align-items: center; gap: 8px; padding: 4px 0; }
.cp-selected-row .cp-model-id { flex: 1 1 auto; }
.cp-hint, .cp-config { margin: 0; padding: 8px 0; font-size: 12px; opacity: .65; }
.cp-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 12px 0 0; }
.cp-actions .cp-spacer { flex: 1 1 auto; }
.cp-status { margin: 8px 0 0; font-size: 12px; padding: 8px 10px; border-radius: 6px; border: 1px solid color-mix(in srgb, currentColor 14%, transparent); background: color-mix(in srgb, currentColor 4%, transparent); }
.cp-status.is-ok { border-color: color-mix(in srgb, #3fa34d 45%, transparent); background: color-mix(in srgb, #3fa34d 10%, transparent); }
.cp-status.is-error { border-color: color-mix(in srgb, #d04545 45%, transparent); background: color-mix(in srgb, #d04545 10%, transparent); }
.cp-star { display: inline-flex; align-self: flex-start; width: fit-content; margin: 4px 0 0; padding: 6px 0; font-size: 12px; color: inherit; opacity: .55; text-decoration: none; }
.cp-star:hover { opacity: .9; text-decoration: underline; }
`

export default Plugin.define({
  i18n: { en: messages.en, ru: messages.ru },

  setup(ctx) {
    ctx.add(Style, styles)

    const [state, setState] = createStore<UiState>({
      loaded: false,
      loadError: "",
      configPath: "",
      configLocale: "",
      builtins: BUILTIN_PROVIDERS,
      providers: [],
      icons: {},
      selectedId: null,
      draft: null,
      fetched: null,
      fetching: false,
      testing: false,
      saving: false,
      deleting: false,
      status: null,
    })

    const [showKey, setShowKey] = createSignal(false)
    const [search, setSearch] = createSignal("")
    const [manualModel, setManualModel] = createSignal("")

    const t: Translate = translator(
      () => ctx.locale.locale(),
      () => state.configLocale,
    )

    const client = ctx.main(CustomProviders)

    const filtered = createMemo(() => {
      const list = state.fetched ?? []
      const query = search().trim().toLowerCase()
      if (!query) return list
      return list.filter(
        (model) => model.id.toLowerCase().includes(query) || model.name.toLowerCase().includes(query),
      )
    })

    const selectedSet = createMemo(() => new Set((state.draft?.models ?? []).map((model) => model.id)))
    const selectedCount = createMemo(() => state.draft?.models.length ?? 0)
    const visibleSelected = createMemo(
      () => filtered().filter((model) => selectedSet().has(model.id)).length,
    )
    const builtins = createMemo(() => (state.builtins.length > 0 ? state.builtins : BUILTIN_PROVIDERS))

    function setStatus(tone: Tone, text: string) {
      setState("status", { tone, text })
    }

    function applyProvider(provider: ProviderInfo) {
      setState({
        selectedId: provider.id,
        draft: {
          name: provider.name,
          id: provider.id,
          baseURL: provider.baseURL,
          apiKey: provider.apiKey,
          models: provider.models.map((model) => ({ id: model.id, name: model.name })),
          idTouched: true,
        },
        fetched: null,
        status: null,
      })
      setSearch("")
      setManualModel("")
      setShowKey(false)
    }

    async function refresh(select: string | null = null) {
      try {
        const result = await client.list()
        if (ctx.signal.aborted) return
        setState({
          loaded: true,
          loadError: "",
          configPath: result.configPath,
          configLocale: result.locale,
          builtins: result.builtins,
          providers: result.providers,
          icons: result.icons,
        })
        if (select) {
          const found = result.providers.find((provider) => provider.id === select)
          if (found) applyProvider(found)
        }
      } catch (cause) {
        if (ctx.signal.aborted) return
        setState({ loaded: true, loadError: errorText(cause) })
      }
    }

    function newProvider() {
      setState({
        selectedId: null,
        draft: { name: "", id: "", baseURL: "", apiKey: "", models: [], idTouched: false },
        fetched: null,
        status: null,
      })
      setSearch("")
      setManualModel("")
      setShowKey(false)
    }

    function cancelEdit() {
      setState({ selectedId: null, draft: null, fetched: null, status: null })
      setSearch("")
      setManualModel("")
      setShowKey(false)
    }

    function onName(value: string) {
      if (!state.draft) return
      setState("draft", "name", value)
      if (!state.draft.idTouched) setState("draft", "id", slugify(value))
    }

    function onId(value: string) {
      setState("draft", "id", value.toLowerCase().replace(/\s+/g, "-"))
      setState("draft", "idTouched", true)
    }

    function addManualModel() {
      const id = manualModel().trim()
      const draft = state.draft
      if (!id || !draft) return
      if (!draft.models.some((model) => model.id === id)) {
        setState("draft", "models", [...draft.models, { id, name: id }])
      }
      setManualModel("")
    }

    function toggleModel(model: ProviderModel) {
      const draft = state.draft
      if (!draft) return
      const exists = draft.models.some((item) => item.id === model.id)
      setState(
        "draft",
        "models",
        exists
          ? draft.models.filter((item) => item.id !== model.id)
          : [...draft.models, { id: model.id, name: model.name || model.id, ...(model.ownedBy ? { ownedBy: model.ownedBy } : {}) }],
      )
    }

    function removeModel(id: string) {
      const draft = state.draft
      if (!draft) return
      setState(
        "draft",
        "models",
        draft.models.filter((model) => model.id !== id),
      )
    }

    function selectAllVisible() {
      const draft = state.draft
      if (!draft) return
      const added = filtered()
        .filter((model) => !selectedSet().has(model.id))
        .map((model) => ({ id: model.id, name: model.name || model.id, ...(model.ownedBy ? { ownedBy: model.ownedBy } : {}) }))
      if (added.length === 0) return
      setState("draft", "models", [...draft.models, ...added])
    }

    function deselectAllVisible() {
      const draft = state.draft
      if (!draft) return
      const visible = new Set(filtered().map((model) => model.id))
      setState(
        "draft",
        "models",
        draft.models.filter((model) => !visible.has(model.id)),
      )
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

    async function save() {
      const draft = state.draft
      if (!draft) return
      const point = lastPointer

      const name = draft.name.trim()
      const id = draft.id.trim()
      const baseURL = draft.baseURL.trim()
      const apiKey = draft.apiKey

      if (!name) return setStatus("error", t("errInvalidName"))
      if (!ID_PATTERN.test(id)) return setStatus("error", t("errInvalidId"))
      if (builtins().includes(id)) return setStatus("error", t("errBuiltinId"))
      if (!URL_PATTERN.test(baseURL)) return setStatus("error", t("errInvalidURL"))
      if (draft.models.length === 0) return setStatus("error", t("errNoModels"))

      const clash = state.providers.find((provider) => provider.id === id && provider.id !== state.selectedId)
      if (clash) {
        const overwrite = await ctx.dialogs.confirm({
          title: t("overwriteTitle", { name: clash.name }),
          description: t("overwriteDescription"),
          confirm: t("overwrite"),
          cancel: t("cancel"),
          danger: true,
        })
        if (!overwrite) return
      }

      const scroll = captureScroll(point)
      setState("saving", true)
      setStatus("info", t("saving"))
      try {
        const result = await client.save({
          provider: {
            id,
            name,
            baseURL,
            apiKey,
            models: draft.models.map(({ id, name }) => ({ id, name })),
          },
          previousId: state.selectedId && state.selectedId !== id ? state.selectedId : undefined,
        })
        if (ctx.signal.aborted) return
        if (!result.ok) {
          setStatus("error", saveErrorText(result.error))
          return
        }
        await refresh(id)
        setState("draft", "idTouched", true)
        setStatus("ok", t("statusSaved", { path: result.configPath }))
      } catch (cause) {
        if (ctx.signal.aborted) return
        setStatus("error", t("errSave", { error: errorText(cause) }))
      } finally {
        setState("saving", false)
        restoreScroll(scroll)
      }
    }

    async function removeProvider() {
      const id = state.selectedId
      const provider = state.providers.find((item) => item.id === id)
      if (!id || !provider) return
      const point = lastPointer

      const confirmed = await ctx.dialogs.confirm({
        title: t("deleteTitle", { name: provider.name }),
        description: t("deleteDescription"),
        confirm: t("deleteProvider"),
        cancel: t("cancel"),
        danger: true,
      })
      if (!confirmed) return

      const scroll = captureScroll(point)
      setState("deleting", true)
      try {
        const result = await client.remove({ id })
        if (ctx.signal.aborted) return
        if (!result.ok) {
          setStatus("error", t("errDelete", { error: result.error }))
          return
        }
        setState({
          selectedId: null,
          draft: null,
          fetched: null,
          status: { tone: "ok", text: t("statusDeleted") },
        })
        await refresh(null)
      } catch (cause) {
        if (ctx.signal.aborted) return
        setStatus("error", t("errDelete", { error: errorText(cause) }))
      } finally {
        setState("deleting", false)
        restoreScroll(scroll)
      }
    }

    async function fetchModels() {
      const draft = state.draft
      if (!draft) return
      const baseURL = draft.baseURL.trim()
      if (!URL_PATTERN.test(baseURL)) return setStatus("error", t("errInvalidURL"))

      const scroll = captureScroll()
      setState("fetching", true)
      setStatus("info", t("fetching"))
      try {
        const result = await client.fetchModels({ baseURL, apiKey: draft.apiKey, providerId: draft.id })
        if (ctx.signal.aborted) return
        if (!result.ok) {
          setStatus(
            "error",
            result.error === "invalid-url" ? t("errInvalidURL") : t("errFetch", { error: result.error }),
          )
          return
        }
        setState("fetched", result.models)
        setState("icons", { ...state.icons, ...result.icons })
        setStatus("ok", t("statusFetched", { count: result.models.length }))
      } catch (cause) {
        if (ctx.signal.aborted) return
        setStatus("error", t("errFetch", { error: errorText(cause) }))
      } finally {
        setState("fetching", false)
        restoreScroll(scroll)
      }
    }

    async function testConnection() {
      const draft = state.draft
      if (!draft) return
      const baseURL = draft.baseURL.trim()
      if (!URL_PATTERN.test(baseURL)) return setStatus("error", t("errInvalidURL"))

      const scroll = captureScroll()
      setState("testing", true)
      setStatus("info", t("testing"))
      try {
        const result = await client.test({ baseURL, apiKey: draft.apiKey })
        if (ctx.signal.aborted) return
        if (!result.ok) {
          setStatus(
            "error",
            result.message === "invalid-url" ? t("errInvalidURL") : t("errTest", { error: result.message }),
          )
          return
        }
        if (result.count === 0) {
          setStatus("ok", t("statusTestEmpty", { status: result.status }))
        } else {
          setStatus("ok", t("statusTestOk", { status: result.status, count: result.count }))
        }
      } catch (cause) {
        if (ctx.signal.aborted) return
        setStatus("error", t("errTest", { error: errorText(cause) }))
      } finally {
        setState("testing", false)
        restoreScroll(scroll)
      }
    }

    function Page() {
      const editorTitle = createMemo(() => {
        const draft = state.draft
        if (!draft) return ""
        if (!state.selectedId) return t("newProvider")
        const provider = state.providers.find((item) => item.id === state.selectedId)
        return t("editing", { name: provider?.name || draft.name || draft.id })
      })

      return (
        <ctx.ui.SettingsLayout title={t("title")} description={t("description")}>
          <ctx.ui.SettingsSection
            title={t("providers")}
            footer={
              <ctx.ui.Button variant="neutral" onClick={newProvider}>
                {t("addProvider")}
              </ctx.ui.Button>
            }
          >
            <Show when={!state.loaded}>
              <ctx.ui.SettingsRow title={t("loading")} />
            </Show>

            <Show when={state.loaded && state.loadError}>
              <ctx.ui.SettingsRow
                title={t("errConfig", { error: state.loadError })}
                description={t("description")}
              >
                <ctx.ui.Button size="small" icon="refresh" onClick={() => void refresh(null)}>
                  {t("retry")}
                </ctx.ui.Button>
              </ctx.ui.SettingsRow>
            </Show>

            <Show when={state.loaded && !state.loadError && state.providers.length === 0}>
              <ctx.ui.SettingsRow title={t("noProviders")} />
            </Show>

            <For each={state.providers}>
              {(provider) => (
                <ctx.ui.SettingsRow
                  title={provider.name}
                  description={`${provider.baseURL || "—"} · ${t("modelsCount", {
                    count: provider.models.length,
                  })}`}
                >
                  <ctx.ui.Button
                    size="small"
                    variant={state.selectedId === provider.id ? "contrast" : "neutral"}
                    onClick={() => applyProvider(provider)}
                  >
                    {t("edit")}
                  </ctx.ui.Button>
                </ctx.ui.SettingsRow>
              )}
            </For>
          </ctx.ui.SettingsSection>

          <Show when={state.draft} keyed>
            {(draft) => (
              <>
                <ctx.ui.SettingsSection title={editorTitle()}>
                  <ctx.ui.SettingsRow title={t("displayName")}>
                    <ctx.ui.TextInput
                      class="cp-input"
                      label={t("displayName")}
                      placeholder={t("displayNamePlaceholder")}
                      value={draft.name}
                      onInput={onName}
                    />
                  </ctx.ui.SettingsRow>

                  <ctx.ui.SettingsRow
                    title={t("providerId")}
                    description={
                      builtins().includes(draft.id) ? t("errBuiltinId") : t("providerIdHint")
                    }
                  >
                    <ctx.ui.TextInput
                      class="cp-input"
                      label={t("providerId")}
                      placeholder={t("providerIdPlaceholder")}
                      value={draft.id}
                      invalid={!!draft.id && (!ID_PATTERN.test(draft.id) || builtins().includes(draft.id))}
                      onInput={onId}
                    />
                  </ctx.ui.SettingsRow>

                  <ctx.ui.SettingsRow title={t("baseURL")}>
                    <ctx.ui.TextInput
                      class="cp-input"
                      type="url"
                      label={t("baseURL")}
                      placeholder={t("baseURLPlaceholder")}
                      value={draft.baseURL}
                      invalid={!!draft.baseURL && !URL_PATTERN.test(draft.baseURL)}
                      onInput={(value) => setState("draft", "baseURL", value)}
                    />
                  </ctx.ui.SettingsRow>

                  <ctx.ui.SettingsRow title={t("apiKey")}>
                    <div class="cp-inline">
                      <ctx.ui.TextInput
                        class="cp-input"
                        type={showKey() ? "text" : "password"}
                        label={t("apiKey")}
                        placeholder={t("apiKeyPlaceholder")}
                        value={draft.apiKey}
                        onInput={(value) => setState("draft", "apiKey", value)}
                      />
                      <ctx.ui.Button
                        size="small"
                        variant="ghost"
                        icon={showKey() ? "outline-eye-slash" : "eye"}
                        onClick={() => setShowKey(!showKey())}
                      >
                        {showKey() ? t("hideKey") : t("showKey")}
                      </ctx.ui.Button>
                    </div>
                  </ctx.ui.SettingsRow>
                </ctx.ui.SettingsSection>

                <ctx.ui.SettingsSection
                  title={t("models")}
                  footer={
                    <div class="cp-actions">
                      <ctx.ui.Button
                        variant="contrast"
                        busy={state.saving}
                        disabled={state.saving || state.deleting}
                        onClick={() => void save()}
                      >
                        {t("saveProvider")}
                      </ctx.ui.Button>
                      <Show when={state.selectedId}>
                        <ctx.ui.Button
                          variant="danger"
                          busy={state.deleting}
                          disabled={state.saving || state.deleting}
                          onClick={() => void removeProvider()}
                        >
                          {t("deleteProvider")}
                        </ctx.ui.Button>
                      </Show>
                      <span class="cp-spacer" />
                      <ctx.ui.Button type="button" variant="ghost" onClick={cancelEdit}>
                        {t("cancel")}
                      </ctx.ui.Button>
                    </div>
                  }
                >
                  <div class="cp-models">
                    <div class="cp-toolbar">
                      <div class="cp-search">
                        <ctx.ui.TextInput
                          type="search"
                          label={t("searchModels")}
                          placeholder={t("searchModels")}
                          value={search()}
                          onInput={(value) => setSearch(value)}
                        />
                      </div>
                      <ctx.ui.Button
                        size="small"
                        icon="download"
                        busy={state.fetching}
                        disabled={state.fetching || state.testing}
                        onClick={() => void fetchModels()}
                      >
                        {t("fetchModels")}
                      </ctx.ui.Button>
                      <ctx.ui.Button
                        size="small"
                        icon="speed-test"
                        busy={state.testing}
                        disabled={state.fetching || state.testing}
                        onClick={() => void testConnection()}
                      >
                        {t("testConnection")}
                      </ctx.ui.Button>
                    </div>

                    <div class="cp-count">
                      {t("selectedCount", { count: selectedCount() })}
                      {state.fetched
                        ? ` · ${t("visibleCount", {
                            selected: visibleSelected(),
                            total: filtered().length,
                          })}`
                        : ""}
                    </div>

                    <div class="cp-manual">
                      <ctx.ui.TextInput
                        label={t("manualModel")}
                        placeholder={t("manualModelPlaceholder")}
                        value={manualModel()}
                        onSubmit={() => addManualModel()}
                        onInput={(value) => setManualModel(value)}
                      />
                      <ctx.ui.Button
                        size="small"
                        icon="plus"
                        disabled={!manualModel().trim()}
                        onClick={addManualModel}
                      >
                        {t("add")}
                      </ctx.ui.Button>
                    </div>

                    <Show when={state.fetched}>
                      <div class="cp-toolbar">
                        <ctx.ui.Button size="small" variant="ghost" onClick={selectAllVisible}>
                          {t("selectAll")}
                        </ctx.ui.Button>
                        <ctx.ui.Button size="small" variant="ghost" onClick={deselectAllVisible}>
                          {t("deselectAll")}
                        </ctx.ui.Button>
                      </div>

                      <Show
                        when={filtered().length > 0}
                        fallback={
                          <p class="cp-hint">
                            {(state.fetched?.length ?? 0) === 0 ? t("noModels") : t("noMatch")}
                          </p>
                        }
                      >
                        <div class="cp-list">
                          <For each={filtered()}>
                            {(model) => (
                              <label class="cp-model">
                                <input
                                  type="checkbox"
                                  checked={selectedSet().has(model.id)}
                                  onChange={() => toggleModel(model)}
                                />
                                <VendorIcon model={model} icons={state.icons} />
                                <span class="cp-model-main">
                                  <span class="cp-model-id">{model.id}</span>
                                  <Show when={model.name && model.name !== model.id}>
                                    <span class="cp-model-name">{model.name}</span>
                                  </Show>
                                </span>
                              </label>
                            )}
                          </For>
                        </div>
                      </Show>
                    </Show>

                    <Show when={draft.models.length > 0}>
                      <div class="cp-selected">
                        <div class="cp-subhead">{t("selectedModels")}</div>
                        <For each={draft.models}>
                          {(model) => (
                            <div class="cp-selected-row">
                              <VendorIcon model={model} icons={state.icons} />
                              <span class="cp-model-id">{model.id}</span>
                              <ctx.ui.IconButton
                                icon="close-small"
                                size="small"
                                label={t("remove")}
                                onClick={() => removeModel(model.id)}
                              />
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>

                    <Show when={!state.fetched && draft.models.length === 0}>
                      <p class="cp-hint">{t("noModels")}</p>
                    </Show>

                    <p class="cp-hint">{t("modelsDescription")}</p>
                  </div>
                </ctx.ui.SettingsSection>
              </>
            )}
          </Show>

          <Show when={!state.draft}>
            <p class="cp-hint">{t("unsaved")}</p>
          </Show>

          <Show when={state.status}>
            {(status) => (
              <div class={`cp-status is-${status().tone}`} role="status">
                {status().text}
              </div>
            )}
          </Show>

          <Show when={state.configPath}>
            <p class="cp-config">{t("configPath", { path: state.configPath })}</p>
          </Show>

          <a
            class="cp-star"
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => {
              event.preventDefault()
              ctx.system.openExternal(REPO_URL)
            }}
          >
            ★ {t("starCta")}
          </a>
        </ctx.ui.SettingsLayout>
      )
    }

    ctx.add(SettingsPage, () => ({
      id: "custom-providers",
      title: t("title"),
      icon: "providers" as const,
      render: () => <Page />,
    }))

    void refresh(null)
  },

  main(ctx) {
    const pluginDir = pluginDirectory()
    ensureIconDirectory(pluginDir)

    ctx.provide(CustomProviders, {
      list: () => listProviders(pluginDir),
      save: (input) => saveProvider(input.provider, input.previousId),
      remove: (input) => deleteProvider(input.id),
      test: (input) => testConnection(input.baseURL, input.apiKey),
      fetchModels: (input) => fetchModels(input.baseURL, input.apiKey, pluginDir, input.providerId ?? ""),
    })
  },
})
