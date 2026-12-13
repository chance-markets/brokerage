import { keyStandIn, oauthStandIn, sseStandIn } from "./mcp-standins";

const oauth = await oauthStandIn();
const header = await keyStandIn("x-key", "fixture-key");
const legacy = await sseStandIn();
console.log(JSON.stringify({ oauth: oauth.url, key: header.base + "/mcp", sse: legacy.url }));
process.stdin.resume();
process.stdin.on("end", () => process.exit());
