// remoteQueryAtom in the browser, against a stand-in for SvelteKit's query (fake-remote-query). The
// demo's e2e suite runs it against SvelteKit itself (apps/demo/e2e/remote-query.test.ts).
import { Cause } from "effect";
import type { AsyncResult } from "effect/reactivity";
import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, test } from "vitest";
import { render } from "vitest-browser-svelte";

import { useAtomRefresh, useAtomValue } from "../src/index.ts";
import { remoteQueryAtom } from "../src/SvelteKit.ts";
import { fakeQuery } from "./fixtures/fake-remote-query.svelte.ts";
import Harness from "./fixtures/harness.svelte";
import Toggle from "./fixtures/toggle.svelte";
import { repeat, sleep, text } from "./helpers.ts";

/** A result as text: its tag, whether it is waiting, and its value or error message. */
const show = (result: AsyncResult.AsyncResult<string, App.Error>): string => {
  const waiting = result.waiting ? " waiting" : "";
  switch (result._tag) {
    case "Initial": {
      return `Initial${waiting}`;
    }
    case "Success": {
      return `Success${waiting} ${result.value}`;
    }
    case "Failure": {
      const error = Cause.squash(result.cause) as App.Error;
      const previous =
        result.previousSuccess._tag === "Some"
          ? ` (was ${result.previousSuccess.value.value})`
          : "";
      return `Failure${waiting} ${error.message}${previous}`;
    }
  }
};

const reading =
  (atom: Atom.Atom<AsyncResult.AsyncResult<string, App.Error>>) => () => {
    const result = useAtomValue(atom);
    return () => show(result.current);
  };

describe("remoteQueryAtom in the browser", () => {
  test("starts from a hydrated query's value, with no Initial", async () => {
    const query = fakeQuery({ initial: "first" });
    const atom = remoteQueryAtom(() => query);
    const registry = AtomRegistry.make();
    expect(show(registry.get(atom))).toBe("Success first");
    const screen = await render(Harness, { registry, setup: reading(atom) });
    await expect.poll(text(screen)).toBe("Success first");
  });

  test("settles a fetch through the query's promise, then follows refresh, set and failure", async () => {
    const query = fakeQuery<string>();
    const atom = remoteQueryAtom(() => query);
    const registry = AtomRegistry.make();
    const screen = await render(Harness, { registry, setup: reading(atom) });
    await expect.poll(text(screen)).toBe("Initial waiting");

    query.resolve("first");
    await expect.poll(text(screen)).toBe("Success first");

    void query.refresh();
    await expect.poll(text(screen)).toBe("Success waiting first");
    query.resolve("second");
    await expect.poll(text(screen)).toBe("Success second");

    query.set("set");
    await expect.poll(text(screen)).toBe("Success set");

    void query.refresh();
    query.reject({ message: "boom", status: 500 });
    await expect.poll(text(screen)).toBe("Failure boom (was set)");

    void query.refresh();
    await expect.poll(text(screen)).toBe("Failure waiting boom (was set)");
    query.resolve("recovered");
    await expect.poll(text(screen)).toBe("Success recovered");
  });

  test("a query that fails before its first value has no previous success", async () => {
    const query = fakeQuery<string>();
    const atom = remoteQueryAtom(() => query);
    const screen = await render(Harness, {
      registry: AtomRegistry.make(),
      setup: reading(atom),
    });
    query.reject({ message: "Not Found", status: 404 });
    await expect.poll(text(screen)).toBe("Failure Not Found");
  });

  test("useAtomRefresh asks the query to fetch again, or a live query to reconnect", async () => {
    const query = fakeQuery({ initial: "first" });
    const live = fakeQuery({ initial: "tick", live: true });
    const atom = remoteQueryAtom(() => query);
    const liveAtom = remoteQueryAtom(() => live);
    let refresh: () => void = () => {};
    let reconnect: () => void = () => {};
    const screen = await render(Harness, {
      registry: AtomRegistry.make(),
      setup: () => {
        const result = useAtomValue(atom);
        refresh = useAtomRefresh(atom);
        reconnect = useAtomRefresh(liveAtom);
        return () => show(result.current);
      },
    });
    refresh();
    expect(query.refreshes).toBe(1);
    await expect.poll(text(screen)).toBe("Success waiting first");
    reconnect();
    expect(live.refreshes).toBe(1);
  });

  test("stops following the query once nothing reads the atom, over many mounts", async () => {
    const query = fakeQuery({ initial: "0" });
    const atom = remoteQueryAtom(() => query);
    const registry = AtomRegistry.make();
    const baseline = registry.getNodes().size;
    const screen = await render(Toggle, {
      registry,
      setup: reading(atom),
      show: false,
    });
    let round = 0;
    await repeat(20, async () => {
      round += 1;
      query.set(String(round));
      await screen.rerender({ show: true });
      await expect.poll(text(screen)).toBe(`Success ${round}`);
      await screen.rerender({ show: false });
      await expect.poll(() => registry.getNodes().size).toBe(baseline);
    });
    // Nothing follows the query any more: a change reaches no effect, so nothing reads it.
    const { reads } = query;
    query.set("after");
    await sleep("50 millis");
    expect(query.reads).toBe(reads);
  });

  test("with Atom.family, each argument has its own query", async () => {
    const a = fakeQuery({ initial: "todo a" });
    const b = fakeQuery({ initial: "todo b" });
    const todoAtom = Atom.family((id: string) =>
      remoteQueryAtom(() => (id === "a" ? a : b))
    );
    const screen = await render(Harness, {
      registry: AtomRegistry.make(),
      setup: () => {
        const first = useAtomValue(todoAtom("a"));
        const second = useAtomValue(todoAtom("b"));
        return () => `${show(first.current)} | ${show(second.current)}`;
      },
    });
    await expect.poll(text(screen)).toBe("Success todo a | Success todo b");
    b.set("changed b");
    await expect.poll(text(screen)).toBe("Success todo a | Success changed b");
  });

  test("fails clearly when the function returns something other than a query", () => {
    const registry = AtomRegistry.make();
    const promise = remoteQueryAtom(() => Promise.resolve("x") as never);
    expect(() => registry.get(promise)).toThrow(
      /remoteQueryAtom's function must return a remote query/u
    );
    // A prerender function's result is a thenable with no refresh.
    const prerendered = remoteQueryAtom(
      () =>
        ({
          current: "x",
          error: undefined,
          loading: false,
          ready: true,
          // oxlint-disable-next-line unicorn/no-thenable -- stands in for that thenable
          then: () => {},
        }) as never
    );
    expect(() => registry.get(prerendered)).toThrow(
      /a resource without refresh or reconnect, as from a prerender function/u
    );
  });
});
