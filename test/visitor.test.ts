import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { checkVisitor } from "../src/index.ts";

type Visit = { path?: string; country?: string; userAgent?: string };

/** The status a visitor gets with these lists in KV, or undefined when they may pass. */
const visit = async (lists: Record<string, string>, { path = "/", country, userAgent }: Visit) => {
  const request = new Request(`https://router.example${path}`, {
    headers: userAgent === undefined ? {} : { "user-agent": userAgent },
  });
  Object.defineProperty(request, "cf", { value: { country } });
  return (await checkVisitor(request, { get: async (key) => lists[key] ?? null }))?.status;
};

// Every 503 logs its reason.
beforeEach(() => {
  vi.spyOn(console, "error").mockReturnValue();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("blocked countries", () => {
  it("keeps a listed country out, whatever the letter case or spacing", async () => {
    const lists = { "blocked-countries": '["IL", " cn ", "T1"]' };
    expect(await visit(lists, { country: "IL" })).toBe(403);
    expect(await visit(lists, { country: "CN" })).toBe(403);
    expect(await visit(lists, { country: "T1", path: "/robots.txt" })).toBe(403);
  });

  it("lets everyone else in", async () => {
    const lists = { "blocked-countries": '["IL"]' };
    expect(await visit(lists, { country: "ES" })).toBeUndefined();
    expect(await visit(lists, {})).toBeUndefined();
    expect(await visit({ "blocked-countries": "[]" }, { country: "IL" })).toBeUndefined();
    expect(await visit({}, { country: "IL" })).toBeUndefined();
  });
});

describe("blocked crawlers", () => {
  const lists = { "blocked-crawlers": '["GPTBot", " Applebot ", "meta-externalagent"]' };

  it.each([
    "GPTBot",
    "Mozilla/5.0 (compatible; gptbot/1.2; +https://openai.com/gptbot)",
    "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
  ])("keeps %s out", async (userAgent) => {
    expect(await visit(lists, { userAgent })).toBe(403);
  });

  it.each([
    "Mozilla/5.0 Chrome/140.0",
    "MyGPTBot/1.0",
    "Applebot-Extended/1.0",
    "OAI-SearchBot/1.0",
  ])("lets %s in", async (userAgent) => {
    expect(await visit(lists, { userAgent })).toBeUndefined();
  });

  it("lets a listed crawler read robots.txt, and nothing that looks like it", async () => {
    const userAgent = "GPTBot/1.2";
    expect(await visit(lists, { userAgent, path: "/robots.txt" })).toBeUndefined();
    expect(await visit(lists, { userAgent, path: "/robots.txt/x" })).toBe(403);
  });

  it("reads a name as text, not as a pattern", async () => {
    const dotted = { "blocked-crawlers": '["Bot.v2"]' };
    expect(await visit(dotted, { userAgent: "Botxv2" })).toBeUndefined();
    expect(await visit(dotted, { userAgent: "Bot.v2/1" })).toBe(403);
  });
});

describe("lists that cannot be read", () => {
  it.each([
    ["blocked-countries", '{"IL":true}'],
    ["blocked-countries", "IL"],
    ["blocked-countries", ""],
    ["blocked-countries", '["Israel"]'],
    ["blocked-countries", '["IL", 1]'],
    ["blocked-crawlers", '"GPTBot"'],
    ["blocked-crawlers", '[""]'],
  ])("lets no one in when %s is %s", async (key, value) => {
    expect(await visit({ [key]: value }, { country: "ES", userAgent: "Chrome" })).toBe(503);
  });

  it("lets no one in when KV fails or is not bound", async () => {
    const request = new Request("https://router.example/");
    const failing = {
      get: async () => {
        throw new Error("KV is down");
      },
    };
    expect((await checkVisitor(request, failing))?.status).toBe(503);
    expect((await checkVisitor(request, undefined))?.status).toBe(503);
  });
});
