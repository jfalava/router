import { handleRequest } from "./router.ts";

// The Worker a project deploys. workerd takes every named export of this module for a handler
// and refuses to start on one that is not, so it exports the default and nothing else.
export default { fetch: handleRequest };
