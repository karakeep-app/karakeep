import { AsyncLocalStorage } from "node:async_hooks";
import { McpServer } from "@modelcontextprotocol/server";
import type {
  Icon,
  StandardSchemaWithJSON,
  ToolAnnotations,
  ToolCallback,
} from "@modelcontextprotocol/server";
import TurndownService from "turndown";

import { createKarakeepClient } from "@karakeep/sdk";

import packageJson from "../package.json";

export const apiAddr = process.env.KARAKEEP_API_ADDR?.replace(/\/+$/, "");
const apiKey = process.env.KARAKEEP_API_KEY;

const getCustomHeaders = () => {
  try {
    return process.env.KARAKEEP_CUSTOM_HEADERS
      ? JSON.parse(process.env.KARAKEEP_CUSTOM_HEADERS)
      : {};
  } catch (e) {
    console.error("Failed to parse KARAKEEP_CUSTOM_HEADERS", e);
    return {};
  }
};

function createClient(token: string | undefined) {
  return createKarakeepClient({
    baseUrl: `${apiAddr}/api/v1`,
    headers: {
      ...getCustomHeaders(),
      "Content-Type": "application/json",
      authorization: `Bearer ${token}`,
    },
  });
}

type KarakeepClient = ReturnType<typeof createClient>;

// When serving over HTTP, each request is handled with the access token of the
// user who sent it rather than with KARAKEEP_API_KEY.
const requestClient = new AsyncLocalStorage<KarakeepClient>();

export function runWithAccessToken<T>(token: string, fn: () => T): T {
  return requestClient.run(createClient(token), fn);
}

const apiKeyClient = createClient(apiKey);

export const karakeepClient = new Proxy(apiKeyClient, {
  get: (target, prop) => {
    const client = requestClient.getStore();
    if (!client && process.env.KARAKEEP_MCP_SERVER_URL) {
      throw new Error("The API key can't be used when serving over HTTP");
    }
    return Reflect.get(client ?? target, prop);
  },
});

type ToolRegistration = (server: McpServer) => void;

const toolRegistrations: ToolRegistration[] = [];

export function registerTool<
  OutputArgs extends StandardSchemaWithJSON,
  InputArgs extends StandardSchemaWithJSON | undefined = undefined,
>(
  name: string,
  config: {
    title?: string;
    description?: string;
    inputSchema?: InputArgs;
    outputSchema?: OutputArgs;
    annotations?: ToolAnnotations;
    icons?: Icon[];
    _meta?: Record<string, unknown>;
  },
  callback: ToolCallback<InputArgs>,
) {
  toolRegistrations.push((server) => {
    server.registerTool(name, config, callback);
  });
}

export function createMcpServer() {
  const server = new McpServer({
    name: "Karakeep",
    version: packageJson.version,
  });

  for (const register of toolRegistrations) {
    register(server);
  }

  return server;
}

export const turndownService = new TurndownService();
