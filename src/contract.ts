// Type-only: `Rpc.define` from the host is an identity function that only
// rejects error names starting with `rpc.` (none are used here), so the
// definition can be a plain object and the host package stays a dev dependency.
import type { Rpc } from "@opencode/plugin/rpc"

export interface ProviderModel {
  readonly id: string
  readonly name: string
  /** The `owned_by` field of the `/models` response, when the API sends one. */
  readonly ownedBy?: string
}

/**
 * A monochrome SVG logo. The window renders it as an image, so the drawing
 * follows the theme only as far as the source allows.
 */
export type VendorIconSource = { readonly type: "svg"; readonly content: string }

export interface ProviderInfo {
  readonly id: string
  readonly name: string
  readonly baseURL: string
  readonly apiKey: string
  readonly models: readonly ProviderModel[]
}

export interface ListResult {
  readonly configPath: string
  readonly locale: string
  readonly builtins: readonly string[]
  readonly providers: readonly ProviderInfo[]
  readonly icons: Readonly<Record<string, VendorIconSource>>
}

export interface SaveResult {
  readonly ok: boolean
  readonly configPath: string
  readonly error: string
}

export interface DeleteResult {
  readonly ok: boolean
  readonly error: string
}

export interface TestResult {
  readonly ok: boolean
  readonly status: number
  readonly count: number
  readonly message: string
}

export interface FetchResult {
  readonly ok: boolean
  readonly url: string
  readonly error: string
  readonly models: readonly ProviderModel[]
  readonly icons: Readonly<Record<string, VendorIconSource>>
}

/** An object with no keys, for the methods that take or return nothing else. */
const EMPTY = {
  type: "object",
  properties: {},
  required: [],
  additionalProperties: false,
} as const

const MODEL = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    ownedBy: { type: "string" },
  },
  required: ["id", "name"],
  additionalProperties: false,
} as const

const MODELS = {
  type: "array",
  items: MODEL,
} as const

const ICONS = {
  type: "object",
  additionalProperties: {
    type: "object",
    properties: {
      type: { type: "string" },
      content: { type: "string" },
    },
    required: ["type", "content"],
    additionalProperties: false,
  },
} as const

const PROVIDER = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    baseURL: { type: "string" },
    apiKey: { type: "string" },
    models: MODELS,
  },
  required: ["id", "name", "baseURL", "apiKey", "models"],
  additionalProperties: false,
} as const

const PROVIDERS = {
  type: "array",
  items: PROVIDER,
} as const

/**
 * The methods the desktop window calls. They run in the OpenCode server, which
 * owns the filesystem and the network; the window only draws the result.
 */
export const CustomProviders = {
  id: "custom-providers",
  methods: {
    list: {
      input: EMPTY,
      output: {
        type: "object",
        properties: {
          configPath: { type: "string" },
          locale: { type: "string" },
          builtins: { type: "array", items: { type: "string" } },
          providers: PROVIDERS,
          icons: ICONS,
        },
        required: ["configPath", "locale", "builtins", "providers", "icons"],
        additionalProperties: false,
      },
    },
    save: {
      input: {
        type: "object",
        properties: {
          provider: PROVIDER,
          previousId: { type: "string" },
        },
        required: ["provider"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          configPath: { type: "string" },
          error: { type: "string" },
        },
        required: ["ok", "configPath", "error"],
        additionalProperties: false,
      },
    },
    remove: {
      input: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          error: { type: "string" },
        },
        required: ["ok", "error"],
        additionalProperties: false,
      },
    },
    test: {
      input: {
        type: "object",
        properties: {
          baseURL: { type: "string" },
          apiKey: { type: "string" },
        },
        required: ["baseURL", "apiKey"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          status: { type: "number" },
          count: { type: "number" },
          message: { type: "string" },
        },
        required: ["ok", "status", "count", "message"],
        additionalProperties: false,
      },
    },
    fetchModels: {
      input: {
        type: "object",
        properties: {
          baseURL: { type: "string" },
          apiKey: { type: "string" },
          providerId: { type: "string" },
        },
        required: ["baseURL", "apiKey"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          url: { type: "string" },
          error: { type: "string" },
          models: MODELS,
          icons: ICONS,
        },
        required: ["ok", "url", "error", "models", "icons"],
        additionalProperties: false,
      },
    },
  },
  events: {},
} as const satisfies Rpc.PortableDefinition