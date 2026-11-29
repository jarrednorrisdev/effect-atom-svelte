// remoteQueryAtom against SvelteKit's real remote functions, on the fixture routes under
// /e2e/remote-query (src/routes/e2e/remote-query). Each test starts from fresh server state.
import type { Page, Request } from "@playwright/test";

import { expect, test } from "./servers.ts";

const base = "/e2e/remote-query";

interface Stats {
  readonly liveOpen: number;
  readonly liveOpened: number;
  readonly runs: Record<string, number>;
}

const stats = async (page: Page): Promise<Stats> => {
  const response = await page.request.get(`${base}/stats`);
  // SAFETY: /e2e/remote-query/stats answers with the fixtures' state, which has these fields.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see SAFETY above
  return (await response.json()) as Stats;
};

/** The HTML the server renders for a fixture page. */
const serverHtml = async (page: Page, path: string): Promise<string> => {
  const response = await page.request.get(`${base}${path}`);
  return await response.text();
};

/** One of the fixtures' counters. */
const stat = async (page: Page, name: "liveOpen" | "liveOpened") => {
  const now = await stats(page);
  return now[name];
};

/** The remote function calls the browser makes, as `GET getTodos` or `POST addTodo`. */
const remoteCalls = (page: Page) => {
  const calls: string[] = [];
  page.on("request", (request: Request) => {
    const url = new URL(request.url());
    if (url.pathname.includes("/_app/remote/")) {
      calls.push(`${request.method()} ${url.pathname.split("/").at(-1)}`);
    }
  });
  return calls;
};

/** Every state todosAtom took in the browser, from todo-list.svelte. */
const history = (page: Page) =>
  page.evaluate(
    () => (globalThis as { todosHistory?: string[] }).todosHistory ?? []
  );

/**
 * Waits for the layout's hydration mark. Not ready.ts's `ready`, which also waits until no request
 * has been open for 500 ms: a page with a live query keeps its stream open, so that never comes.
 */
const hydrated = (page: Page) =>
  expect(page.locator("html[data-hydrated]")).toBeAttached();

/** Resets the fixtures' server state. SvelteKit refuses a DELETE from another origin, so it is sent with this one. */
const reset = async (page: Page, origin: string) => {
  const response = await page.request.delete(`${base}/stats`, {
    headers: { origin },
  });
  expect(response.status()).toBe(204);
};

test.beforeEach(async ({ baseURL, page }) => {
  await reset(page, baseURL ?? "");
});

test.describe("remoteQueryAtom: loading and navigation", () => {
  test("a full load hydrates from the server's result, with no fetch and no Initial", async ({
    page,
  }) => {
    const calls = remoteCalls(page);
    await page.goto(base);
    await hydrated(page);
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second"
    );
    const [first] = await history(page);
    expect(first).toBe("Success: first, second");
    expect(await history(page)).not.toContainEqual(
      expect.stringContaining("Initial")
    );
    expect(calls).toStrictEqual([]);
    const { runs } = await stats(page);
    expect(runs).toStrictEqual({ "getTodos:render": 1 });
  });

  test("client navigation into the page renders it (the spike's first version deadlocked here)", async ({
    page,
  }) => {
    const calls = remoteCalls(page);
    await page.goto(`${base}/start`);
    await hydrated(page);
    await page.getByRole("link", { exact: true, name: "todos" }).click();
    await expect(page).toHaveURL(base);
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second"
    );
    expect(calls).toStrictEqual(["GET getTodos"]);
    // The atom follows the query after the navigation too.
    await page.getByRole("button", { exact: true, name: "addTodo" }).click();
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second, single-flight 1"
    );
  });

  test("away and back, and between two pages reading the same query", async ({
    page,
  }) => {
    await page.goto(base);
    await hydrated(page);
    await page.getByRole("link", { exact: true, name: "other" }).click();
    await expect(page.getByRole("heading", { name: "other" })).toBeVisible();
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second"
    );
    await page.getByRole("button", { exact: true, name: "addTodo" }).click();
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second, single-flight 1"
    );
    await page.getByRole("link", { exact: true, name: "start" }).click();
    await expect(page.getByRole("heading", { name: "start" })).toBeVisible();
    await page.getByRole("link", { exact: true, name: "todos" }).click();
    await expect(
      page.getByRole("heading", { name: "remoteQueryAtom" })
    ).toBeVisible();
    await expect(page.getByTestId("todos")).toHaveText(
      /^Success: first, second, single-flight 1$/u
    );
    await page.getByRole("button", { exact: true, name: "addTodo" }).click();
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second, single-flight 1, single-flight 2"
    );
    await page.goBack();
    await expect(page.getByRole("heading", { name: "start" })).toBeVisible();
    await page.goForward();
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second, single-flight 1, single-flight 2"
    );
  });

  test("useAtomSuspense under a boundary without pending: the server waits, the browser doesn't fetch", async ({
    page,
  }) => {
    const html = await serverHtml(page, "/boundary");
    expect(html).toContain('data-testid="suspense">first, second<');
    const calls = remoteCalls(page);
    await page.goto(`${base}/boundary`);
    await hydrated(page);
    await expect(page.getByTestId("suspense")).toHaveText("first, second");
    expect(calls).toStrictEqual([]);
    await page.getByRole("link", { name: "start" }).click();
    await page.getByRole("link", { exact: true, name: "boundary" }).click();
    await expect(page.getByTestId("suspense")).toHaveText("first, second");
  });

  test("under a boundary with pending: the server renders pending, the browser fetches once", async ({
    page,
  }) => {
    const html = await serverHtml(page, "/boundary-pending");
    expect(html).toContain('data-testid="pending">pending<');
    const calls = remoteCalls(page);
    await page.goto(`${base}/boundary-pending`);
    await expect(page.getByTestId("suspense")).toHaveText("first, second");
    expect(calls).toStrictEqual(["GET getTodos"]);
    await page.getByRole("link", { name: "start" }).click();
    await page
      .getByRole("link", { exact: true, name: "boundary-pending" })
      .click();
    await expect(page.getByTestId("suspense")).toHaveText("first, second");
  });

  test("a navigation abandoned while the query loads leaves a kept atom that still follows it", async ({
    page,
  }) => {
    await page.goto(`${base}/start`);
    await hydrated(page);
    // getSlow takes 1.2 s; the second click abandons the first navigation.
    await page.getByRole("link", { exact: true, name: "slow" }).click();
    await page.getByRole("link", { exact: true, name: "todos" }).click();
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second"
    );
    await page.getByRole("link", { exact: true, name: "start" }).click();
    await page.getByRole("link", { exact: true, name: "slow" }).click();
    await expect(page.getByTestId("slow")).toHaveText(/^Success: slow \d$/u);
    const before = (await page.getByTestId("slow").textContent()) ?? "";
    await page.getByRole("button", { name: "refresh" }).click();
    await expect(page.getByTestId("slow")).toHaveText(
      before.replace("Success:", "Success (waiting):")
    );
    await expect(page.getByTestId("slow")).toHaveText(/^Success: slow \d$/u);
    await expect(page.getByTestId("slow")).not.toHaveText(before);
  });
});

test.describe("remoteQueryAtom: updates", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(base);
    await hydrated(page);
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second"
    );
  });

  for (const button of [
    "useAtomRefresh",
    "getTodos().refresh()",
    "refreshAll",
  ]) {
    test(`${button} fetches again, and the atom waits meanwhile`, async ({
      page,
    }) => {
      const calls = remoteCalls(page);
      await page.getByRole("button", { exact: true, name: button }).click();
      // The wait lasts the query's 150 ms, shorter than Playwright's polling: read the history.
      await expect
        .poll(() => history(page))
        .toStrictEqual([
          "Success: first, second",
          "Success (waiting): first, second",
          "Success: first, second",
        ]);
      await expect(page.getByTestId("todos")).toHaveText(
        "Success: first, second"
      );
      expect(calls).toStrictEqual(["GET getTodos"]);
    });
  }

  test(".set() changes the value with no fetch", async ({ page }) => {
    const calls = remoteCalls(page);
    await page.getByRole("button", { name: "getTodos().set()" }).click();
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: set by the page"
    );
    expect(calls).toStrictEqual([]);
    expect(await history(page)).toStrictEqual([
      "Success: first, second",
      "Success: set by the page",
    ]);
  });

  test("a command's single-flight update arrives with the command, with no second fetch", async ({
    page,
  }) => {
    const calls = remoteCalls(page);
    await page.getByRole("button", { exact: true, name: "addTodo" }).click();
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second, single-flight 1"
    );
    expect(calls).toStrictEqual(["POST addTodo"]);
    expect(await history(page)).toStrictEqual([
      "Success: first, second",
      "Success: first, second, single-flight 1",
    ]);
  });

  test("a command with .updates(getTodos()) and requested(...).refreshAll() on the server", async ({
    page,
  }) => {
    const calls = remoteCalls(page);
    await page.getByRole("button", { name: "addTodoRequested" }).click();
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second, requested 1"
    );
    expect(calls).toStrictEqual(["POST addTodoRequested"]);
  });

  test("an optimistic withOverride shows at once, then the server's value", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "optimistic add" }).click();
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second, optimistic 1"
    );
    const seen = await history(page);
    expect(seen[1]).toBe("Success: first, second, optimistic 1 (pending)");
    expect(seen.at(-1)).toBe("Success: first, second, optimistic 1");
    // Between the two, SvelteKit applies the server's list before it drops the override, and its
    // own reader of the query shows that too: the atom follows it, it doesn't add a state.
    const kit = await page.evaluate(
      () => (globalThis as { kitTodosHistory?: string[] }).kitTodosHistory ?? []
    );
    expect(
      seen.slice(1).map((entry) => entry.replace("Success: ", ""))
    ).toStrictEqual(kit.slice(1));
  });

  test("a failed refresh keeps the last value as the previous success, and a refresh recovers", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "fail the next refresh" }).click();
    await expect(page.getByTestId("todos")).toHaveText(
      "Failure: 500 Internal Error (was: first, second)"
    );
    await page
      .getByRole("button", { exact: true, name: "useAtomRefresh" })
      .click();
    await expect(page.getByTestId("todos")).toHaveText(
      "Success: first, second"
    );
    expect(await history(page)).toContainEqual(
      "Failure (waiting): 500 Internal Error (was: first, second)"
    );
  });
});

test.describe("remoteQueryAtom: query.live", () => {
  test("hydrates from the server's first value, follows pushes, and reconnects", async ({
    page,
  }) => {
    const html = await serverHtml(page, "/live");
    expect(html).toContain('data-testid="clock">Success: 1<');
    await page.goto(`${base}/live`);
    await hydrated(page);
    const clock = page.getByTestId("clock");
    await expect(clock).toHaveText(/^Success: [3-9]\d*$/u);
    const opened = await stat(page, "liveOpened");
    await page.getByRole("button", { name: "reconnect" }).click();
    await expect
      .poll(async () => await stat(page, "liveOpened"))
      .toBe(opened + 1);
    await expect(clock).toHaveText(/^Success: [3-9]\d*$/u);
  });
});

test.describe("remoteQueryAtom: arguments", () => {
  test("Atom.family: two ids on one page, switching id, and a set reaching both readers", async ({
    page,
  }) => {
    const calls = remoteCalls(page);
    await page.goto(`${base}/family`);
    await hydrated(page);
    await expect(page.getByTestId("a")).toHaveText("Success: Todo a");
    await expect(page.getByTestId("b")).toHaveText("Success: Todo b");
    await expect(page.getByTestId("picked")).toHaveText("Success: Todo a");
    expect(calls).toStrictEqual([]);
    // b is on the page already, so switching to it needs no fetch.
    await page.getByRole("button", { name: "pick b" }).click();
    await expect(page.getByTestId("picked")).toHaveText("Success: Todo b");
    expect(calls).toStrictEqual([]);
    await page.getByRole("button", { name: "pick c" }).click();
    await expect(page.getByTestId("picked")).toHaveText("Success: Todo c");
    expect(calls).toStrictEqual(["GET getTodo"]);
    await page.getByRole("button", { name: "pick b" }).click();
    await page.getByRole("button", { name: "set b" }).click();
    await expect(page.getByTestId("b")).toHaveText("Success: Todo b, set");
    await expect(page.getByTestId("picked")).toHaveText("Success: Todo b, set");
    await expect(page.getByTestId("a")).toHaveText("Success: Todo a");
  });
});

test.describe("remoteQueryAtom: lifetimes", () => {
  interface Counts {
    readonly added: number;
    readonly built: number;
    readonly finalized: number;
    readonly removed: number;
  }
  const counts = (page: Page) =>
    page.evaluate(
      () => (globalThis as { remoteQueryCounts?: Counts }).remoteQueryCounts
    );

  test("each unmount disposes of the atom, over many mounts, and a kept atom stays and follows", async ({
    page,
  }) => {
    await page.goto(`${base}/lifetimes`);
    await hydrated(page);
    const toggle = page.getByRole("button", { name: "toggle todos" });
    for (let round = 0; round < 15; round += 1) {
      await toggle.click();
      await expect(page.getByTestId("todos")).toHaveText(/^Success/u);
      await toggle.click();
      await expect(page.getByTestId("todos")).toHaveCount(0);
    }
    // Every node built was finalized and removed once nothing read it.
    await expect
      .poll(
        async () => {
          const now = await counts(page);
          return (
            now &&
            now.built > 0 &&
            now.built === now.finalized &&
            now.added === now.removed
          );
        },
        { timeout: 10_000 }
      )
      .toBe(true);

    const kept = page.getByRole("button", { name: "toggle kept" });
    await kept.click();
    await expect(page.getByTestId("kept")).toHaveText(/^Success/u);
    await kept.click();
    const before = await counts(page);
    await page.getByRole("button", { name: "set todos" }).click();
    await kept.click();
    await expect(page.getByTestId("kept")).toHaveText(
      "Success: set while kept"
    );
    const after = await counts(page);
    expect(after?.removed).toBe(before?.removed);
  });

  for (const [name, path, testId] of [
    ["the atom", "live", "clock"],
    ["SvelteKit alone (the baseline)", "live-kit", "kit-clock"],
  ] as const) {
    test(`a live stream read by ${name} closes once its reader is gone and garbage collected`, async ({
      browserName,
      page,
    }) => {
      // Only Chromium lets a test force garbage collection.
      test.skip(browserName !== "chromium", "needs CDP's collectGarbage");
      await page.goto(`${base}/${path}`);
      await hydrated(page);
      await expect(page.getByTestId(testId)).toHaveText(/[3-9]/u);
      await expect.poll(async () => await stat(page, "liveOpen")).toBe(1);
      await page.getByRole("button", { name: "unmount" }).click();
      await expect(page.getByTestId(testId)).toHaveCount(0);
      // Without a collection, the stream stays open: measured here, not asserted.
      const started = Date.now();
      await page.waitForTimeout(3000);
      const openWithoutGc = await stat(page, "liveOpen");
      test.info().annotations.push({
        description: `${openWithoutGc} stream(s) open ${Date.now() - started} ms after unmounting, before any forced collection`,
        type: "measurement",
      });
      const session = await page.context().newCDPSession(page);
      await expect
        .poll(
          async () => {
            await session.send("HeapProfiler.collectGarbage");
            return await stat(page, "liveOpen");
          },
          { timeout: 10_000 }
        )
        .toBe(0);
    });
  }
});

test.describe("remoteQueryAtom: on the server", () => {
  test("concurrent renders each get their own request's results", async ({
    page,
  }) => {
    const probes = Array.from({ length: 20 }, (_, index) => `probe-${index}`);
    const pages = await Promise.all(
      probes.map(async (probe) => {
        const response = await page.request.get(`${base}/whoami`, {
          headers: { "x-probe": probe },
        });
        return await response.text();
      })
    );
    for (const [index, html] of pages.entries()) {
      const probe = probes[index];
      expect(html).toContain(`data-testid="one">one:${probe}:${probe}<`);
      expect(html).toContain(`data-testid="two">two:${probe}:${probe}<`);
      const others = probes.filter((other) => other !== probe);
      for (const other of others) {
        expect(html).not.toContain(`"${other}"`);
      }
    }
  });

  test("a failure renders SvelteKit's default body on the server, and the hook's in the browser", async ({
    page,
  }) => {
    const html = await serverHtml(page, "/errors");
    expect(html).toContain('data-testid="plain">Failure: 500 Internal Error<');
    expect(html).toContain(
      'data-testid="not-found">Failure: 404 No such todo<'
    );
    expect(html).toContain('data-testid="tagged">Failure: 500 Internal Error<');
    expect(html).toContain('data-testid="not-locked"');
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${base}/errors`);
    await hydrated(page);
    // An error the demo's handleError adds nothing to is the same in both.
    await expect(page.getByTestId("plain")).toHaveText(
      "Failure: 500 Internal Error"
    );
    await expect(page.getByTestId("not-found")).toHaveText(
      "Failure: 404 No such todo"
    );
    // One whose tag it keeps differs: the server can't run the hook for the atom.
    await expect(page.getByTestId("tagged")).toHaveText(
      "Failure: 500 Internal Error [TodoLocked]"
    );
    // Markup that branches on the tag switches branch as the page hydrates.
    await expect(page.getByTestId("locked")).toBeVisible();
    await expect(page.getByTestId("not-locked")).toHaveCount(0);
    expect(errors).toStrictEqual([]);
  });
});
