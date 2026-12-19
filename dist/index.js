import { deleteProvider, fetchModels, listProviders, saveProvider, testConnection } from "./config.js";
import { CustomProviders } from "./contract.js";
import { pluginDirectory } from "./icons.js";
const plugin = {
    id: "custom-providers",
    async setup(ctx) {
        const pluginDir = pluginDirectory();
        try {
            await ctx.rpc.register(CustomProviders, {
                list: async () => listProviders(pluginDir),
                save: async (input) => saveProvider(input.provider, input.previousId),
                remove: async (input) => deleteProvider(input.id),
                test: async (input) => testConnection(input.baseURL, input.apiKey),
                fetchModels: async (input) => fetchModels(input.baseURL, input.apiKey, pluginDir, input.providerId ?? ""),
            });
        }
        catch (cause) {
            // A second location can load this plugin while the first already
            // registered the RPC. One registration serves the whole server.
            console.warn(`custom-providers: RPC registration skipped: ${cause instanceof Error ? cause.message : String(cause)}`);
        }
    },
};
export default plugin;
