import { keyStandIn, oauthStandIn, sseStandIn } from "./mcp-standins";

// Only loopback port numbers cross the pipe into the Rust test.
const ports = {
  pkce: await oauthStandIn(),
  header: await keyStandIn("x-key", "fixture-key"),
  sse: await sseStandIn(),
};
process.stdout.write(JSON.stringify(ports) + "\n");
process.stdin.resume();
process.stdin.on("end", () => process.exit());
