// The e2e fixtures answer only when the e2e servers set E2E_FIXTURES=1 (e2e/servers.ts). The site
// deploys them too, where they 404, remote functions included. Read from process.env rather than
// SvelteKit's env modules, so the site needs no env.ts for a test switch.
import { error } from "@sveltejs/kit";

export const fixturesOnly = (): void => {
  // oxlint-disable-next-line effecttsgo/process-env -- a switch for the test servers, read where Effect isn't running
  if (globalThis.process?.env.E2E_FIXTURES !== "1") {
    error(404, "Not Found");
  }
};
