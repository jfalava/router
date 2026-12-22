import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { convertV4MiniflareOptions, Miniflare, Response } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { defineRouter } from "../src/index.ts";

/** The built package, as npm ships it. */
const dist = fileURLToPath(new URL("../dist", import.meta.url));
const esModule = (name: string, file: string) => ({
  type: "ESModule" as const,
  path: path.join(dist, name),
  contents: readFileSync(file, "utf8"),
});

const api = {
  fetch: async (request: { method: string; url: string; text(): Promise<string> }) =>
    new Response(`${request.method} ${new URL(request.url).pathname} ${await request.text()}`),
};

const table = defineRouter(
  { API: api },
  {
    routes: [
      { path: "/api", binding: "API", upstreamPath: "/" },
      {
        path: "/covers",
        proxy: {
          origin: "https://images.example",
          path: "/covers",
          userAgent: "router-test",
          cacheSeconds: 60,
          allowedPathPatterns: [String.raw`^/\w+\.jpg$`],
        },
      },
    ],
  },
);

const ROUTER_JSON = JSON.stringify(table);

/** Runs the built Worker in workerd, the runtime Cloudflare deploys it to. */
describe("the built Worker in workerd", () => {
  const outbound: Array<string> = [];
  const miniflare = new Miniflare(
    convertV4MiniflareOptions({
      modulesRoot: dist,
      modules: [
        esModule("worker.js", path.join(dist, "worker.js")),
        ...globSync("*.js", { cwd: dist })
          .filter((name) => name !== "worker.js")
          .map((name) => esModule(name, path.join(dist, name))),
        esModule("valibot", fileURLToPath(import.meta.resolve("valibot"))),
      ],
      compatibilityDate: "2026-12-17",
      bindings: { ROUTER: JSON.parse(ROUTER_JSON) },
      kvNamespaces: ["ROUTER_BLOCKLIST"],
      serviceBindings: { API: api.fetch },
      outboundService: (request) => {
        outbound.push(`${request.method} ${request.url} ${request.headers.get("user-agent")}`);
        return new Response("jpeg", { headers: { "content-type": "image/jpeg" } });
      },
    }),
  );

  const send = async (pathname: string, init?: Parameters<Miniflare["dispatchFetch"]>[1]) => {
    const response = await miniflare.dispatchFetch(`https://router.example${pathname}`, init);
    return [response.status, await response.text()];
  };

  beforeAll(async () => {
    const kv = await miniflare.getKVNamespace("ROUTER_BLOCKLIST");
    await kv.put("blocked-countries", '["IL"]');
    await kv.put("blocked-crawlers", '["GPTBot", "meta-externalagent"]');
  });
  afterAll(() => miniflare.dispose());

  it("forwards to a service binding, with the method and body", async () => {
    expect(await send("/api/posts", { method: "POST", body: "hello" })).toEqual([
      200,
      "POST /posts hello",
    ]);
  });

  it("applies both blocklists from KV", async () => {
    const crawler = { headers: { "user-agent": "meta-externalagent/1.1" } };
    expect(await send("/api", { cf: { country: "IL" } })).toEqual([403, "Access denied"]);
    expect(await send("/api", crawler)).toEqual([403, "Access denied"]);
    expect(await send("/api", { cf: { country: "ES" } })).toEqual([200, "GET / "]);
  });

  it("proxies an image", async () => {
    expect(await send("/covers/a.jpg")).toEqual([200, "jpeg"]);
    expect(outbound).toEqual(["GET https://images.example/covers/a.jpg router-test"]);
  });
});
