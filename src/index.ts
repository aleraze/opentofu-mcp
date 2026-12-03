#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTools } from "./tools.js";
import { binary, workdir } from "./tofu.js";

const server = new McpServer({
  name: "opentofu-mcp",
  version: "0.1.0",
});

registerTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);

// stdout is reserved for the MCP protocol: diagnostics go to stderr.
console.error(`opentofu-mcp ready · workdir=${workdir()} · binary=${binary()}`);
