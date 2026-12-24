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

type KarakeepClient = ReturnType<typeof createKarakeepClient>;

const currentClient = new AsyncLocalStorage<KarakeepClient>();

// The client of the server that's running the tool (see createMcpServer).
export const karakeepClient = new Proxy({} as KarakeepClient, {
  get: (_, prop) => {
    const client = currentClient.getStore();
    if (!client) {
      throw new Error("karakeepClient can only be used by a running tool");
    }
    return Reflect.get(client, prop);
  },
});

type ToolRegistration = (server: McpServer) => void;

const toolRegistrations: ToolRegistration[] = [];

// The Claude and OpenAI directories require every tool to set these hints.
type RequiredToolAnnotations = ToolAnnotations &
  Required<
    Pick<ToolAnnotations, "readOnlyHint" | "destructiveHint" | "openWorldHint">
  >;

export function registerTool<
  OutputArgs extends StandardSchemaWithJSON,
  InputArgs extends StandardSchemaWithJSON | undefined = undefined,
>(
  name: string,
  config: {
    title: string;
    description?: string;
    inputSchema?: InputArgs;
    outputSchema?: OutputArgs;
    annotations: RequiredToolAnnotations;
    icons?: Icon[];
    _meta?: Record<string, unknown>;
  },
  callback: ToolCallback<InputArgs>,
) {
  toolRegistrations.push((server) => {
    // Keeps the client that createMcpServer registers the tool with.
    server.registerTool(name, config, AsyncLocalStorage.bind(callback));
  });
}

// The tools of the server call Karakeep with the given client.
export function createMcpServer(client: KarakeepClient) {
  const server = new McpServer({
    name: "Karakeep",
    version: packageJson.version,
  });

  currentClient.run(client, () => {
    for (const register of toolRegistrations) {
      register(server);
    }
  });

  return server;
}

export const turndownService = new TurndownService();
