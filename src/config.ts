// oxlint-disable-next-line import/no-namespace -- Valibot is written as `v.*`, and bundlers still drop what is unused.
import * as v from "valibot";

/** `/`, or one or more segments with no trailing or doubled slash. */
const pathSchema = v.pipe(
  v.string(),
  v.regex(/^(?:\/|(?:\/[^/]+)+)$/, "must be / or a path without a trailing slash"),
);

const isPattern = (source: string): boolean => {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
};

/**
 * The paths a route accepts, relative to its mount. `/` is the mount itself and nothing else;
 * any other prefix also covers the paths beneath it. Patterns are regular expressions, kept as
 * text because the table travels to the Worker as JSON.
 */
const allowedPaths = {
  allowedPathPrefixes: v.exactOptional(v.pipe(v.array(pathSchema), v.readonly())),
  allowedPathPatterns: v.exactOptional(
    v.pipe(
      v.array(v.pipe(v.string(), v.check(isPattern, "must be a regular expression"))),
      v.readonly(),
    ),
  ),
};

const mount = {
  path: pathSchema,
  /** Covers the mount itself, with or without a trailing slash, and nothing beneath it. */
  exact: v.exactOptional(v.boolean()),
};

/** Answers 308 with the mount replaced by `redirectTo`, keeping the rest and the query. */
const redirectRouteSchema = v.strictObject({ ...mount, redirectTo: pathSchema });

const forwardRouteSchema = v.strictObject({
  ...mount,
  ...allowedPaths,
  /** The service binding that receives the request. */
  binding: v.pipe(v.string(), v.nonEmpty()),
  /** Replaces the mount in the forwarded path, for a Worker that is not mounted there. */
  upstreamPath: v.exactOptional(pathSchema),
  /** Answers 404 instead of 502 when the binding is absent. */
  optional: v.exactOptional(v.boolean()),
  /** `false` lets paths that look like a scanner's through, for paths that hold user-chosen names. */
  probeCheck: v.exactOptional(v.boolean()),
});

const isHttpsOrigin = (value: string): boolean =>
  URL.canParse(value) && value.startsWith("https://") && new URL(value).origin === value;

const proxySchema = v.pipe(
  v.strictObject({
    ...allowedPaths,
    /** The one host this route reads from, such as `https://uploads.mangadex.org`. */
    origin: v.pipe(v.string(), v.check(isHttpsOrigin, "must be an https origin without a path")),
    /** Replaces the mount in the requested path. */
    path: pathSchema,
    /** Names the site to the host, which may block a request that does not. */
    userAgent: v.pipe(v.string(), v.nonEmpty()),
    /** How long a browser may keep an image. Errors are never kept. */
    cacheSeconds: v.pipe(v.number(), v.integer(), v.minValue(0)),
  }),
  v.check(
    (proxy) => proxy.allowedPathPrefixes !== undefined || proxy.allowedPathPatterns !== undefined,
    "must list the paths it allows",
  ),
);

/** Serves images from one outside host. */
const proxyRouteSchema = v.strictObject({ ...mount, proxy: proxySchema });

export type RedirectRoute = v.InferOutput<typeof redirectRouteSchema>;
export type ForwardRoute = v.InferOutput<typeof forwardRouteSchema>;
export type ProxyRoute = v.InferOutput<typeof proxyRouteSchema>;
export type Route = RedirectRoute | ForwardRoute | ProxyRoute;

/** Picks the schema by the key only that kind has, so an error names the field that is wrong. */
const routeSchema = v.lazy((input) => {
  if (typeof input === "object" && input !== null) {
    if ("redirectTo" in input) {
      return redirectRouteSchema;
    }
    if ("proxy" in input) {
      return proxyRouteSchema;
    }
  }
  return forwardRouteSchema;
});

const hasUniqueMounts = (routes: ReadonlyArray<Route>): boolean =>
  new Set(routes.map((route) => `${route.exact === true} ${route.path}`)).size === routes.length;

const routerConfigSchema = v.strictObject({
  /** `false` turns the country and crawler blocklists off. */
  blocklist: v.exactOptional(v.literal(false)),
  /** The status for a path no route accepts: 418 unless set. */
  unmatched: v.exactOptional(v.picklist([404, 418])),
  routes: v.pipe(
    v.array(routeSchema),
    v.nonEmpty(),
    v.readonly(),
    v.check(hasUniqueMounts, "must not mount two routes at the same path"),
  ),
});

export type RouterConfig = v.InferOutput<typeof routerConfigSchema>;

/** Throws an error that names each wrong field. */
export function parseRouterConfig(value: unknown): RouterConfig {
  const result = v.safeParse(routerConfigSchema, value);
  if (result.success) {
    return result.output;
  }
  const problems = result.issues.map(
    (issue) => `${v.getDotPath(issue) ?? "config"}: ${issue.message}`,
  );
  throw new Error(`Invalid router config: ${problems.join("; ")}`, { cause: result.issues });
}

/** Every key of a union, so services that only some deployments have can still be named. */
type NamesOf<Services> = Services extends unknown ? Extract<keyof Services, string> : never;

type RouteTo<Binding extends string> =
  | RedirectRoute
  | ProxyRoute
  | (Omit<ForwardRoute, "binding"> & { readonly binding: Binding });

export type RouterConfigFor<Services extends object> = Omit<RouterConfig, "routes"> & {
  readonly routes: ReadonlyArray<RouteTo<NamesOf<Services>>>;
};

/**
 * Checks a route table where it is deployed, and returns it as the plain JSON the Worker reads
 * from its `ROUTER` variable. `services` are the bindings deployed beside it: a route may only
 * name one of them, unless it is `optional`.
 */
export function defineRouter<Services extends object>(
  services: Services,
  config: NoInfer<RouterConfigFor<Services>>,
): RouterConfig {
  const parsed = parseRouterConfig(config);
  const missing = parsed.routes.flatMap((route) =>
    "binding" in route && route.optional !== true && !(route.binding in services)
      ? [`${route.path} needs ${route.binding}`]
      : [],
  );
  if (missing.length > 0) {
    throw new Error(`Invalid router config: no such service: ${missing.join("; ")}`);
  }
  return parsed;
}
