/** The same unauthenticated, read-only market endpoints in both hosts. */
export function publicMarketRead(path: string, method = "GET", body?: unknown): boolean {
  return method.toUpperCase() === "GET" && body === undefined && /^\/api\/(pm\/feed|pm\/prices|oc\/tokens?|oc\/chart)(\?|$)/.test(path);
}

export const priceFeed = (path: string) => /^\/api\/pm\/prices(\?|$)/.test(path);
