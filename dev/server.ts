import type { Plugin } from "vite";
import { mockFeed, mockRequest } from "./mock";

// A loopback-only stand-in for the remote service. Only a debug host can select this origin.
export function mockServer(): Plugin {
  return {
    name: "brokerage-stand-in",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith("/__mock/api/")) return next();
        const path = req.url.slice("/__mock".length);
        const abort = new AbortController();
        res.on("close", () => abort.abort());
        if (req.headers.accept === "text/event-stream") {
          const feed = mockFeed(path, abort.signal);
          if (!feed?.body) return res.writeHead(404).end();
          res.writeHead(200, { "content-type": "text/event-stream" });
          const reader = feed.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return res.end();
            res.write(value);
          }
        }
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const token = req.headers.authorization?.replace(/^Bearer /, "") ?? null;
        const r = await mockRequest(path, req.method ?? "GET", raw ? JSON.parse(raw) : undefined, token);
        res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.json));
      });
    },
  };
}
