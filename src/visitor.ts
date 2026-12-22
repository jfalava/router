// oxlint-disable-next-line import/no-namespace -- Valibot is written as `v.*`, and bundlers still drop what is unused.
import * as v from "valibot";

/** The KV namespace that holds both blocklists. */
export type BlocklistBinding = {
  get(key: string, type: "text"): Promise<string | null>;
};

export const BLOCKED_COUNTRIES_KEY = "blocked-countries";
export const BLOCKED_CRAWLERS_KEY = "blocked-crawlers";

/** ISO 3166-1 alpha-2, or `T1`, which Cloudflare gives Tor. */
const countryCodeSchema = v.pipe(
  v.string(),
  v.trim(),
  v.toUpperCase(),
  v.regex(/^(?:[A-Z]{2}|T1)$/, "must be an ISO alpha-2 country code or T1"),
);

const crawlerNameSchema = v.pipe(
  v.string(),
  v.trim(),
  v.regex(/^\w(?:[\w .-]*\w)?$/, "must be a crawler's name, such as GPTBot"),
);

const requestCfSchema = v.object({ country: countryCodeSchema });

/**
 * Reads one list. A missing key is an empty list. A malformed one throws instead of reading as
 * empty, because a typo would otherwise let in everyone the list was meant to keep out.
 */
async function readList(
  blocklist: BlocklistBinding,
  key: string,
  entrySchema: typeof countryCodeSchema | typeof crawlerNameSchema,
): Promise<ReadonlyArray<string>> {
  const value = await blocklist.get(key, "text");
  if (value === null) {
    return [];
  }
  const result = v.safeParse(v.pipe(v.string(), v.parseJson(), v.array(entrySchema)), value);
  if (!result.success) {
    const problems = result.issues.map((issue) => issue.message).join("; ");
    throw new Error(`The ${key} KV value must be a JSON array of names: ${problems}`);
  }
  return result.output;
}

function countryOf(request: Request): string | undefined {
  const cf = v.safeParse(requestCfSchema, "cf" in request ? request.cf : undefined);
  return cf.success ? cf.output.country : undefined;
}

/** Whether the User-Agent holds the name as a whole word: `Applebot` is not in `Applebot-Extended`. */
const hasName = (userAgent: string, name: string): boolean =>
  new RegExp(String.raw`(?<![\w-])${RegExp.escape(name)}(?![\w-])`, "i").test(userAgent);

async function isBlocked(request: Request, blocklist: BlocklistBinding): Promise<boolean> {
  const [countries, crawlers] = await Promise.all([
    readList(blocklist, BLOCKED_COUNTRIES_KEY, countryCodeSchema),
    readList(blocklist, BLOCKED_CRAWLERS_KEY, crawlerNameSchema),
  ]);

  const country = countryOf(request);
  if (country !== undefined && countries.includes(country)) {
    return true;
  }
  // A crawler that honors robots.txt can only do so if it may read it.
  if (new URL(request.url).pathname === "/robots.txt") {
    return false;
  }
  const userAgent = request.headers.get("user-agent") ?? "";
  return crawlers.some((name) => hasName(userAgent, name));
}

/**
 * The answer to a visitor the blocklists keep out, or undefined for everyone else: 403 for a
 * listed country or crawler, 503 when the lists cannot be read in full or are not bound.
 */
export async function checkVisitor(
  request: Request,
  blocklist: BlocklistBinding | undefined,
): Promise<Response | undefined> {
  try {
    if (blocklist === undefined) {
      throw new Error("No blocklist KV namespace is bound");
    }
    return (await isBlocked(request, blocklist))
      ? new Response("Access denied", { status: 403 })
      : undefined;
  } catch (error) {
    // oxlint-disable-next-line no-console -- Workers Logs is where the reason for the 503 is meant to be seen.
    console.error("[router] Unable to read the blocklists", error);
    return new Response("Access policy unavailable", { status: 503 });
  }
}
