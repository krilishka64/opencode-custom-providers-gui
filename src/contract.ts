import { Schema } from "effect"
import { Ipc } from "@opencode/plugin/gui"

export interface ProviderModel {
  readonly id: string
  readonly name: string
  /** The `owned_by` field of the `/models` response, when the API sends one. */
  readonly ownedBy?: string
}

/**
 * A monochrome SVG logo. The window never renders it as an image: the markup is
 * used as a CSS mask so only `currentColor` shows through and the icon follows
 * the active theme.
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

const Model = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  ownedBy: Schema.optional(Schema.String),
})

const IconSource = Schema.Struct({ type: Schema.Literal("svg"), content: Schema.String })

const Provider = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  baseURL: Schema.String,
  apiKey: Schema.String,
  models: Schema.Array(Model),
})

const ListOutput = Schema.Struct({
  configPath: Schema.String,
  locale: Schema.String,
  builtins: Schema.Array(Schema.String),
  providers: Schema.Array(Provider),
  icons: Schema.Record(Schema.String, IconSource),
})

const SaveOutput = Schema.Struct({
  ok: Schema.Boolean,
  configPath: Schema.String,
  error: Schema.String,
})

const DeleteOutput = Schema.Struct({
  ok: Schema.Boolean,
  error: Schema.String,
})

const TestOutput = Schema.Struct({
  ok: Schema.Boolean,
  status: Schema.Number,
  count: Schema.Number,
  message: Schema.String,
})

const FetchOutput = Schema.Struct({
  ok: Schema.Boolean,
  url: Schema.String,
  error: Schema.String,
  models: Schema.Array(Model),
  icons: Schema.Record(Schema.String, IconSource),
})

/**
 * The bridge between the settings page (a window) and the main process, which
 * owns the filesystem and the network.
 *
 * The id is prefixed with the plugin id, as `ctx.provide`/`ctx.main` require.
 */
export const CustomProviders = Ipc.define({
  id: "custom-providers.rpc",
  methods: {
    list: { output: ListOutput },
    save: {
      input: Schema.Struct({ provider: Provider, previousId: Schema.optional(Schema.String) }),
      output: SaveOutput,
    },
    remove: { input: Schema.Struct({ id: Schema.String }), output: DeleteOutput },
    test: { input: Schema.Struct({ baseURL: Schema.String, apiKey: Schema.String }), output: TestOutput },
    fetchModels: {
      input: Schema.Struct({
        baseURL: Schema.String,
        apiKey: Schema.String,
        providerId: Schema.optional(Schema.String),
      }),
      output: FetchOutput,
    },
  },
})
