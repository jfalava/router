import { parseRouterConfig } from "./config.ts";
import type { ForwardRoute, Route, RouterConfig } from "./config.ts";
import { isProbePath } from "./probes.ts";
import { proxyImage } from "./proxy.ts";
import { findRoute, isAllowed, pathAfterMount, remount } from "./routes.ts";
import { checkVisitor } from "./visitor.ts";
import type { BlocklistBinding } from "./visitor.ts";

/** A Worker the router forwards to: a service binding deployed, or a stand-in locally. */
export type Upstream = {
  fetch(request: Request): Promise<Response>;
};

/** The route table, the blocklists, and one service binding per name the table uses. */
export type RouterEnv = {
  readonly ROUTER: RouterConfig;
  readonly ROUTER_BLOCKLIST?: BlocklistBinding;
  readonly [service: string]: Upstream | BlocklistBinding | RouterConfig | undefined;
};

const text = (body: string, status: number): Response => new Response(body, { status });

const teapot = (): Response => text("I'm a teapot", 418);

const unmatched = (config: RouterConfig): Response =>
  config.unmatched === 404 ? text("Not Found", 404) : teapot();

const redirect = (location: string): Response =>
  new Response(null, { status: 308, headers: { location } });

async function forward(
  request: Request,
  env: RouterEnv,
  route: ForwardRoute,
  afterMount: string,
): Promise<Response> {
  const upstream = env[route.binding];
  if (upstream === undefined || !("fetch" in upstream)) {
    return route.optional === true
      ? text("Not Found", 404)
      : text(`Service binding "${route.binding}" not found`, 502);
  }
  if (route.upstreamPath === undefined) {
    return upstream.fetch(request);
  }
  const url = new URL(request.url);
  url.pathname = remount(route.upstreamPath, afterMount);
  return upstream.fetch(new Request(url.href, request));
}

async function follow(
  request: Request,
  env: RouterEnv,
  config: RouterConfig,
  route: Route,
): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const afterMount = pathAfterMount(pathname, route);
  if ("redirectTo" in route) {
    return redirect(`${remount(route.redirectTo, afterMount)}${search}`);
  }
  if (!isAllowed("proxy" in route ? route.proxy : route, afterMount)) {
    return unmatched(config);
  }
  return "proxy" in route
    ? proxyImage(request, route, afterMount)
    : forward(request, env, route, afterMount);
}

async function answer(request: Request, env: RouterEnv): Promise<Response> {
  let config: RouterConfig;
  try {
    config = parseRouterConfig(env.ROUTER);
  } catch (error) {
    // oxlint-disable-next-line no-console -- Workers Logs is where a broken ROUTER variable is meant to be seen.
    console.error("[router] Invalid ROUTER variable", error);
    return text("Router configuration error", 500);
  }

  if (config.blocklist !== false) {
    const refusal = await checkVisitor(request, env.ROUTER_BLOCKLIST);
    if (refusal) {
      return refusal;
    }
  }

  const { pathname, search } = new URL(request.url);
  // Always starts with a single slash, so a redirect to it cannot be read as another host.
  const clean = pathname.replaceAll(/\/{2,}/g, "/");
  const route = findRoute(clean, config.routes);
  const probesPass = route !== undefined && "binding" in route && route.probeCheck === false;
  if (!probesPass && isProbePath(clean)) {
    return teapot();
  }
  if (clean !== pathname) {
    return redirect(`${clean}${search}`);
  }
  return route ? follow(request, env, config, route) : unmatched(config);
}

/** Answers one request. Paths are matched as they were sent, without decoding them. */
export async function handleRequest(request: Request, env: RouterEnv): Promise<Response> {
  try {
    return await answer(request, env);
  } catch (error) {
    // oxlint-disable-next-line no-console -- Workers Logs is where a failed upstream is meant to be seen.
    console.error("[router] Request failed", error);
    return text("Internal Server Error", 500);
  }
}
