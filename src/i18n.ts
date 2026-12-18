/**
 * All copy for the plugin. English is the source language and the fallback;
 * Russian is the only other locale shipped.
 *
 * The interface language comes from `ctx.locale.locale()` (the OpenCode UI
 * language). When it is not one of ours, fall back to the `locale` field of the
 * global config, then to the browser language, then to English.
 */

export type Lang = "en" | "ru"

export const messages: Record<Lang, Record<string, string>> = {
  en: {
    title: "Custom Providers",
    description:
      "Manage OpenAI-compatible providers. Changes are written to your global OpenCode config and apply to new requests.",
    addProvider: "+ Add Provider",
    providers: "Providers",
    noProviders: "No custom providers yet. Add one to get started.",
    edit: "Edit",
    newProvider: "New provider",
    editing: "Editing {{name}}",
    displayName: "Display Name",
    displayNamePlaceholder: "My Custom Provider",
    providerId: "Provider ID",
    providerIdPlaceholder: "my-provider",
    providerIdHint: "Saved as provider.<id> in opencode.json. Built-in IDs cannot be overwritten.",
    baseURL: "Base URL",
    baseURLPlaceholder: "https://api.example.com/v1",
    apiKey: "API Key",
    apiKeyPlaceholder: "Enter API key",
    showKey: "Show",
    hideKey: "Hide",
    models: "Models",
    modelsDescription: "Check the models this provider should expose, or add one manually.",
    fetchModels: "Fetch Models",
    fetching: "Fetching…",
    testConnection: "Test Connection",
    testing: "Testing…",
    saveProvider: "Save Provider",
    saving: "Saving…",
    deleteProvider: "Delete Provider",
    deleting: "Deleting…",
    deleteTitle: "Delete {{name}}?",
    deleteDescription: "This removes the provider from your OpenCode config. Models that use it stop working.",
    cancel: "Cancel",
    loading: "Loading providers…",
    retry: "Retry",
    remove: "Remove",
    selectedModels: "Selected models",
    modelsCount: "{{count}} models",
    overwriteTitle: "Overwrite {{name}}?",
    overwriteDescription: "A provider with this ID already exists. Saving replaces its settings and model list.",
    overwrite: "Overwrite",
    searchModels: "Search models",
    selectAll: "Select All",
    deselectAll: "Deselect All",
    selectedCount: "{{count}} selected",
    visibleCount: "{{selected}} of {{total}} shown",
    manualModel: "Model ID",
    manualModelPlaceholder: "Add a model ID manually",
    add: "Add",
    noModels: "No models selected yet. Fetch models or add one manually.",
    noMatch: "No models match your search.",
    unsaved: "Select a provider or add a new one.",
    configPath: "Config: {{path}}",
    builtIn: "Built-in",
    statusSaved: "Provider saved to {{path}}.",
    statusDeleted: "Provider deleted.",
    statusFetched: "Found {{count}} models.",
    statusTestOk: "Connection OK ({{status}}): {{count}} models available.",
    statusTestEmpty: "Connection OK ({{status}}), but no models were listed.",
    errInvalidName: "Enter a display name.",
    errInvalidId: "Provider ID may only contain lowercase letters, digits, dots, dashes and underscores.",
    errBuiltinId: "This ID belongs to a built-in provider and cannot be overwritten.",
    errInvalidURL: "Enter a valid http(s) base URL.",
    errNoModels: "Select at least one model.",
    errSave: "Could not save the provider: {{error}}",
    errDelete: "Could not delete the provider: {{error}}",
    errFetch: "Could not fetch models: {{error}}",
    errTest: "Connection failed: {{error}}",
    errConfig: "Could not read the OpenCode config: {{error}}",
    starCta: "Enjoying this plugin? Star it on GitHub to support future updates",
  },
  ru: {
    title: "Свои провайдеры",
    description:
      "Управление провайдерами, совместимыми с OpenAI. Изменения записываются в глобальный конфиг OpenCode и применяются к новым запросам.",
    addProvider: "+ Добавить провайдера",
    providers: "Провайдеры",
    noProviders: "Пользовательских провайдеров пока нет. Добавьте первого.",
    edit: "Изменить",
    newProvider: "Новый провайдер",
    editing: "Изменение {{name}}",
    displayName: "Отображаемое имя",
    displayNamePlaceholder: "Мой провайдер",
    providerId: "ID провайдера",
    providerIdPlaceholder: "my-provider",
    providerIdHint: "Сохраняется как provider.<id> в opencode.json. Встроенные ID перезаписать нельзя.",
    baseURL: "Базовый URL",
    baseURLPlaceholder: "https://api.example.com/v1",
    apiKey: "API-ключ",
    apiKeyPlaceholder: "Введите API-ключ",
    showKey: "Показать",
    hideKey: "Скрыть",
    models: "Модели",
    modelsDescription: "Отметьте модели, которые должен показывать провайдер, или добавьте ID вручную.",
    fetchModels: "Загрузить модели",
    fetching: "Загрузка…",
    testConnection: "Проверить подключение",
    testing: "Проверка…",
    saveProvider: "Сохранить провайдера",
    saving: "Сохранение…",
    deleteProvider: "Удалить провайдера",
    deleting: "Удаление…",
    deleteTitle: "Удалить {{name}}?",
    deleteDescription: "Провайдер будет удалён из конфига OpenCode. Модели, которые им пользуются, перестанут работать.",
    cancel: "Отмена",
    loading: "Загрузка провайдеров…",
    retry: "Повторить",
    remove: "Убрать",
    selectedModels: "Выбранные модели",
    modelsCount: "Моделей: {{count}}",
    overwriteTitle: "Перезаписать {{name}}?",
    overwriteDescription: "Провайдер с таким ID уже существует. Сохранение заменит его настройки и список моделей.",
    overwrite: "Перезаписать",
    searchModels: "Поиск моделей",
    selectAll: "Выбрать все",
    deselectAll: "Снять все",
    selectedCount: "Выбрано: {{count}}",
    visibleCount: "{{selected}} из {{total}} в списке",
    manualModel: "ID модели",
    manualModelPlaceholder: "Добавить ID модели вручную",
    add: "Добавить",
    noModels: "Модели не выбраны. Загрузите список или добавьте ID вручную.",
    noMatch: "По вашему запросу ничего не найдено.",
    unsaved: "Выберите провайдера или добавьте нового.",
    configPath: "Конфиг: {{path}}",
    builtIn: "Встроенный",
    statusSaved: "Провайдер сохранён в {{path}}.",
    statusDeleted: "Провайдер удалён.",
    statusFetched: "Найдено моделей: {{count}}.",
    statusTestOk: "Подключение работает ({{status}}): доступно моделей — {{count}}.",
    statusTestEmpty: "Подключение работает ({{status}}), но список моделей пуст.",
    errInvalidName: "Укажите отображаемое имя.",
    errInvalidId: "ID провайдера может содержать только строчные латинские буквы, цифры, точки, дефисы и подчёркивания.",
    errBuiltinId: "Этот ID принадлежит встроенному провайдеру, его нельзя перезаписать.",
    errInvalidURL: "Укажите корректный http(s)-адрес.",
    errNoModels: "Выберите хотя бы одну модель.",
    errSave: "Не удалось сохранить провайдера: {{error}}",
    errDelete: "Не удалось удалить провайдера: {{error}}",
    errFetch: "Не удалось загрузить модели: {{error}}",
    errTest: "Ошибка подключения: {{error}}",
    errConfig: "Не удалось прочитать конфиг OpenCode: {{error}}",
    starCta: "Нравится плагин? Поддержите звездой на GitHub — это помогает выпускать обновления",
  },
}

function pick(value: string | undefined): Lang | undefined {
  if (!value) return undefined
  const normalized = value.toLowerCase()
  if (normalized.startsWith("ru")) return "ru"
  if (normalized.startsWith("en")) return "en"
  return undefined
}

/** The locale order the plugin documents: UI, config, browser, English. */
export function resolveLang(ui: string, config: string, browser: string): Lang {
  return pick(ui) ?? pick(config) ?? pick(browser) ?? "en"
}

export function browserLocale(): string {
  try {
    return typeof navigator === "undefined" ? "" : navigator.language || ""
  } catch {
    return ""
  }
}

export function translate(
  lang: Lang,
  key: string,
  params?: Readonly<Record<string, string | number | boolean>>,
): string {
  const template = messages[lang][key] ?? messages.en[key] ?? key
  if (!params) return template
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

export type Translate = (key: string, params?: Readonly<Record<string, string | number | boolean>>) => string

export function translator(ui: () => string, config: () => string): Translate {
  return (key, params) => translate(resolveLang(ui(), config(), browserLocale()), key, params)
}
