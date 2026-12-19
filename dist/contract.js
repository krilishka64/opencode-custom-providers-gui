/** An object with no keys, for the methods that take or return nothing else. */
const EMPTY = {
    type: "object",
    properties: {},
    required: [],
    additionalProperties: false,
};
const MODEL = {
    type: "object",
    properties: {
        id: { type: "string" },
        name: { type: "string" },
        ownedBy: { type: "string" },
    },
    required: ["id", "name"],
    additionalProperties: false,
};
const MODELS = {
    type: "array",
    items: MODEL,
};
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
};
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
};
const PROVIDERS = {
    type: "array",
    items: PROVIDER,
};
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
};
