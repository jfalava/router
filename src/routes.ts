import type { Route } from "./config.ts";

type AllowedPaths = {
  readonly allowedPathPrefixes?: ReadonlyArray<string>;
  readonly allowedPathPatterns?: ReadonlyArray<string>;
};

const isUnder = (pathname: string, mount: string): boolean =>
  mount === "/" || pathname === mount || pathname.startsWith(`${mount}/`);

const isAt = (pathname: string, mount: string): boolean =>
  pathname === mount || pathname === `${mount}/`;

/** Longer mounts first; an exact route beats another at the same mount. */
const rank = (route: Route): number => route.path.length * 2 + (route.exact === true ? 1 : 0);

/**
 * The route with the longest mount that contains the path; `/` contains every path. An exact
 * route beats another with the same mount, since it covers only that one path.
 */
export function findRoute(pathname: string, routes: ReadonlyArray<Route>): Route | undefined {
  let found: Route | undefined;
  for (const route of routes) {
    const contains = route.exact === true ? isAt : isUnder;
    if (contains(pathname, route.path) && (!found || rank(route) > rank(found))) {
      found = route;
    }
  }
  return found;
}

/** What follows the mount: empty for the mount itself, otherwise a path starting with `/`. */
export function pathAfterMount(pathname: string, route: Route): string {
  if (route.exact === true) {
    return "";
  }
  return route.path === "/" ? pathname : pathname.slice(route.path.length);
}

/** Puts what follows the mount under another path, and never starts the result with `//`. */
export function remount(target: string, afterMount: string): string {
  return target === "/" ? afterMount || "/" : `${target}${afterMount}`;
}

/** Whether the lists accept this path, given as `pathAfterMount` returns it. No list accepts all. */
export function isAllowed(allowed: AllowedPaths, afterMount: string): boolean {
  const { allowedPathPrefixes: prefixes, allowedPathPatterns: patterns } = allowed;
  if (!prefixes && !patterns) {
    return true;
  }

  const path = afterMount.replace(/\/$/, "") || "/";
  return (
    prefixes?.some((prefix) => path === prefix || (prefix !== "/" && isUnder(path, prefix))) ===
      true || patterns?.some((pattern) => new RegExp(pattern).test(path)) === true
  );
}
