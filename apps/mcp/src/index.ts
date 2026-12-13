#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { serveHttp } from "./http";
import { createMcpServer } from "./shared";

import "./assets.ts";
import "./bookmarks.ts";
import "./feedback.ts";
import "./highlights.ts";
import "./lists.ts";
import "./tags.ts";

if (process.env.KARAKEEP_MCP_SERVER_URL) {
  serveHttp(createMcpServer);
} else {
  serveStdio(createMcpServer);
}
