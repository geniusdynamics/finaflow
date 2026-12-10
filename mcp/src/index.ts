// ABOUTME: FinaFlow MCP server entrypoint over stdio.
// ABOUTME: Requires FINAFLOW_API_KEY and FINAFLOW_BASE_URL; no database or statement files are stored.

import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { FinaFlowClient, FinaFlowInstanceClient } from "./client.js";
import { registerInstanceTools, registerTools } from "./tools.js";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`[finaflow-mcp] Missing ${name}. Set it in the MCP server environment.`);
    process.exit(1);
  }
  return value;
}

const client = new FinaFlowClient({
  baseUrl: required("FINAFLOW_BASE_URL"),
  apiKey: required("FINAFLOW_API_KEY"),
  timeoutMs: Number(process.env.FINAFLOW_TIMEOUT_MS ?? 60_000),
});

const server = new McpServer({
  name: "finaflow",
  version: "0.1.0",
});

registerTools(server, client);

// Instance control is a second credential (a `fic_` controller key plus the
// FinaBill account id it was issued to). Without both, its tools are not
// registered at all rather than failing on every call.
const controllerKey = process.env.FINAFLOW_CONTROLLER_KEY;
const controllerId = process.env.FINAFLOW_CONTROLLER_ID;
if (controllerKey && controllerId) {
  registerInstanceTools(
    server,
    new FinaFlowInstanceClient({
      baseUrl: process.env.FINAFLOW_BASE_URL!,
      controllerKey,
      controllerId,
      timeoutMs: Number(process.env.FINAFLOW_TIMEOUT_MS ?? 60_000),
    }),
  );
} else {
  console.error("[finaflow-mcp] Instance-control tools off: set FINAFLOW_CONTROLLER_KEY and FINAFLOW_CONTROLLER_ID to enable them.");
}

await server.connect(new StdioServerTransport());
console.error("[finaflow-mcp] Connected over stdio.");
