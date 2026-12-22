import type { ProxyRoute } from "./config.ts";
import { remount } from "./routes.ts";

const STALE_SECONDS = 86_400;

/** An SVG can hold scripts, so one opened on this hostname would run as part of the site. */
const isImage = (contentType: string): boolean =>
  /^image\//i.test(contentType) && !/^image\/svg/i.test(contentType);

const failed = (status: number): Response =>
  new Response("Image unavailable", { status, headers: { "cache-control": "no-store" } });

/**
 * Fetches an image from the route's host. Nothing the visitor sent goes along: not the query,
 * the cookies or any other header. Only an image comes back, never the host's own error page.
 */
export async function proxyImage(
  request: Request,
  { proxy }: ProxyRoute,
  afterMount: string,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  const url = new URL(proxy.origin);
  url.pathname = remount(proxy.path, afterMount);
  const upstream = await fetch(url, {
    method: request.method,
    headers: { accept: "image/*", "user-agent": proxy.userAgent },
    // Following a redirect would let the host send this Worker anywhere.
    redirect: "manual",
  });

  const contentType = upstream.headers.get("content-type") ?? "";
  if (!upstream.ok || !isImage(contentType)) {
    await upstream.body?.cancel();
    return failed(upstream.status >= 400 ? upstream.status : 502);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "cache-control": `public, max-age=${proxy.cacheSeconds}, stale-while-revalidate=${STALE_SECONDS}`,
      "content-type": contentType,
      "x-content-type-options": "nosniff",
    },
  });
}
