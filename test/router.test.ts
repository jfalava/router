import { describe, expect, it } from "vitest";

import { defineRouter } from "../src/index.ts";
import type { RouterConfig, RouterConfigFor, RouterEnv, Upstream } from "../src/index.ts";
import worker from "../src/worker.ts";

/** Answers with the request it received, so a test can see exactly what was forwarded. */
const echo = (name: string) => ({
  fetch: async (request: Request) => {
    const url = new URL(request.url);
    return Response.json({
      name,
      path: `${url.pathname}${url.search}`,
      method: request.method,
      body: await request.text(),
    });
  },
});

const services = { SITE: echo("SITE"), API: echo("API") };
type Services = typeof services & { DOCS?: (typeof services)["SITE"] };

const lists = (values: Record<string, string> = {}) => ({
  get: async (key: string) => values[key] ?? null,
});

/** One of each kind of route, and mounts that overlap. */
const config: RouterConfigFor<Services> = {
  routes: [
    {
      path: "/",
      binding: "SITE",
      allowedPathPrefixes: ["/", "/about"],
      allowedPathPatterns: [String.raw`^/\d{4}$`],
    },
    { path: "/app", binding: "SITE" },
    { path: "/api", binding: "API", upstreamPath: "/" },
    { path: "/api/lockfiles", binding: "API", upstreamPath: "/lockfiles", probeCheck: false },
    { path: "/device", binding: "API", exact: true, upstreamPath: "/v1/device" },
    { path: "/docs", binding: "DOCS", optional: true },
    { path: "/old", redirectTo: "/app" },
    { path: "/booru", redirectTo: "/", exact: true },
    { path: "/booru/posts", redirectTo: "/posts" },
    { path: "/home", redirectTo: "/" },
    // Listed after the route it shares a mount with, which it beats all the same.
    { path: "/app", redirectTo: "/about", exact: true },
  ],
};

const env = (overrides: Partial<RouterEnv> = {}): RouterEnv => ({
  ...services,
  ROUTER: defineRouter<Services>(services, config),
  ROUTER_BLOCKLIST: lists(),
  ...overrides,
});

/** A config as the Worker reads it, after a deployment has sent it as JSON; nothing checks its type. */
const asDeployed = (value: object): RouterConfig => {
  const json = JSON.stringify(value);
  // oxlint-disable-next-line typescript/no-unsafe-return -- These tests hand the Worker configs that break the type.
  return JSON.parse(json);
};

const define = (route: object) => () =>
  defineRouter<Record<string, Upstream>>(services, asDeployed({ routes: [route] }));

const send = (path: string, init?: RequestInit, bindings = env()) =>
  worker.fetch(new Request(`https://router.example${path}`, init), bindings);

const statusAndText = async (response: Response) => [response.status, await response.text()];
const TEAPOT = [418, "I'm a teapot"];

describe("forwarding", () => {
  it.each([
    ["/", "SITE", "/"],
    ["/about/team?tab=1", "SITE", "/about/team?tab=1"],
    ["/2024", "SITE", "/2024"],
    ["/app/anything/at/all", "SITE", "/app/anything/at/all"],
    ["/api", "API", "/"],
    ["/api/", "API", "/"],
    ["/api/x?q=1", "API", "/x?q=1"],
    ["/api/lockfiles/mac/nix", "API", "/lockfiles/mac/nix"],
    ["/device?code=A", "API", "/v1/device?code=A"],
    ["/device/", "API", "/v1/device"],
    // A pattern sees the path without its trailing slash; the upstream still gets it.
    ["/2024/", "SITE", "/2024/"],
    // What follows the mount is forwarded as it was sent, encoding included.
    ["/api/a%2Fb%20c", "API", "/a%2Fb%20c"],
  ])("sends %s to %s as %s", async (path, name, forwarded) => {
    expect(await (await send(path)).json()).toMatchObject({ name, path: forwarded });
  });

  it("keeps the method and body when it replaces the mount", async () => {
    const response = await send("/api/posts?limit=6", { method: "POST", body: '{"title":"new"}' });
    expect(await response.json()).toEqual({
      name: "API",
      path: "/posts?limit=6",
      method: "POST",
      body: '{"title":"new"}',
    });
  });

  it("returns the answer as it came", async () => {
    const SITE = {
      fetch: async () =>
        new Response("<nav>", {
          status: 404,
          headers: { etag: '"abc"', location: "/elsewhere", "set-cookie": "session=1; Path=/" },
        }),
    };
    const response = await send("/about", {}, env({ SITE }));
    expect(await statusAndText(response)).toEqual([404, "<nav>"]);
    expect(response.headers.get("etag")).toBe('"abc"');
    expect(response.headers.get("location")).toBe("/elsewhere");
    expect(response.headers.get("set-cookie")).toBe("session=1; Path=/");
  });

  it("answers 502 for a missing binding, and 404 when the route is optional", async () => {
    expect((await send("/api", {}, env({ API: undefined }))).status).toBe(502);
    expect((await send("/docs/cli")).status).toBe(404);
  });

  it("answers 500 when the Worker behind it throws", async () => {
    const SITE = {
      fetch: async () => {
        throw new Error("down");
      },
    };
    expect((await send("/about", {}, env({ SITE }))).status).toBe(500);
  });
});

describe("paths no route accepts", () => {
  it.each([
    "/unknown",
    // A prefix covers what is beneath it, not what merely starts with the same letters.
    "/aboutus",
    "/apix",
    "/device/x",
    "/booru/tags",
    // Matched as sent: an encoded letter does not reach the mount it decodes to.
    "/%61pi/x",
    "/%64evice",
  ])("answers %s with the teapot", async (path) => {
    expect(await statusAndText(await send(path))).toEqual(TEAPOT);
  });

  it("answers 404 instead where the project asks for it", async () => {
    const ROUTER = defineRouter<Services>(services, { ...config, unmatched: 404 });
    expect((await send("/unknown", {}, env({ ROUTER }))).status).toBe(404);
    expect((await send("/wp-login.php", {}, env({ ROUTER }))).status).toBe(418);
  });
});

describe("redirects", () => {
  it.each([
    ["/old", "/app"],
    ["/old/posts/1?page=2", "/app/posts/1?page=2"],
    ["/booru/?tab=1", "/?tab=1"],
    ["/booru/posts/7", "/posts/7"],
    ["/app?tab=1", "/about?tab=1"],
    // Never `//`, which a browser reads as another host.
    ["/home/evil.example", "/evil.example"],
    ["//evil.example/about", "/evil.example/about"],
    ["/api//x?q=1", "/api/x?q=1"],
  ])("sends %s to %s", async (from, to) => {
    const response = await send(from, { method: "POST" });
    expect([response.status, response.headers.get("location")]).toEqual([308, to]);
  });
});

describe("scanner paths", () => {
  it.each(["/.env", "/app/.env.local", "/app/%2Eenv", "/api/wp-login.php", "//.git/config"])(
    "answers %s with the teapot",
    async (path) => {
      expect(await statusAndText(await send(path))).toEqual(TEAPOT);
    },
  );

  it("lets one through on a route whose paths hold names people choose", async () => {
    expect((await send("/api/lockfiles/wp-laptop/nix")).status).toBe(200);
    expect((await send("/api/wp-laptop")).status).toBe(418);
  });
});

describe("the ROUTER variable", () => {
  it("answers 500 when it is not a route table", async () => {
    const broken = env({ ROUTER: asDeployed({ routes: "none" }) });
    expect((await send("/", {}, broken)).status).toBe(500);
  });

  it("still works after the JSON round trip of a deployment", async () => {
    const ROUTER = asDeployed(env().ROUTER);
    expect((await send("/2024", {}, env({ ROUTER }))).status).toBe(200);
  });
});

describe("defineRouter", () => {
  it.each([
    ["a mount with a trailing slash", { path: "/api/", binding: "API" }],
    ["a misspelled option", { path: "/api", binding: "API", upstreampath: "/" }],
    ["a service that is not deployed", { path: "/docs", binding: "DOCS" }],
    ["a broken pattern", { path: "/", binding: "SITE", allowedPathPatterns: ["("] }],
    ["a redirect to another host", { path: "/x", redirectTo: "//evil.example" }],
    ["a proxy without allowed paths", { path: "/x", proxy: { ...proxy("https://a.example") } }],
    ["a proxy over http", { path: "/x", proxy: { ...proxy("http://a.example"), ...anyPath } }],
    [
      "a proxy origin with a path",
      { path: "/x", proxy: { ...proxy("https://a.example/b"), ...anyPath } },
    ],
  ])("refuses %s", (_name, route) => {
    expect(define(route)).toThrow("Invalid router config");
  });

  it("takes a table typed apart from its services", () => {
    // What a deploy tool passes is a description of a Worker, without a `fetch`.
    const table: RouterConfigFor<Record<"API", Upstream>> = {
      routes: [{ path: "/api", binding: "API" }],
    };
    expect(defineRouter({ API: { name: "api" } }, table)).toEqual(table);
  });

  it("refuses two routes at one mount, and names the field that is wrong", () => {
    const twice = { path: "/a", binding: "API" } as const;
    expect(() => defineRouter(services, { routes: [twice, twice] })).toThrow("same path");
    expect(define({ path: "/api/", binding: "API" })).toThrow("routes.0.path");
  });
});

const anyPath = { allowedPathPatterns: ["."] };

function proxy(origin: string) {
  return { origin, path: "/covers", userAgent: "test/1.0", cacheSeconds: 60 };
}
