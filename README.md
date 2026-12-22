# @jfalava/router

A Cloudflare Worker that puts many Workers behind one hostname. You deploy it from npm as it is and give it a route table. It also keeps out the countries and crawlers you list in KV, answers scanners with a 418, and can proxy images from one outside host.

```sh
bun add @jfalava/router
```

## Deploy it

The package is the whole Worker, so a project has no router code of its own. With [Alchemy](https://alchemy.run):

```ts
import * as Cloudflare from "@alchemy.run/cloudflare";
import { defineRouter } from "@jfalava/router";
import { adopt } from "alchemy/AdoptPolicy";
import { retain } from "alchemy/RemovalPolicy";

const blocklist = yield* Cloudflare.KV.Namespace("RouterBlocklist", {
  title: "example-router-blocklist",
}).pipe(adopt(true), retain());

const services = { SITE: site, API: api };

yield* Cloudflare.Worker("Router", {
  name: "example-router",
  main: import.meta.resolve("@jfalava/router/worker"),
  compatibility: { date: "2026-11-10" },
  env: {
    ...services,
    ROUTER_BLOCKLIST: blocklist,
    ROUTER: defineRouter(services, {
      routes: [
        { path: "/", binding: "SITE" },
        { path: "/api", binding: "API", upstreamPath: "/" },
        { path: "/old", redirectTo: "/new" },
      ],
    }),
  },
});
```

`adopt` lets every stage share the one namespace, and `retain` keeps it, with the lists in it, when a stage is destroyed.

`defineRouter` checks the table while you deploy. A route that names a service you did not pass fails the typecheck and the deploy.

Another deploy tool works too if it can bundle `@jfalava/router/worker` and set these bindings:

| Binding                | Kind            | Holds                                                    |
| ---------------------- | --------------- | -------------------------------------------------------- |
| `ROUTER`               | JSON variable   | The route table. Cloudflare limits a variable to 5 KB.   |
| `ROUTER_BLOCKLIST`     | KV namespace    | Both blocklists. Not needed with `blocklist: false`.     |
| One name per `binding` | Service binding | The Worker that receives the requests for those routes.  |

## Routes

The route with the longest matching `path` wins, whatever the order of the table. A mount covers itself and everything beneath it: `/api` covers `/api/x` and not `/apiary`. A path no route accepts gets a 418, or a 404 with `unmatched: 404` beside `routes`.

Every route takes `exact: true`, which covers the mount alone, with or without a trailing slash.

### Forward to a Worker

| Option                | Does                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------- |
| `binding`             | Names the service binding that receives the request.                                         |
| `upstreamPath`        | Replaces the mount in the forwarded path. Without it, the path is forwarded unchanged.       |
| `allowedPathPrefixes` | Accepts only these paths and what is beneath them. `/` accepts the mount itself and no more. |
| `allowedPathPatterns` | Accepts only paths that match one of these regular expressions, written as strings.          |
| `optional`            | Answers 404 instead of 502 when the binding is absent, as in a stage that does not have it.  |
| `probeCheck`          | `false` turns the scanner check off for this route.                                          |

The allowed paths are relative to the mount, and a path needs to match only one entry of either list. A trailing slash is ignored when matching, even by a pattern that ends in `$`: `^/install\.sh$` also accepts `/install.sh/`, which is forwarded with its slash.

### Redirect

`{ path: "/old", redirectTo: "/new" }` answers 308 and keeps the rest of the path and the query: `/old/a?b=1` goes to `/new/a?b=1`.

### Proxy images

```ts
{
  path: "/covers",
  proxy: {
    origin: "https://uploads.mangadex.org",
    path: "/covers",
    allowedPathPatterns: [String.raw`^/[\w-]+/[\w.-]+\.jpg$`],
    userAgent: "example/1.0 (+https://example.com)",
    cacheSeconds: 604_800,
  },
}
```

A proxy route reads from that one host and only the paths you allow. It sends none of the visitor's headers, cookies or query, does not follow redirects, and returns nothing but images. SVG is refused, because an SVG can run scripts on your hostname.

## Blocklists

Both lists are JSON arrays in the `ROUTER_BLOCKLIST` namespace:

| Key                 | Example                 | Matches                                                                    |
| ------------------- | ----------------------- | -------------------------------------------------------------------------- |
| `blocked-countries` | `["IL", "T1"]`          | Cloudflare's country code for the visitor. `T1` is Tor.                    |
| `blocked-crawlers`  | `["GPTBot", "CCBot"]`   | A whole name in the `User-Agent`, in any letter case.                      |

A listed visitor gets a 403. A missing key is an empty list. **If the namespace is not bound, or a list is malformed, every visitor gets a 503**, because reading a typo as an empty list would let in everyone it should keep out. A change can take a minute to apply everywhere, since KV caches reads.

A listed crawler may still read `/robots.txt`. The crawler check believes the `User-Agent`, so it stops crawlers that say who they are. `Google-Extended` and `Applebot-Extended` never appear in a request, so they only work in `robots.txt`.

A Worker that is not behind a router can use the same lists:

```ts
import { checkVisitor } from "@jfalava/router";

const refusal = await checkVisitor(request, env.ROUTER_BLOCKLIST);
if (refusal) return refusal;
```

`checkVisitor` answers 503 when it is given no namespace, so do not call it in a stage that has none.

## Always on

- Paths a scanner asks for, such as `/.env`, `/.git/config`, `/wp-login.php` or `/%2Eenv`, get a 418. A route whose paths hold names people choose can turn this off with `probeCheck: false`.
- A path with doubled slashes gets a 308 to the same path with single ones.
- Paths are matched as they were sent, without decoding them: `/%61pi` does not match `/api`.

## Development

`bun run check` is the read-only gate and `bun run fix` rewrites files. `bun run test` builds the package first, because one suite runs the built Worker in workerd.

To release, set `version` in `package.json` and push the tag `v<version>`. The release workflow publishes it to npm.
