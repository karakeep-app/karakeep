#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { createKarakeepClient } from "@karakeep/sdk";

import { createMcpServer } from "./server";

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

const client = createKarakeepClient({
  baseUrl: `${process.env.KARAKEEP_API_ADDR}/api/v1`,
  headers: {
    ...getCustomHeaders(),
    "X-Karakeep-Client": "mcp",
    "Content-Type": "application/json",
    authorization: `Bearer ${process.env.KARAKEEP_API_KEY}`,
  },
});

serveStdio(() => createMcpServer(client));
