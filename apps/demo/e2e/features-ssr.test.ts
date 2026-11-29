import { ready } from "./ready.ts";
// The live examples on the server rendering pages: Server rendering, SvelteKit and Hydration
// (JND-82). Every page here is prerendered, so "the server" is the build.
import { expect, test } from "./servers.ts";

test.describe("Server rendering page", () => {
  test("each request has its own registry, and module state is shared", async ({
    page,
  }) => {
    await page.goto("/server-rendering");
    await ready(page);
    const first = page.getByTestId("request-1");
    const second = page.getByTestId("request-2");
    const added = page.getByLabel("Added in all requests");

    await first.getByRole("button", { name: "Add to cart" }).click();
    await first.getByRole("button", { name: "Add to cart" }).click();
    await expect(page.getByLabel("Request 1 cart")).toHaveText("2");
    await expect(page.getByLabel("Request 2 cart")).toHaveText("0");
    await expect(added).toHaveText("2");

    await second.getByRole("button", { name: "Add to cart" }).click();
    await expect(page.getByLabel("Request 2 cart")).toHaveText("1");
    await expect(added).toHaveText("3");

    // A new request starts empty; a moment later the oldest ends, which disposes of its registry.
    await page.getByRole("button", { name: "Send another request" }).click();
    await expect(page.getByLabel("Request 3 cart")).toHaveText("0");
    await expect(page.getByTestId("request-1-ended")).toBeVisible();
    await expect(first).toHaveCount(0);
    await expect(page.getByLabel("Request 2 cart")).toHaveText("1");
    await expect(added).toHaveText("3");
  });

  test("the HTML has what the render waited for, and the browser fills in the rest", async ({
    page,
  }) => {
    await page.goto("/server-rendering");
    for (const [id, html, now] of [
      ["waits-script", "Computed on the server", "Computed on the server"],
      ["waits-markup", "Computed on the server", "Computed on the server"],
      ["waits-later", "Pending snippet", "Computed in the browser"],
      ["waits-value", "Initial, waiting", "Computed in the browser"],
    ] as const) {
      await expect(page.getByTestId(`${id}-html`)).toHaveText(html);
      await expect(page.getByTestId(id)).toHaveText(now);
    }
  });

  test("server values: the server renders 1024 and Initial, the browser its own", async ({
    page,
  }) => {
    await page.goto("/server-rendering");
    await expect(page.getByTestId("width-html")).toHaveText("1024 px");
    await expect(page.getByTestId("quota-html")).toHaveText("Initial, waiting");
    const width = page.viewportSize()?.width ?? 0;
    await expect(page.getByTestId("width")).toHaveText(`${width} px`);
    await expect(page.getByTestId("quota")).toHaveText(/^\d+\.\d GB$/u);

    await page.setViewportSize({ height: 720, width: 1000 });
    await expect(page.getByTestId("width")).toHaveText("1000 px");
  });
});

test.describe("SvelteKit page", () => {
  test("the failed snippet tells typed errors apart by their tag", async ({
    page,
  }) => {
    await page.goto("/sveltekit");
    await ready(page);
    const todo = page.getByTestId("boundary-todo");
    const failed = page.getByTestId("boundary-failed");
    const body = page.getByTestId("error-body");
    await expect(todo).toHaveText("Write the docs");

    await page.getByRole("button", { name: "Todo 99, missing" }).click();
    await expect(failed).toHaveText("No such todo.");
    await expect(body).toContainText(
      '{ message: "There is no todo 99", tag: "TodoNotFound" }'
    );

    await page.getByRole("button", { name: "A slow todo" }).click();
    await expect(failed).toHaveText(
      "The server took too long. Try again later."
    );
    await expect(body).toContainText('tag: "Timeout"');

    // A defect has no tag, so only its message arrives.
    await page.getByRole("button", { name: "A broken response" }).click();
    await expect(failed).toHaveText("The response was not JSON");
    await expect(body).toContainText(
      '{ message: "The response was not JSON" }'
    );

    await page.getByRole("button", { name: "Todo 1" }).click();
    await expect(todo).toHaveText("Write the docs");
  });

  test("remoteQueryAtom: a command's update arrives without waiting, a refresh waits", async ({
    browserName,
    page,
  }) => {
    // The example keeps the list in a cookie, which SvelteKit marks Secure on a production build
    // served anywhere but localhost. WebKit on Linux drops a Secure cookie over plain http to
    // 127.0.0.1, where the e2e servers listen, so there the list is gone at the next request.
    const keepsCookie = browserName !== "webkit";
    const remote: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.includes("/_app/remote/")) {
        remote.push(`${request.method()} ${url.pathname.split("/").at(-1)}`);
      }
    });
    await page.goto("/sveltekit");
    const todos = page.getByTestId("remote-todos");
    const count = page.getByTestId("remote-todos-count");
    // The page is prerendered, so the example fetches the list once in the browser.
    await expect(todos.getByRole("listitem")).toHaveText([
      "Try remoteQueryAtom",
    ]);
    await expect(count).toHaveText("1 todo");
    expect(remote).toStrictEqual(["GET getTodos"]);

    await page.getByLabel("New todo").fill("Buy milk");
    await page.getByRole("button", { exact: true, name: "Add" }).click();
    await expect(todos.getByRole("listitem")).toHaveText([
      "Try remoteQueryAtom",
      "Buy milk",
    ]);
    await expect(count).toHaveText("2 todos");
    // The command's response carried the list: no second GET, and no waiting.
    expect(remote).toStrictEqual(["GET getTodos", "POST addTodo"]);
    const history = page.getByTestId("remote-todos-history");
    await expect(history).not.toContainText("waiting");

    await page.getByRole("button", { exact: true, name: "Refresh" }).click();
    await expect(history).toContainText("Success 2 todos, waiting");
    await expect(page.getByTestId("remote-todos-state")).toHaveText("Success");
    if (keepsCookie) {
      await expect(count).toHaveText("2 todos");
    }
    expect(remote).toStrictEqual([
      "GET getTodos",
      "POST addTodo",
      "GET getTodos",
    ]);

    if (!keepsCookie) {
      return;
    }
    // The list is in the visitor's cookie, so it is still there after a reload.
    await page.reload();
    await expect(todos.getByRole("listitem")).toHaveText([
      "Try remoteQueryAtom",
      "Buy milk",
    ]);
  });
});

test.describe("Hydration page", () => {
  test("only a serializable atom read by useAtomResult keeps the server's result", async ({
    page,
  }) => {
    await page.goto("/hydration");
    for (const [id, html, now] of [
      ["travel-keyed", "Computed on the server", "Computed on the server"],
      ["travel-plain", "Computed on the server", "Computed in the browser"],
      ["travel-value-only", "Initial, waiting", "Computed in the browser"],
    ] as const) {
      await expect(page.getByTestId(`${id}-html`)).toHaveText(html);
      await expect(page.getByTestId(id)).toHaveText(now);
    }
  });

  test("revalidateOnHydrate runs the atom again in the browser", async ({
    page,
  }) => {
    await page.goto("/hydration");
    await expect(page.getByTestId("revalidate-kept-html")).toHaveText(
      "Computed on the server"
    );
    await expect(page.getByTestId("revalidate-fresh-html")).toHaveText(
      "Computed on the server"
    );
    await expect(page.getByTestId("revalidate-fresh-where")).toHaveText(
      "Computed in the browser"
    );
    await expect(page.getByTestId("revalidate-kept-where")).toHaveText(
      "Computed on the server"
    );
    // It hydrated with the server's result, marked as waiting, before the browser's (JND-96).
    const fresh = page
      .getByTestId("revalidate-fresh-history")
      .getByRole("listitem");
    await expect(fresh.first()).toContainText("Success server, waiting");
    await expect(fresh.last()).toContainText("Success browser");
  });

  test("the browser's result in the revalidateOnHydrate example doesn't move the saved filter below it", async ({
    page,
  }) => {
    // Reads the saved filter's "done" button's place on the page at every frame, from when the
    // example above it shows what was in the HTML, until its history has the browser's result
    // (800 ms after the atom starts). A click aimed at the button just before that result
    // arrived landed beside it (#88).
    await page.addInitScript(() => {
      const places: { readonly rows: number; readonly top: number }[] = [];
      Object.assign(window, { savedFilterPlaces: places });
      const read = () => {
        const done = [
          ...document.querySelectorAll('[aria-label="Saved filter"] button'),
        ].find((button) => button.textContent?.trim() === "done");
        const html = document.querySelector(
          '[data-testid="revalidate-fresh-html"]'
        );
        const rows = document.querySelectorAll(
          '[data-testid="revalidate-fresh-history"] li'
        ).length;
        if (done && rows > 0 && html && html.textContent !== "…") {
          places.push({
            rows,
            top: done.getBoundingClientRect().top + window.scrollY,
          });
        }
        if (rows < 2) {
          requestAnimationFrame(read);
        }
      };
      requestAnimationFrame(read);
    });
    await page.goto("/hydration");
    await expect(
      page.getByTestId("revalidate-fresh-history").getByRole("listitem").last()
    ).toContainText("Success browser");
    const places = await page.evaluate(
      () =>
        (
          window as unknown as {
            savedFilterPlaces: {
              readonly rows: number;
              readonly top: number;
            }[];
          }
        ).savedFilterPlaces
    );
    // Read both before and after the browser's result.
    expect(new Set(places.map(({ rows }) => rows))).toEqual(new Set([1, 2]));
    expect(new Set(places.map(({ top }) => top)).size).toBe(1);
  });

  test("a saved filter applies after mounting, without a hydration warning", async ({
    page,
  }) => {
    const warnings: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "warning" || message.type() === "error") {
        warnings.push(message.text());
      }
    });
    await page.goto("/hydration");
    await ready(page);
    const list = page.getByTestId("filtered-todos").getByRole("listitem");
    await expect(list).toHaveCount(3);
    await expect(page.getByTestId("filtered-where")).toHaveText(
      "Computed on the server"
    );

    const example = page
      .locator("[data-example]")
      .filter({ has: page.getByRole("group", { name: "Saved filter" }) });
    const filter = (name: string) =>
      example
        .getByRole("group", { name: "Saved filter" })
        .getByRole("button", { exact: true, name });
    await filter("done").click();
    await expect(filter("done")).toHaveAttribute("aria-pressed", "true");
    await expect(list).toHaveText(["Write the docs"]);
    await expect(page.getByTestId("filtered-where")).toHaveText(
      "Computed in the browser"
    );

    // What the example's Reload the page button does.
    const reloaded = page.waitForEvent("load");
    await example.getByRole("button", { name: "Reload the page" }).click();
    await reloaded;
    await ready(page);
    await expect(filter("done")).toHaveAttribute("aria-pressed", "true");
    await expect(list).toHaveText(["Write the docs"]);
    await expect(page.getByTestId("filtered-where")).toHaveText(
      "Computed in the browser"
    );
    // The server has no saved filter, so its HTML lists every todo.
    await expect(
      example.getByText("Write the docs, Ship 0.1.0, Propose it upstream")
    ).toBeVisible();
    expect(warnings.filter((text) => text.includes("hydrat"))).toEqual([]);
  });

  test("HydrationBoundary hydrates a remote function's state", async ({
    page,
  }) => {
    const remote: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/_app/remote/")) {
        remote.push(request.url());
      }
    });
    await page.goto("/hydration");
    // Without skipInitialRun, so Effect's Hydration.hydrate runs it again.
    await expect(page.getByTestId("pricesRefreshedAtom-where")).toContainText(
      "Computed in the browser"
    );
    // Both started together, so a run of pricesAtom would land by now; wait a little longer
    // to be sure it didn't run.
    await page.waitForTimeout(500);
    await expect(page.getByTestId("pricesAtom-where")).toContainText(
      "Computed on the server"
    );
    // The prerendered result was in the page, so the browser didn't call the function.
    expect(remote).toEqual([]);
  });
});
