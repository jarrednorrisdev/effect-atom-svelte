// remoteQueryAtom on the server, against a stand-in for SvelteKit's server-side query: a promise
// with the state fields, which on the server never report a value.
import { error } from "@sveltejs/kit";
import { Cause, Effect, Exit } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { render } from "svelte/server";
import { describe, expect, onTestFinished, test, vi } from "vitest";

import { useAtomResult, useAtomValue } from "../src/index.ts";
import { assertSupportedKit } from "../src/internal/kitVersion.ts";
import { remoteQueryAtom } from "../src/SvelteKit.ts";
import SsrHarness from "./fixtures/ssr-harness.svelte";
import { sleep } from "./helpers.ts";

/** SvelteKit's server-side query: awaitable, and never ready while the render runs. */
const serverQuery = <A>(run: () => Promise<A>) => {
  let promise: Promise<A> | undefined;
  return {
    current: undefined,
    error: undefined,
    loading: true,
    ready: false as const,
    refresh: () => Promise.resolve(),
    // oxlint-disable-next-line unicorn/no-thenable -- SvelteKit's query is a thenable
    then: <B = A, C = never>(
      onFulfilled?: ((value: A) => B | PromiseLike<B>) | null,
      onRejected?: ((reason: unknown) => C | PromiseLike<C>) | null
    ) => {
      promise ??= run();
      // oxlint-disable-next-line github/no-then, promise/prefer-await-to-then, promise/prefer-catch -- implements then
      return promise.then(onFulfilled, onRejected);
    },
  };
};

const resultOf = <A>(query: () => ReturnType<typeof serverQuery<A>>) =>
  Effect.runPromiseExit(
    AtomRegistry.getResult(AtomRegistry.make(), remoteQueryAtom(query))
  );

const warned = () => {
  const warn = vi.spyOn(console, "warn").mockReturnValue(undefined);
  onTestFinished(() => {
    warn.mockRestore();
  });
  return warn;
};

describe("remoteQueryAtom on the server", () => {
  test("calls the query when read and succeeds with its value", async () => {
    let calls = 0;
    const atom = remoteQueryAtom(() => {
      calls += 1;
      return serverQuery(() => Promise.resolve(["first"]));
    });
    const registry = AtomRegistry.make();
    expect(calls).toBe(0);
    expect(AsyncResult.isInitial(registry.get(atom))).toBe(true);
    expect(calls).toBe(1);
    const exit = await Effect.runPromiseExit(
      AtomRegistry.getResult(registry, atom)
    );
    expect(exit).toStrictEqual(Exit.succeed(["first"]));
  });

  test("an error(...) fails with its body, as SvelteKit sends it", async () => {
    const exit = await resultOf(() =>
      serverQuery(async () => {
        await sleep("1 millis");
        error(404, "No such todo");
      })
    );
    expect(exit).toStrictEqual(
      Exit.fail({ message: "No such todo", status: 404 })
    );
  });

  test("any other error fails with SvelteKit's default body", async () => {
    const exit = await resultOf(() =>
      serverQuery(() => Promise.reject(new Error("database down")))
    );
    expect(exit).toStrictEqual(
      Exit.fail({ message: "Internal Error", status: 500 })
    );
  });

  test("a function that returns no query is a defect, not the query's failure", async () => {
    const exit = await resultOf(() => Promise.resolve(1) as never);
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    expect(String(Exit.isFailure(exit) && Cause.squash(exit.cause))).toMatch(
      /remoteQueryAtom's function must return a remote query/u
    );
  });

  test("useAtomValue warns in development that the server renders Initial", async () => {
    const warn = warned();
    const atom = remoteQueryAtom(() =>
      serverQuery(async () => {
        await sleep("20 millis");
        return "value";
      })
    );
    const { body } = await render(SsrHarness, {
      props: {
        setup: () => {
          const result = useAtomValue(atom);
          return () => result.current._tag;
        },
      },
    });
    expect(body).toContain("Initial");
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(
        "useAtomValue read a remoteQueryAtom on the server before its query returned"
      )
    );
  });

  test("await useAtomResult renders the value and doesn't warn", async () => {
    const warn = warned();
    const atom = remoteQueryAtom(() =>
      serverQuery(() => Promise.resolve("value"))
    );
    const { body } = await render(SsrHarness, {
      props: {
        setup: async () => {
          const result = await useAtomResult(atom);
          return () =>
            result.current._tag === "Success" ? result.current.value : "";
        },
      },
    });
    expect(body).toContain("value");
    expect(warn).not.toHaveBeenCalled();
  });
});

describe(assertSupportedKit, () => {
  test("accepts SvelteKit 3, and refuses 2 and 4 with a message saying so", () => {
    expect(() => {
      assertSupportedKit("3.0.0");
    }).not.toThrow();
    expect(() => {
      assertSupportedKit("3.4.1");
    }).not.toThrow();
    for (const version of ["2.69.0", "4.0.0"]) {
      expect(() => {
        assertSupportedKit(version);
      }).toThrow(
        `remoteQueryAtom needs SvelteKit 3, with experimental.remoteFunctions turned on, and this app has SvelteKit ${version}.`
      );
    }
  });
});
