export { defineRouter } from "./config.ts";
export type {
  ForwardRoute,
  ProxyRoute,
  RedirectRoute,
  Route,
  RouterConfig,
  RouterConfigFor,
} from "./config.ts";
export type { RouterEnv, Upstream } from "./router.ts";
export { checkVisitor } from "./visitor.ts";
export type { BlocklistBinding } from "./visitor.ts";
