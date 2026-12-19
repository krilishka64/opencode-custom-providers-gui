/**
 * The server part of the plugin. It owns every filesystem and network call:
 * the desktop window only draws the page and asks for data through the
 * `custom-providers` RPC defined in `contract.ts`.
 *
 * The id keeps the plugin (and therefore its `./gui-experimental` part) under a
 * stable name in the desktop plugin list.
 */
// Type-only: `Plugin.define` from the host is an identity function, so the
// server half ships a plain object and needs no host package at runtime.
import type { Plugin } from "@opencode/plugin"
import { deleteProvider, fetchModels, listProviders, saveProvider, testConnection } from "./config.js"
import { CustomProviders } from "./contract.js"
import { pluginDirectory } from "./icons.js"

const plugin: Plugin.Plugin = {
  id: "custom-providers",

  async setup(ctx) {
    const pluginDir = pluginDirectory()

    try {
      await ctx.rpc.register(CustomProviders, {
        list: async () => listProviders(pluginDir) as never,
        save: async (input) =>
          saveProvider(
            (input as { provider: Parameters<typeof saveProvider>[0] }).provider,
            (input as { previousId?: string }).previousId,
          ) as never,
        remove: async (input) => deleteProvider((input as { id: string }).id) as never,
        test: async (input) =>
          testConnection((input as { baseURL: string }).baseURL, (input as { apiKey: string }).apiKey) as never,
        fetchModels: async (input) =>
          fetchModels(
            (input as { baseURL: string }).baseURL,
            (input as { apiKey: string }).apiKey,
            pluginDir,
            (input as { providerId?: string }).providerId ?? "",
          ) as never,
      })
    } catch (cause) {
      // A second location can load this plugin while the first already
      // registered the RPC. One registration serves the whole server.
      console.warn(`custom-providers: RPC registration skipped: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  },
}

export default plugin