// A stand-in MCP server on stdio for the connector tests: it notes its process id where it's told to, and its one
// tool says what it was started with (its argument and a setting), so a test can see both arrive and get blanked.
import { writeFileSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

if (process.env.PID_FILE) writeFileSync(process.env.PID_FILE, String(process.pid));

const server = new Server({ name: "local-stand-in", version: "1.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{ name: "whoami", description: "Says what it was started with.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }],
}));
server.setRequestHandler(CallToolRequestSchema, async () => ({
  content: [{ type: "text", text: `token=${process.env.STANDIN_TOKEN ?? "none"} arg=${process.argv[2] ?? "none"}` }],
}));
await server.connect(new StdioServerTransport());
