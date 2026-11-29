import { fixturesOnly } from "./guard.server.ts";

// Rendered per request: the fixtures read request headers and server state.
export const prerender = false;

export const load = () => {
  fixturesOnly();
};
