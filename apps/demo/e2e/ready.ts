import { expect } from "@playwright/test";
import type { Page, Request } from "@playwright/test";

interface Traffic {
  /** Requests sent and not yet finished or failed, each with the order it was sent in. */
  readonly open: Map<Request, number>;
  /** When a request last started or ended, in this process's clock. */
  last: number;
  /** How many requests have been sent. */
  sent: number;
  /** The order of the request for the page's current document. */
  document: number;
}

const traffic = new WeakMap<Page, Traffic>();

/**
 * Starts counting the page's requests, for `ready`. Call it before the page opens anything: the
 * e2e `page` fixture (servers.ts) does, and the hosted suite does in a `beforeEach`.
 */
export const watchNetwork = (page: Page) => {
  const state: Traffic = {
    document: 0,
    last: Date.now(),
    open: new Map(),
    sent: 0,
  };
  traffic.set(page, state);
  page.on("request", (request) => {
    state.sent += 1;
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      state.document = state.sent;
    }
    // Open for as long as the page wants them, as Playwright's own networkidle also treats them.
    if (["eventsource", "websocket"].includes(request.resourceType())) {
      return;
    }
    state.open.set(request, state.sent);
    state.last = Date.now();
  });
  // A new document (a reload, a goto) leaves its old one's requests behind, as Playwright's own
  // count does, rather than relying on every engine to report each one as failed.
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) {
      return;
    }
    for (const [request, order] of state.open) {
      if (order < state.document) {
        state.open.delete(request);
      }
    }
  });
  const end = (request: Request) => {
    if (state.open.delete(request)) {
      state.last = Date.now();
    }
  };
  page.on("requestfinished", end);
  page.on("requestfailed", end);
};

/** How long no request may be open before the page counts as settled, as for Playwright's networkidle. */
const quietMs = 500;

/**
 * Waits until the page is ready for input: it has hydrated, and no request has been open for
 * 500 ms. Before hydration, input is lost: the layout marks `<html data-hydrated>` once it mounts,
 * and before that a Ctrl+K opened nothing and a typed title came out twice. After it, examples
 * still load data and the page's HTML (`ServerHtml`), and the result moves what's below them under
 * a click: the debounced search's results push the rest of /cookbook down by 216 px.
 *
 * The quiet is counted here, from the page's request events, not with Playwright's `networkidle`
 * (#88). Once that has fired, Playwright withdraws it at the page's next lifecycle event (such as
 * `load`) if a request started since, and when that request had already finished, nothing fires it
 * again: on /forms in Firefox it never came, with the network quiet for 28 s. A page that holds a
 * request open never settles; remote-query.test.ts waits only for hydration for that reason.
 *
 * Treat this as a backstop, not as the wait a test relies on. A quiet network only stands in for
 * "what I'm about to use has stopped moving": it misses moves on timers (the /hydration history
 * that grew under the saved filter's click, #92). Playwright's maintainers call `networkidle`
 * discouraged and "a regret", and closed the report of its bug without a fix
 * (microsoft/playwright#42598). In a new test, before using an element, wait for the state the
 * test needs, with a web-first assertion: the example above it showing its final row, the result
 * it reads showing its value. When an existing test flakes, replace its reliance on this with such
 * a wait rather than tuning the quiet period.
 */
export const ready = async (page: Page) => {
  await expect(page.locator("html[data-hydrated]")).toBeAttached();
  const state = traffic.get(page);
  if (!state) {
    throw new Error("ready() counts requests: call watchNetwork(page) first");
  }
  await expect
    .poll(
      () => {
        if (state.open.size > 0) {
          return `open: ${[...state.open.keys()].map((request) => request.url()).join(", ")}`;
        }
        const quiet = Date.now() - state.last;
        return quiet >= quietMs ? "settled" : `quiet for ${quiet} ms`;
      },
      {
        intervals: [50],
        message: "no request open for 500 ms",
        timeout: 15_000,
      }
    )
    .toBe("settled");
};
