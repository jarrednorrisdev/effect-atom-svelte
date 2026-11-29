import { Cause, Deferred, Effect, Schema, Stream } from "effect";
import {
  AsyncResult,
  Atom,
  AtomRef,
  AtomRegistry,
  Hydration,
} from "effect/reactivity";
import { render } from "svelte/server";
import { describe, expect, onTestFinished, test, vi } from "vitest";

import {
  useAtom,
  useAtomInitialValues,
  useAtomRef,
  useAtomResult,
  useAtomSet,
  useAtomSubscribe,
  useAtomSuspense,
  useAtomValue,
} from "../src/index.ts";
import { makeClients } from "./clients.ts";
import BoundaryFailHooks from "./fixtures/boundary-fail-hooks.svelte";
import BoundaryInitial from "./fixtures/boundary-initial.svelte";
import BoundaryLateInitial from "./fixtures/boundary-late-initial.svelte";
import BoundaryProvider from "./fixtures/boundary-provider.svelte";
import HydrateAbove from "./fixtures/hydrate-above.svelte";
import Hydrate from "./fixtures/hydrate.svelte";
import { pendingBoundaryComputed } from "./fixtures/pending-boundary.ts";
import Run from "./fixtures/run.svelte";
import ServerValueBoundary from "./fixtures/server-value-boundary.svelte";
import { serverValueComputed } from "./fixtures/server-value.ts";
import SsrChangingSeed from "./fixtures/ssr-changing-seed.svelte";
import SsrHarness from "./fixtures/ssr-harness.svelte";
import SsrHydrateAsync from "./fixtures/ssr-hydrate-async.svelte";
import SsrPendingBoundaryChild from "./fixtures/ssr-pending-boundary-child.svelte";
import SsrPendingBoundary from "./fixtures/ssr-pending-boundary.svelte";
import SsrSequential from "./fixtures/ssr-sequential.svelte";
import SsrTwoAsyncReaders from "./fixtures/ssr-two-async-readers.svelte";
import {
  defectAtom,
  serverSecret,
  streamAtom,
  unencodableAtom,
} from "./fixtures/unsent-seed.ts";
import { repeat, sleep, tracked as trackedAtom } from "./helpers.ts";

const renderSetup = (
  setup: () => unknown,
  registry?: AtomRegistry.AtomRegistry,
  markup = false
) =>
  render(SsrHarness, {
    props: registry ? { markup, registry, setup } : { markup, setup },
  });

/** A result as text: its value, or its tag when it has none. */
const show = (result: AsyncResult.AsyncResult<string>) =>
  result._tag === "Success" ? result.value : result._tag;

/**
 * Renders a RegistryProvider inside a boundary that fails when `fail` is set, and counts how often
 * a keepAlive atom read under the provider is finalized.
 */
const renderBoundaryProvider = async (fail: boolean) => {
  let finalized = 0;
  const atom = Atom.make((get) => {
    get.addFinalizer(() => {
      finalized += 1;
    });
    return "kept";
  }).pipe(Atom.keepAlive);
  const page = await render(BoundaryProvider, {
    props: {
      fail,
      setup: () => {
        const read = useAtomValue(atom);
        return () => read.current;
      },
    },
    transformError: (error: unknown) => ({ message: String(error) }),
  });
  expect(page.body).toContain(fail ? "failed" : "<output>kept</output>");
  await sleep(20);
  return { fail, finalized };
};

/** A serializable async atom that fails the test if anything computes it. */
const failsIfComputed = (key: string) =>
  Atom.make(
    Effect.sync((): string => {
      throw new Error("computed on the server");
    })
  ).pipe(
    Atom.serializable({
      key,
      schema: AsyncResult.Schema({ success: Schema.String }),
    })
  );

/** A serializable async atom whose value is its key. */
const keyAtom = (key: string) =>
  Atom.make(Effect.succeed(key)).pipe(
    Atom.serializable({
      key,
      schema: AsyncResult.Schema({ success: Schema.String }),
    })
  );

/** Collects Svelte's unresolved_hydratable warnings for the rest of the test, silencing them. */
const unresolvedWarnings = () => {
  const warn = vi.spyOn(console, "warn").mockReturnValue(undefined);
  onTestFinished(() => {
    warn.mockRestore();
  });
  return () =>
    warn.mock.calls.filter((call) =>
      String(call[0]).includes("unresolved_hydratable")
    );
};

/** Reads an async atom with useAtomResult, rendering its tag. */
const readTag =
  (atom: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>) => () => {
    const result = useAtomResult(atom);
    return (async () => {
      const live = await result;
      return () => live.current._tag;
    })();
  };

/** Collects every warning for the rest of the test, silencing them. */
const allWarnings = () => {
  const warn = vi.spyOn(console, "warn").mockReturnValue(undefined);
  onTestFinished(() => {
    warn.mockRestore();
  });
  return () => warn.mock.calls.map((call) => String(call[0]));
};

/** A serializable stream atom that emits 1, 2 and 3, one every 5ms. */
const slowStreamAtom = (key: string) =>
  (
    Atom.make(
      Stream.make(1, 2, 3).pipe(Stream.tap(() => Effect.sleep("5 millis")))
    ) as Atom.Atom<AsyncResult.AsyncResult<number>>
  ).pipe(
    Atom.serializable({
      key,
      schema: AsyncResult.Schema({ success: Schema.Finite }),
    })
  );

/** Reads a number atom with useAtomResult, rendering its value and whether it is waiting. */
const readValue =
  (
    atom: Atom.Atom<AsyncResult.AsyncResult<number>>,
    suspendOnWaiting: boolean
  ) =>
  () => {
    const result = useAtomResult(atom, { suspendOnWaiting });
    return (async () => {
      const live = await result;
      return () =>
        live.current._tag === "Success"
          ? `value ${live.current.value} waiting ${live.current.waiting}`
          : live.current._tag;
    })();
  };

/** A serializable number atom for HydrationBoundary to hydrate. */
const numberAtom = (key: string) =>
  Atom.make(0).pipe(
    Atom.keepAlive,
    Atom.serializable({ key, schema: Schema.Finite })
  );

/** The state Hydration.dehydrate gives for a registry where the atom is `value`. */
const stateWith = (atom: Atom.Atom<number>, value: number) => {
  const registry = AtomRegistry.make();
  registry.set(atom as Atom.Writable<number>, value);
  const state = Hydration.dehydrate(registry);
  registry.dispose();
  return state;
};

/**
 * A serializable effect atom that counts its runs, and the state `Hydration.dehydrate` gives once a
 * `load` registry has computed it, to "from load". From then on the effect gives "from the render",
 * so a server render that runs it again shows that, and `fetches.runs` counts the run.
 */
const loaded = (
  key: string,
  options: { readonly fails?: boolean; readonly skipInitialRun?: boolean } = {}
) => {
  const fetches = { answer: "from load", runs: 0 };
  const atom = Atom.make(
    Effect.suspend(() => {
      fetches.runs += 1;
      return options.fails === true
        ? Effect.fail(fetches.answer)
        : Effect.succeed(fetches.answer);
    })
  ).pipe(
    Atom.serializable({
      key,
      schema: AsyncResult.Schema({
        error: Schema.String,
        success: Schema.String,
      }),
      skipInitialRun: options.skipInitialRun ?? false,
    })
  );
  const load = AtomRegistry.make();
  load.mount(atom);
  const state = Hydration.dehydrate(load);
  load.dispose();
  fetches.answer = "from the render";
  fetches.runs = 0;
  return { atom, fetches, state };
};

/**
 * As `loaded`, for a stream atom: `load` awaits its first item, "from load", while the stream goes
 * on, so the state holds a Success that is still waiting, as a stream's result is. From then on the
 * stream gives "from the render" and ends.
 */
const streamLoaded = async (key: string) => {
  const fetches = { runs: 0 };
  let answer = "from load";
  // As slowStreamAtom: a stream atom's error type also takes in NoSuchElementError.
  const atom = (
    Atom.make(
      Stream.suspend((): Stream.Stream<string, string> => {
        fetches.runs += 1;
        return answer === "from load"
          ? Stream.concat(Stream.make(answer), Stream.never)
          : Stream.make(answer);
      })
    ) as Atom.Atom<AsyncResult.AsyncResult<string, string>>
  ).pipe(
    Atom.serializable({
      key,
      schema: AsyncResult.Schema({
        error: Schema.String,
        success: Schema.String,
      }),
    })
  );
  const load = AtomRegistry.make();
  load.mount(atom);
  await Effect.runPromise(AtomRegistry.getResult(load, atom));
  const state = Hydration.dehydrate(load);
  load.dispose();
  answer = "from the render";
  fetches.runs = 0;
  return { atom, fetches, state };
};

/** A result with a string error as text: its value, its error, or its tag. */
const showFailing = (result: AsyncResult.AsyncResult<string, string>) => {
  if (result._tag === "Success") {
    return result.value;
  }
  return result._tag === "Failure"
    ? `Failure ${String(Cause.squash(result.cause))}`
    : result._tag;
};

type BoundaryReader = "useAtomValue" | "useAtomResult" | "useAtomSuspense";

/** A setup that reads the atom with the hook, for a child of a HydrationBoundary. */
const readInBoundary =
  (
    hook: BoundaryReader,
    atom: Atom.Atom<AsyncResult.AsyncResult<string, string>>
  ) =>
  () => {
    if (hook === "useAtomValue") {
      const value = useAtomValue(atom);
      return () => showFailing(value.current);
    }
    if (hook === "useAtomResult") {
      const result = useAtomResult(atom);
      return (async () => {
        const live = await result;
        return () => showFailing(live.current);
      })();
    }
    const value = useAtomSuspense(atom);
    return () => value.current;
  };

// Still running when read, as the unsent-result warning only fires for a result that is waiting.
const stillRunning = (value: string) =>
  Effect.succeed(value).pipe(Effect.delay("10 millis"));

describe("server rendering", () => {
  test("awaits an RPC query and embeds its encoded result for hydration", async () => {
    const { Rpc } = makeClients();
    const todos = Rpc.query("listTodos", undefined, {
      serializationKey: "all",
    });
    const output = await renderSetup(() => {
      const result = useAtomResult(todos);
      return (async () => {
        const live = await result;
        return () =>
          live.current._tag === "Success"
            ? live.current.value.map((todo) => todo.title).join(", ")
            : "";
      })();
    });
    expect(output.body).toContain(
      "Read the Effect Atom source, Write a Svelte adapter"
    );
    expect(output.head + output.body).toContain("AtomRpc:listTodos:all");
  });

  test("embeds the result of an RPC query with a staleTime, which Atom.swr wraps", async () => {
    const { Rpc } = makeClients();
    const todos = Rpc.query("listTodos", undefined, {
      serializationKey: "fresh",
      staleTime: "1 minute",
    });
    const output = await renderSetup(() => {
      const result = useAtomResult(todos);
      return (async () => {
        const live = await result;
        return () => (live.current._tag === "Success" ? "listed" : "");
      })();
    });
    expect(output.body).toContain("listed");
    expect(output.head + output.body).toContain("AtomRpc:listTodos:fresh");
  });

  test("awaits useAtomSuspense in markup over HTTP", async () => {
    const { Http } = makeClients();
    const done = Http.query("todos", "list", { query: { done: "true" } });
    const output = await renderSetup(() => {
      const todos = useAtomSuspense(done);
      return async () => {
        const list = await todos.current;
        return list.map((todo) => todo.title).join(", ");
      };
    });
    expect(output.body).toContain("Write a Svelte adapter");
  });

  test("hooks between top-level awaits work on the server too", async () => {
    const output = await render(SsrSequential, {
      props: {
        first: Atom.make(Effect.succeed("one").pipe(Effect.delay("20 millis"))),
        plain: Atom.make(2),
        second: Atom.make(
          Effect.succeed("three").pipe(Effect.delay("20 millis"))
        ),
      },
    });
    expect(output.body).toContain("one 2 three");
  });

  test("concurrent requests get isolated registries", async () => {
    const shared = Atom.make("default");
    const slow = Atom.make(Effect.sleep("30 millis").pipe(Effect.as("done")));
    const withValue = (value: string) =>
      AtomRegistry.make({ initialValues: [[shared, value]] });
    const setup = () => {
      const value = useAtomValue(shared);
      const wait = useAtomSuspense(slow);
      return async () => `${await wait.current}:${value.current}`;
    };
    const [a, b, c] = await Promise.all([
      renderSetup(setup, withValue("a")),
      renderSetup(setup, withValue("b")),
      renderSetup(setup),
    ]);
    expect(a.body).toContain("done:a");
    expect(b.body).toContain("done:b");
    expect(c.body).toContain("done:default");
  });

  test("withServerValue overrides what the server renders", async () => {
    const clientOnly = Atom.make("client").pipe(
      Atom.withServerValue(() => "server")
    );
    const output = await renderSetup(() => {
      const value = useAtomValue(clientOnly);
      return () => value.current;
    });
    expect(output.body).toContain("server");
    expect(output.body).not.toContain("client");
  });

  test("an atom with a server value is not computed on the server", async () => {
    const browserOnly = Atom.make((): string => {
      throw new Error("computed on the server");
    }).pipe(Atom.withServerValue(() => "server value"));
    const output = await renderSetup(() => {
      const value = useAtomValue(browserOnly);
      return () => value.current;
    });
    expect(output.body).toContain("server value");
  });

  describe("what the server sends for hydration", () => {
    test("a defect isn't sent: its message and cause stay on the server", async () => {
      const output = await defectAtom.pipe(readTag, renderSetup);
      expect(output.body).toContain("Failure");
      const page = output.head + output.body;
      expect(page).not.toContain(serverSecret);
      expect(page).not.toContain("inner-secret-detail");
    });

    test("an interruption isn't sent", async () => {
      const atom = Atom.make(Effect.interrupt as Effect.Effect<string>).pipe(
        Atom.serializable({
          key: "unsent-interrupt",
          schema: AsyncResult.Schema({ success: Schema.String }),
        })
      );
      const output = await atom.pipe(readTag, renderSetup);
      expect(output.body).toContain("Failure");
      expect(output.head).not.toContain("Interrupt");
    });

    test("a typed error is sent, as part of the atom's schema", async () => {
      const atom = Atom.make(
        Effect.fail("todo 7 is missing") as Effect.Effect<string, string>
      ).pipe(
        Atom.serializable({
          key: "sent-typed-error",
          schema: AsyncResult.Schema({
            error: Schema.String,
            success: Schema.String,
          }),
        })
      );
      const output = await atom.pipe(readTag, renderSetup);
      expect(output.body).toContain("Failure");
      expect(output.head).toContain("todo 7 is missing");
    });

    test.each([
      ["a value that fails the schema's check", unencodableAtom],
      [
        "a typed error the schema doesn't cover",
        Atom.make(
          Effect.fail("not-in-schema") as unknown as Effect.Effect<string>
        ).pipe(
          Atom.serializable({
            key: "unsent-uncovered-error",
            schema: AsyncResult.Schema({ success: Schema.String }),
          })
        ),
      ],
    ])(
      "%s isn't sent, and the render goes on with a warning",
      async (_, atom) => {
        const warned = allWarnings();
        const output = await atom.pipe(readTag, renderSetup);
        expect(output.body).toMatch(/Success|Failure/u);
        expect(output.head).not.toContain("not-in-schema");
        expect(warned()).toStrictEqual([
          expect.stringContaining(
            `"${atom[Atom.SerializableTypeId].key}" doesn't encode`
          ),
        ]);
      }
    );

    test("a stream still running when the render ends is sent as waiting", async () => {
      const output = await streamAtom.pipe(readTag, renderSetup);
      expect(output.body).toContain("Success");
      expect(output.head).toContain("waiting:true");
    });

    test("with suspendOnWaiting, the settled result the server rendered is sent", async () => {
      const output = await renderSetup(
        readValue(slowStreamAtom("waiting-seed"), true)
      );
      expect(output.body).toContain("value 3 waiting false");
      // A waiting seed would have the browser run the atom again for a value it already has.
      expect(output.head).not.toContain("waiting:true");
    });

    test("with suspendOnWaiting, the settled result is sent even when a reader without it came first", async () => {
      const atom = slowStreamAtom("shared-waiting-seed");
      const output = await render(SsrTwoAsyncReaders, {
        props: { first: readValue(atom, false), second: readValue(atom, true) },
      });
      expect(output.body).toContain("value 3 waiting false");
      // The first reader claims the key, but the seed must be what the second one rendered.
      expect(output.head).not.toContain("waiting:true");
    });
  });

  describe("HydrationBoundary", () => {
    test("updates an atom read above it before its children render", async () => {
      const atom = numberAtom("boundary-above");
      const output = await render(HydrateAbove, {
        props: {
          atom,
          readAbove: true,
          readInside: true,
          state: stateWith(atom, 5),
        },
      });
      // Above the boundary, the server had already rendered the atom's value before it.
      expect(output.body).toContain("<p>0</p>");
      expect(output.body).toContain("<output>5</output>");
    });

    test("drops the values nobody read when the render ends", async () => {
      const atom = numberAtom("boundary-unread");
      const registry = AtomRegistry.make();
      const props = { atom, readAbove: false, registry };
      const first = await render(HydrateAbove, {
        props: { ...props, readInside: false, state: stateWith(atom, 42) },
      });
      expect(first.body).toContain("<output>-</output>");
      // Kept, the first request's value would be the next request's.
      const second = await render(HydrateAbove, {
        props: { ...props, readInside: true, state: undefined },
      });
      expect(second.body).toContain("<output>0</output>");
      registry.dispose();
    });

    test("doesn't pass a value that lands after the render on to a later request", async () => {
      const atom = numberAtom("boundary-late");
      const registry = AtomRegistry.make();
      const late = Deferred.makeUnsafe<unknown>();
      // As Hydration.dehydrate(registry, { encodeInitialAs: "promise" }) gives for an Initial result.
      const state = [
        {
          dehydratedAt: Date.now(),
          key: "boundary-late",
          resultPromise: Effect.runPromise(Deferred.await(late)),
          value: 0,
          "~effect/reactivity/Hydration/DehydratedAtom": true,
        },
      ] as unknown as Hydration.DehydratedAtom[];
      const props = { atom, readAbove: false, registry };
      const first = await render(HydrateAbove, {
        props: { ...props, readInside: false, state },
      });
      expect(first.body).toContain("<output>-</output>");
      // The first request's value arrives after its render has ended.
      Deferred.doneUnsafe(late, Effect.succeed(42));
      await sleep("10 millis");
      const second = await render(HydrateAbove, {
        props: { ...props, readInside: true, state: undefined },
      });
      expect(second.body).toContain("<output>0</output>");
      registry.dispose();
    });

    test("renders a promise-encoded value that lands during the render", async () => {
      const atom = Atom.make(
        Effect.succeed("from load").pipe(Effect.delay("30 millis"))
      ).pipe(
        Atom.serializable({
          key: "boundary-promise",
          schema: AsyncResult.Schema({ success: Schema.String }),
        })
      );
      // As a load function would: dehydrated while the atom is still loading.
      const source = AtomRegistry.make();
      source.mount(atom);
      const state = Hydration.dehydrate(source, { encodeInitialAs: "promise" });
      const registry = AtomRegistry.make();
      const output = await render(SsrHydrateAsync, {
        props: {
          registry,
          setup: () => {
            const result = useAtomResult(atom);
            return (async () => {
              const live = await result;
              return () =>
                AsyncResult.isSuccess(live.current)
                  ? live.current.value
                  : live.current._tag;
            })();
          },
          state,
        },
      });
      expect(output.body).toContain("<output>from load</output>");
      source.dispose();
      registry.dispose();
    });

    // Effect 4.1 applies a boundary's value as an initial value, and a build then runs the effect
    // even though it keeps the value: the request `load` made would be made again (#103).
    test.each<[BoundaryReader, boolean]>([
      ["useAtomValue", false],
      ["useAtomResult", false],
      ["useAtomSuspense", false],
      ["useAtomSuspense", true],
    ])(
      "%s (in the markup at once: %s) renders the value it brought without running the atom's effect",
      async (hook, markup) => {
        const { atom, fetches, state } = loaded(
          `boundary-no-rerun-${hook}-${markup}`
        );
        const registry = AtomRegistry.make();
        onTestFinished(() => {
          registry.dispose();
        });
        const { body } = await render(SsrHydrateAsync, {
          props: { markup, registry, setup: readInBoundary(hook, atom), state },
        });
        expect(body).toContain("<output>from load</output>");
        expect(fetches.runs).toBe(0);
      }
    );

    test.each<BoundaryReader>(["useAtomValue", "useAtomResult"])(
      "%s renders a Failure it brought without running the atom's effect",
      async (hook) => {
        const { atom, fetches, state } = loaded(
          `boundary-no-rerun-failure-${hook}`,
          {
            fails: true,
          }
        );
        const registry = AtomRegistry.make();
        onTestFinished(() => {
          registry.dispose();
        });
        const { body } = await render(SsrHydrateAsync, {
          props: { registry, setup: readInBoundary(hook, atom), state },
        });
        expect(body).toContain("<output>Failure from load</output>");
        expect(fetches.runs).toBe(0);
      }
    );

    test("with skipInitialRun, renders the value it brought without running the atom's effect", async () => {
      const { atom, fetches, state } = loaded("boundary-no-rerun-skip", {
        skipInitialRun: true,
      });
      const registry = AtomRegistry.make();
      onTestFinished(() => {
        registry.dispose();
      });
      const { body } = await render(SsrHydrateAsync, {
        props: { registry, setup: readInBoundary("useAtomValue", atom), state },
      });
      expect(body).toContain("<output>from load</output>");
      expect(fetches.runs).toBe(0);
    });

    test("renders the value it brought for a wrapped atom's source without running the source", async () => {
      const { atom, fetches, state } = loaded("boundary-no-rerun-wrapped");
      const registry = AtomRegistry.make();
      onTestFinished(() => {
        registry.dispose();
      });
      const { body } = await render(SsrHydrateAsync, {
        props: {
          registry,
          setup: readInBoundary(
            "useAtomValue",
            atom.pipe(Atom.withRefresh("1 hour"))
          ),
          state,
        },
      });
      expect(body).toContain("<output>from load</output>");
      expect(fetches.runs).toBe(0);
    });

    test.each<BoundaryReader>([
      "useAtomValue",
      "useAtomResult",
      "useAtomSuspense",
    ])(
      "%s renders a stream's still-waiting Success it brought without running the stream",
      async (hook) => {
        const { atom, fetches, state } = await streamLoaded(
          `boundary-no-rerun-stream-${hook}`
        );
        const registry = AtomRegistry.make();
        onTestFinished(() => {
          registry.dispose();
        });
        const { body } = await render(SsrHydrateAsync, {
          props: { registry, setup: readInBoundary(hook, atom), state },
        });
        expect(body).toContain("<output>from load</output>");
        expect(fetches.runs).toBe(0);
      }
    );

    test.each<"useAtomResult" | "useAtomSuspense">([
      "useAtomResult",
      "useAtomSuspense",
    ])(
      "%s with suspendOnWaiting runs the stream and waits for its settled result, which it sends",
      async (hook) => {
        const { atom, fetches, state } = await streamLoaded(
          `boundary-stream-suspend-on-waiting-${hook}`
        );
        const registry = AtomRegistry.make();
        onTestFinished(() => {
          registry.dispose();
        });
        const { body, head } = await render(SsrHydrateAsync, {
          props: {
            registry,
            setup: () => {
              if (hook === "useAtomSuspense") {
                const value = useAtomSuspense(atom, { suspendOnWaiting: true });
                return () => value.current;
              }
              const result = useAtomResult(atom, { suspendOnWaiting: true });
              return (async () => {
                const live = await result;
                return () => showFailing(live.current);
              })();
            },
            state,
          },
        });
        expect(body).toContain("<output>from the render</output>");
        expect(fetches.runs).toBe(1);
        // A waiting seed would have the browser run the stream again for a result it already has.
        expect(head).toContain("from the render");
        expect(head).not.toContain("waiting:true");
      }
    );

    test("with a reader with suspendOnWaiting after one without, the settled result is sent", async () => {
      const { atom, state } = await streamLoaded(
        "boundary-stream-shared-suspend-on-waiting"
      );
      const registry = AtomRegistry.make();
      onTestFinished(() => {
        registry.dispose();
      });
      const { body, head } = await render(SsrHydrateAsync, {
        props: {
          registry,
          setup: () => {
            const first = useAtomResult(atom);
            const second = useAtomResult(atom, { suspendOnWaiting: true });
            return (async () => {
              await first;
              const live = await second;
              return () =>
                `${showFailing(live.current)} waiting ${live.current.waiting}`;
            })();
          },
          state,
        },
      });
      expect(body).toContain("<output>from the render waiting false</output>");
      // The first reader claims the key, but the seed must be what the second one waited for.
      expect(head).toContain("from the render");
      expect(head).not.toContain("waiting:true");
    });

    // The render's own run never finishes, so only the promise's result can end the wait. The
    // useAtomResult case goes red if the server renders a boundary's Initial as is; useAtomSuspense
    // computes an atom it waits for in any case, so its case pins only that the wait still ends.
    test.each<BoundaryReader>(["useAtomResult", "useAtomSuspense"])(
      "%s still waits for a promise-encoded value that lands during the render",
      async (hook) => {
        const key = `boundary-promise-wait-${hook}`;
        const atom = Atom.make(
          Effect.never as Effect.Effect<string, string>
        ).pipe(
          Atom.serializable({
            key,
            schema: AsyncResult.Schema({
              error: Schema.String,
              success: Schema.String,
            }),
          })
        );
        const { encode } = atom[Atom.SerializableTypeId];
        // As Hydration.dehydrate(registry, { encodeInitialAs: "promise" }) gives for an atom still
        // running in `load`: a waiting Initial, and a promise of its result.
        const state = [
          {
            dehydratedAt: Date.now(),
            key,
            resultPromise: Effect.runPromise(
              Effect.succeed(encode(AsyncResult.success("from load"))).pipe(
                Effect.delay("20 millis")
              )
            ),
            value: encode(AsyncResult.initial(true)),
            "~effect/reactivity/Hydration/DehydratedAtom": true,
          },
        ] as unknown as Hydration.DehydratedAtom[];
        const registry = AtomRegistry.make();
        onTestFinished(() => {
          registry.dispose();
        });
        const { body } = await render(SsrHydrateAsync, {
          props: { registry, setup: readInBoundary(hook, atom), state },
        });
        expect(body).toContain("<output>from load</output>");
      }
    );
  });

  describe("the async hooks with a server value (JND-58)", () => {
    test("useAtomResult reads the server value without computing the atom", async () => {
      const atom = failsIfComputed("server-value-result").pipe(
        Atom.withServerValueInitial
      );
      const output = await renderSetup(() => {
        const result = useAtomResult(atom);
        return (async () => {
          const live = await result;
          return () => live.current._tag;
        })();
      });
      expect(output.body).toContain("Initial");
      // Nothing was computed, so there is nothing to hydrate from.
      expect(output.head).not.toContain("server-value-result");
    });

    test("useAtomSuspense resolves with the server value without computing the atom", async () => {
      const atom = failsIfComputed("server-value-suspense").pipe(
        Atom.withServerValue(() => AsyncResult.success("from the server value"))
      );
      const output = await renderSetup(() => {
        const value = useAtomSuspense(atom);
        return () => value.current;
      });
      expect(output.body).toContain("from the server value");
      expect(output.head).not.toContain("server-value-suspense");
    });

    test("useAtomSuspense rejects a pending server value instead of hanging", async () => {
      const atom = failsIfComputed("server-value-pending").pipe(
        Atom.withServerValueInitial
      );
      await expect(
        renderSetup(() => {
          const value = useAtomSuspense(atom);
          return () => value.current;
        })
      ).rejects.toThrow("pending snippet");
    });

    test("inside a boundary with a pending snippet, the server renders that instead", async () => {
      const output = await render(ServerValueBoundary);
      expect(output.body).toContain("loading");
      expect(serverValueComputed).toStrictEqual([]);
    });
  });

  describe("the async hooks with an atom nothing has started", () => {
    const save = Atom.fn((value: string) => Effect.succeed(value));

    test("useAtomResult rejects instead of hanging", async () => {
      await expect(save.pipe(readTag, renderSetup)).rejects.toThrow(
        "has not started"
      );
    });

    test("useAtomSuspense rejects instead of hanging", async () => {
      await expect(
        renderSetup(() => {
          const value = useAtomSuspense(save);
          return () => value.current;
        })
      ).rejects.toThrow("has not started");
    });

    test("a serializable one rejects instead of hanging while it seeds", async () => {
      const idle = Atom.make<AsyncResult.AsyncResult<string>>(
        AsyncResult.initial()
      ).pipe(
        Atom.serializable({
          key: "idle-seed",
          schema: AsyncResult.Schema({ success: Schema.String }),
        })
      );
      await expect(idle.pipe(readTag, renderSetup)).rejects.toThrow(
        "has not started"
      );
    });
  });

  describe("a serializable atom read inside a boundary with a pending snippet (JND-86)", () => {
    // Pins today's behavior: the hook seeds at init, before Svelte knows the read is never rendered.
    test("with the hook outside the boundary, the server still computes, waits and embeds it", async () => {
      pendingBoundaryComputed.length = 0;
      const warnings = unresolvedWarnings();
      const output = await render(SsrPendingBoundary);
      expect(output.body).toContain("loading");
      expect(output.body).not.toContain("from the server");
      expect(pendingBoundaryComputed).toStrictEqual(["server"]);
      // The response waited for the atom, and Svelte warns the wait was for nothing it rendered.
      expect(output.head).toContain("from the server");
      expect(warnings()).toHaveLength(1);
    });

    test("with the hook in a component inside the boundary, the server never calls it", async () => {
      pendingBoundaryComputed.length = 0;
      const warnings = unresolvedWarnings();
      const output = await render(SsrPendingBoundaryChild);
      expect(output.body).toContain("loading");
      expect(pendingBoundaryComputed).toStrictEqual([]);
      expect(output.head).not.toContain("pending-boundary");
      expect(warnings()).toStrictEqual([]);
    });
  });

  test("refuses to share a registry between requests when none is provided", async () => {
    const atom = Atom.make(1);
    await expect(async () => {
      const output = await render(Run, {
        props: {
          setup: () => {
            const value = useAtomValue(atom);
            return () => value.current;
          },
        },
      });
      return output;
    }).rejects.toThrow("No AtomRegistry in context");
  });

  test("disposes the request's registry after rendering", async () => {
    const log: string[] = [];
    const atom = Atom.make((get) => {
      log.push("start");
      get.addFinalizer(() => log.push("stop"));
      return Effect.succeed("value");
    });
    const output = await renderSetup(() => {
      const value = useAtomSuspense(atom);
      return () => value.current;
    });
    expect(output.body).toContain("value");
    await expect.poll(() => log).toStrictEqual(["start", "stop"]);
  });

  test("releases each request's atoms from a caller-owned registry", async () => {
    const log: string[] = [];
    const track = (
      name: string,
      get: { readonly addFinalizer: (f: () => void) => void }
    ) => {
      log.push(`start ${name}`);
      get.addFinalizer(() => log.push(`stop ${name}`));
    };
    const plain = Atom.make((get) => {
      track("plain", get);
      return "plain";
    });
    const suspended = Atom.make((get) => {
      track("suspended", get);
      return Effect.succeed("suspended");
    });
    const seeded = Atom.make((get) => {
      track("seeded", get);
      return Effect.succeed("seeded");
    }).pipe(
      Atom.serializable({
        key: "seeded",
        schema: AsyncResult.Schema({ success: Schema.String }),
      })
    );
    const registry = AtomRegistry.make();
    const setup = () => {
      const value = useAtomValue(plain);
      const wait = useAtomSuspense(suspended);
      const result = useAtomResult(seeded);
      return async () => {
        const live = await result;
        const seededValue =
          live.current._tag === "Success" ? live.current.value : "";
        return `${value.current} ${await wait.current} ${seededValue}`;
      };
    };
    const request = async () => {
      log.length = 0;
      const output = await renderSetup(setup, registry);
      expect(output.body).toContain("plain suspended seeded");
      // Every request embeds its own seed, not only the first one on this registry.
      expect(output.head + output.body).toContain('"seeded"');
      await expect.poll(() => registry.getNodes().size).toBe(0);
      // Finalizers run in no particular order across atoms.
      expect(log).toHaveLength(6);
      expect(new Set(log)).toStrictEqual(
        new Set([
          "start plain",
          "start seeded",
          "start suspended",
          "stop plain",
          "stop seeded",
          "stop suspended",
        ])
      );
    };

    await request();
    await request();
    registry.dispose();
  });

  test("each request applies its own initial values to a caller-owned registry", async () => {
    const registry = AtomRegistry.make();
    const count = Atom.make(0);
    const page = (start: number) => () => {
      useAtomInitialValues([[count, start]]);
      const value = useAtomValue(count);
      return () => value.current;
    };
    const first = await renderSetup(page(1), registry);
    expect(first.body).toContain("<output>1</output>");
    const second = await renderSetup(page(2), registry);
    expect(second.body).toContain("<output>2</output>");
    // Once the node is swept, the next request starts from a new one.
    await expect.poll(() => registry.getNodes().size).toBe(0);
    const third = await renderSetup(page(3), registry);
    expect(third.body).toContain("<output>3</output>");
    await expect.poll(() => registry.getNodes().size).toBe(0);
    registry.dispose();
  });

  test("a boundary that fails during setup still releases its atoms from a caller-owned registry", async () => {
    // Svelte's server renderer drops the content of a boundary whose children throw synchronously,
    // and with it their onDestroy callbacks, so releases also run when the render ends.
    const atom = Atom.make("default");
    const registry = AtomRegistry.make();
    const first = await render(BoundaryInitial, {
      props: { atom, fail: true, registry, value: "first visitor" },
      // As SvelteKit does with handleError: the boundary renders its failed snippet.
      transformError: (error: unknown) => ({ message: String(error) }),
    });
    expect(first.body).toContain("failed");
    await expect.poll(() => registry.getNodes().size).toBe(0);
    const second = await render(BoundaryInitial, {
      props: { atom, fail: false, registry, value: "second visitor" },
    });
    expect(second.body).toContain("<output>second visitor</output>");
    const third = await render(BoundaryInitial, {
      props: { atom, fail: false, registry, value: "third visitor" },
    });
    expect(third.body).toContain("<output>third visitor</output>");
    registry.dispose();
  });

  test("a failed boundary's component that awaits before its hooks still releases them", async () => {
    // The boundary drops the awaiting component, so the render ends before its script resumes and
    // registers its release on a signal that has already aborted.
    const atom = Atom.make("default");
    const registry = AtomRegistry.make();
    const first = await render(BoundaryLateInitial, {
      props: { atom, delay: 20, fail: true, registry, value: "first visitor" },
      transformError: (error: unknown) => ({ message: String(error) }),
    });
    expect(first.body).toContain("failed");
    await sleep(60);
    await expect.poll(() => registry.getNodes().size).toBe(0);
    const second = await render(BoundaryLateInitial, {
      props: { atom, delay: 0, fail: false, registry, value: "second visitor" },
    });
    expect(second.body).toContain("<output>second visitor</output>");
    registry.dispose();
  });

  test("a provider inside a boundary that fails during setup still disposes its registry", async () => {
    // The provider's registry is the request's own; dropped with the boundary, it would keep
    // its keepAlive atoms, and whatever they run, for good.
    await expect(
      Promise.all([renderBoundaryProvider(false), renderBoundaryProvider(true)])
    ).resolves.toStrictEqual([
      { fail: false, finalized: 1 },
      { fail: true, finalized: 1 },
    ]);
  });

  test("a reader kept past the render takes no mount on a caller-owned registry when its atom switches", async () => {
    const stopped: string[] = [];
    const tracked = (name: string) =>
      Atom.make((get) => {
        get.addFinalizer(() => stopped.push(name));
        return name;
      });
    const first = tracked("first");
    const next = tracked("next");
    let atom = first;
    let read: { readonly current: string } | undefined;
    const registry = AtomRegistry.make();
    const output = await renderSetup(() => {
      const value = useAtomValue(() => atom);
      read = value;
      return () => value.current;
    }, registry);
    expect(output.body).toContain("<output>first</output>");
    await expect.poll(() => registry.getNodes().size).toBe(0);
    atom = next;
    expect(read?.current).toBe("next");
    await expect.poll(() => registry.getNodes().size).toBe(0);
    expect(stopped).toStrictEqual(["first", "next"]);
    registry.dispose();
  });

  test("a boundary that fails during setup still releases the async hooks' atoms and drops its HydrationBoundary's values", async () => {
    // The async hooks and HydrationBoundary release on a caller-owned registry when the render ends,
    // not in onDestroy, which a failed boundary drops along with its content.
    const result = keyAtom("boundary-fail-result");
    const suspense = keyAtom("boundary-fail-suspense");
    // Nobody reads it, so its value stays queued until the boundary drops it.
    const unread = numberAtom("boundary-fail-unread");
    const registry = AtomRegistry.make();
    const output = await render(BoundaryFailHooks, {
      props: {
        registry,
        setup: () => {
          void useAtomResult(result);
          useAtomSuspense(suspense);
          return () => "set up";
        },
        state: stateWith(unread, 7),
      },
      transformError: (error: unknown) => ({ message: String(error) }),
    });
    expect(output.body).toContain("failed");
    await expect.poll(() => registry.getNodes().size).toBe(0);
    const { preloadedSerializable } = registry as unknown as {
      readonly preloadedSerializable: ReadonlyMap<string, unknown>;
    };
    expect([...preloadedSerializable.keys()]).toStrictEqual([]);
    registry.dispose();
  });

  test("useAtomSubscribe never computes its atom on the server, even with immediate", async () => {
    const log: string[] = [];
    const seen: unknown[] = [];
    const output = await renderSetup(() => {
      useAtomSubscribe(trackedAtom(log), (value) => seen.push(value), {
        immediate: true,
      });
      return () => "subscribed";
    });
    expect(output.body).toContain("subscribed");
    expect(seen).toStrictEqual([]);
    expect(log).toStrictEqual([]);
  });

  test("an initial value starts a browser-only atom on the server without computing it", async () => {
    let computed = 0;
    const theme = Atom.make((): string => {
      computed += 1;
      throw new Error("localStorage is not defined");
    });
    const { body } = await renderSetup(() => {
      useAtomInitialValues([[theme, "dark"]]);
      const value = useAtomValue(theme);
      return () => value.current;
    });
    expect(body).toContain("<output>dark</output>");
    expect(computed).toBe(0);
  });

  test.each([
    ["useAtomResult", false],
    ["useAtomSuspense", false],
    ["useAtomResult", true],
    ["useAtomSuspense", true],
  ])(
    "%s (serializable: %s) renders an initial value without computing the atom on the server",
    async (hook, serializable) => {
      let fetched = 0;
      const plain = Atom.make(
        Effect.sync(() => {
          fetched += 1;
          return "fetched";
        })
      );
      const user = serializable
        ? plain.pipe(
            Atom.serializable({
              key: `initial-${hook}`,
              schema: AsyncResult.Schema({ success: Schema.String }),
            })
          )
        : plain;
      const { body } = await renderSetup(() => {
        useAtomInitialValues([[user, AsyncResult.success("initial")]]);
        if (hook === "useAtomResult") {
          const result = useAtomResult(user);
          return (async () => {
            const live = await result;
            return () =>
              live.current._tag === "Success" ? live.current.value : "";
          })();
        }
        const value = useAtomSuspense(user);
        return () => value.current;
      });
      expect(body).toContain("<output>initial</output>");
      expect(fetched).toBe(0);
    }
  );

  // Unlike a HydrationBoundary's waiting value, which suspendOnWaiting waits for, one from
  // useAtomInitialValues is rendered as is. Building the atom to wait would keep the initial value
  // through the build, so a synchronous effect's result would be dropped and the wait would never
  // end (#106).
  test.each<{
    readonly hook: "useAtomResult" | "useAtomSuspense";
    readonly effect: "synchronous" | "asynchronous";
  }>([
    { effect: "synchronous", hook: "useAtomResult" },
    { effect: "asynchronous", hook: "useAtomResult" },
    { effect: "synchronous", hook: "useAtomSuspense" },
    { effect: "asynchronous", hook: "useAtomSuspense" },
  ])(
    "$hook with suspendOnWaiting renders a waiting initial value without computing the atom on the server ($effect effect)",
    async ({ effect, hook }) => {
      let fetched = 0;
      const fetch = Effect.sync(() => {
        fetched += 1;
        return "fetched";
      });
      const atom = Atom.make(
        effect === "synchronous" ? fetch : fetch.pipe(Effect.delay("1 millis"))
      ).pipe(
        Atom.serializable({
          key: `waiting-seed-suspend-on-waiting-${hook}-${effect}`,
          schema: AsyncResult.Schema({ success: Schema.String }),
        })
      );
      const { body, head } = await renderSetup(() => {
        useAtomInitialValues([
          [atom, AsyncResult.success("initial", { waiting: true })],
        ]);
        if (hook === "useAtomSuspense") {
          const value = useAtomSuspense(atom, { suspendOnWaiting: true });
          return () => value.current;
        }
        const result = useAtomResult(atom, { suspendOnWaiting: true });
        return (async () => {
          const live = await result;
          return () =>
            live.current._tag === "Success"
              ? `${live.current.value} waiting ${live.current.waiting}`
              : live.current._tag;
        })();
      });
      expect(body).toContain(
        hook === "useAtomSuspense"
          ? "<output>initial</output>"
          : "<output>initial waiting true</output>"
      );
      expect(fetched).toBe(0);
      // The value the server rendered is the one it sends, still waiting.
      expect(head).toContain('value:"initial",waiting:true');
      expect(head).not.toContain("fetched");
    }
  );

  test("useAtomValue reading a serializable async atom warns once, in development, that its result isn't sent", async () => {
    const warned = allWarnings();
    const atom = Atom.make(
      Effect.succeed("todos").pipe(Effect.delay("10 millis"))
    ).pipe(
      Atom.serializable({
        key: "unsent-value-read",
        schema: AsyncResult.Schema({ success: Schema.String }),
      })
    );
    const read = () => {
      const value = useAtomValue(atom);
      return () => value.current._tag;
    };
    await renderSetup(read);
    await renderSetup(read);
    expect(
      warned().filter((message) => message.includes("unsent-value-read"))
    ).toStrictEqual([
      expect.stringContaining(
        'useAtomValue read the serializable atom "unsent-value-read" on the server while it was still running'
      ),
    ]);
  });

  test("useAtomValue reading an Atom.swr-wrapped serializable query warns too, under its source's key", async () => {
    const warned = allWarnings();
    // As AtomRpc and AtomHttpApi build a query with a serializationKey and a staleTime.
    const atom = Atom.make(
      Effect.succeed("todos").pipe(Effect.delay("10 millis"))
    ).pipe(
      Atom.serializable({
        key: "unsent-swr-read",
        schema: AsyncResult.Schema({ success: Schema.String }),
      }),
      Atom.swr({ staleTime: "1 minute" })
    );
    await renderSetup(() => {
      const value = useAtomValue(atom);
      return () => value.current._tag;
    });
    expect(
      warned().filter((message) => message.includes("unsent-swr-read"))
    ).toStrictEqual([
      expect.stringContaining(
        'useAtomValue read the serializable atom "unsent-swr-read" on the server while it was still running'
      ),
    ]);
  });

  test("the async hooks, and reads the browser repeats anyway, don't warn that a result isn't sent", async () => {
    const warned = allWarnings();
    const schema = AsyncResult.Schema({ success: Schema.String });
    const awaited = Atom.make(stillRunning("a")).pipe(
      Atom.serializable({ key: "sent-by-hook", schema })
    );
    const serverValue = Atom.make(stillRunning("b")).pipe(
      Atom.serializable({ key: "unsent-server-value", schema }),
      Atom.withServerValueInitial
    );
    const initial = Atom.make(stillRunning("c")).pipe(
      Atom.serializable({ key: "unsent-initial", schema })
    );
    const plain = Atom.make(stillRunning("d"));
    const mutation = Atom.fn((title: string) => Effect.succeed(title)).pipe(
      Atom.serializable({ key: "unsent-mutation", schema })
    );
    await renderSetup(() => {
      useAtomInitialValues([[initial, AsyncResult.success("c")]]);
      const values = [serverValue, initial, plain, mutation].map((atom) =>
        useAtomValue(atom)
      );
      const suspended = useAtomSuspense(awaited);
      const result = useAtomResult(awaited);
      return (async () => {
        await result;
        await suspended.current;
        return () => values.map((value) => value.current._tag).join(" ");
      })();
    });
    expect(
      warned().filter((message) => message.includes("on the server"))
    ).toStrictEqual([]);
  });

  test("a plain read of a key the same render seeds doesn't warn, and useAtom's read is named", async () => {
    const warned = allWarnings();
    const schema = AsyncResult.Schema({ success: Schema.String });
    const slow = (key: string) =>
      Atom.make(Effect.succeed(key).pipe(Effect.delay("10 millis"))).pipe(
        Atom.serializable({ key, schema })
      );
    const seeded = slow("seeded-and-read");
    const source = Atom.make(
      Effect.succeed("bound").pipe(Effect.delay("10 millis"))
    );
    const bound = Atom.writable(
      (get) => get(source),
      (ctx, value: AsyncResult.AsyncResult<string>) => {
        ctx.setSelf(value);
      }
    ).pipe(Atom.serializable({ key: "unsent-use-atom", schema }));
    const constant = Atom.make<AsyncResult.AsyncResult<string>>(
      AsyncResult.success("kept")
    ).pipe(Atom.serializable({ key: "unsent-constant", schema }));
    await renderSetup(() => {
      const result = useAtomResult(seeded);
      const badge = useAtomValue(seeded);
      // Read while the atom still runs, as a badge rendered beside the awaiting component would.
      void badge.current;
      const field = useAtom(bound);
      const fixed = useAtom(constant);
      return (async () => {
        await result;
        return () =>
          [badge.current, field.current, fixed.current]
            .map((value) => value._tag)
            .join(" ");
      })();
    });
    const ours = warned().filter((message) =>
      message.includes("on the server")
    );
    expect(ours).toStrictEqual([
      expect.stringContaining(
        'useAtom read the serializable atom "unsent-use-atom" on the server'
      ),
    ]);
  });

  test("useAtomValue reading a value a HydrationBoundary brought doesn't warn: the boundary sends it", async () => {
    const warned = allWarnings();
    const atom = Atom.make(Effect.succeed("fetched")).pipe(
      Atom.serializable({
        key: "boundary-value-read",
        schema: AsyncResult.Schema({ success: Schema.String }),
      })
    );
    const registry = AtomRegistry.make();
    onTestFinished(() => {
      registry.dispose();
    });
    const state = [
      {
        dehydratedAt: 0,
        key: "boundary-value-read",
        value: atom[Atom.SerializableTypeId].encode(
          AsyncResult.success("from the load")
        ),
        "~effect/reactivity/Hydration/DehydratedAtom": true,
      },
    ] as unknown as readonly Hydration.DehydratedAtom[];
    const { body } = await render(Hydrate, {
      props: {
        registry,
        setup: () => {
          const value = useAtomValue(atom);
          return () =>
            value.current._tag === "Success" ? value.current.value : "";
        },
        state,
      },
    });
    expect(body).toContain("from the load");
    expect(
      warned().filter((message) => message.includes("boundary-value-read"))
    ).toStrictEqual([]);
  });

  test.each([false, true])(
    "useAtomSuspense (serializable: %s) awaited in the markup at once renders an initial value without computing the atom on the server",
    async (serializable) => {
      let fetched = 0;
      const plain = Atom.make(
        Effect.sync(() => {
          fetched += 1;
          return "fetched";
        })
      );
      const user = serializable
        ? plain.pipe(
            Atom.serializable({
              key: "initial-markup",
              schema: AsyncResult.Schema({ success: Schema.String }),
            })
          )
        : plain;
      const { body } = await renderSetup(
        () => {
          useAtomInitialValues([[user, AsyncResult.success("initial")]]);
          const value = useAtomSuspense(user);
          return () => value.current;
        },
        undefined,
        true
      );
      expect(body).toContain("<output>initial</output>");
      expect(fetched).toBe(0);
    }
  );

  // A wrapper such as withRefresh passes the value to its source and reads as it; the reactivity
  // keys of an AtomRpc or AtomHttpApi query wrap it the same way.
  test.each([
    ["useAtomValue", false],
    ["useAtomResult", false],
    ["useAtomSuspense", false],
    ["useAtomSuspense", true],
  ])(
    "%s (in the markup at once: %s) renders an initial value given to a wrapped atom without computing its source on the server",
    async (hook, markup) => {
      let fetched = 0;
      const source = Atom.make(
        Effect.sync(() => {
          fetched += 1;
          return "fetched";
        })
      );
      const user = source.pipe(Atom.withRefresh("1 hour"));
      const { body } = await renderSetup(
        () => {
          useAtomInitialValues([[user, AsyncResult.success("initial")]]);
          if (hook === "useAtomValue") {
            const value = useAtomValue(user);
            return () => show(value.current);
          }
          if (hook === "useAtomResult") {
            const result = useAtomResult(user);
            return (async () => {
              const live = await result;
              return () => show(live.current);
            })();
          }
          const value = useAtomSuspense(user);
          return () => value.current;
        },
        undefined,
        markup
      );
      expect(body).toContain("<output>initial</output>");
      expect(fetched).toBe(0);
    }
  );

  test("an initial value nothing reads leaves its async atom unstarted on the server", async () => {
    let fetched = 0;
    const user = Atom.make(Effect.sync(() => (fetched += 1)));
    const { body } = await renderSetup(() => {
      useAtomInitialValues([[user, AsyncResult.success(0)]]);
      return () => "layout";
    });
    expect(body).toContain("<output>layout</output>");
    expect(fetched).toBe(0);
  });

  test("repeated renders leave nothing behind (JND-21)", async () => {
    const cycles = 10;
    const log: string[] = [];
    const track = (
      name: string,
      get: { readonly addFinalizer: (f: () => void) => void }
    ) => {
      log.push(`start ${name}`);
      get.addFinalizer(() => log.push(`stop ${name}`));
    };
    const plain = Atom.make((get) => {
      track("plain", get);
      return 1;
    });
    const written = Atom.writable(
      (get) => {
        track("written", get);
        return 1;
      },
      (ctx, value: number) => {
        ctx.setSelf(value);
      }
    );
    const suspended = Atom.make((get) => {
      track("suspended", get);
      return Effect.succeed("suspended");
    });
    const seeded = Atom.make((get) => {
      track("seeded", get);
      return Effect.succeed("seeded");
    }).pipe(
      Atom.serializable({
        key: "leak-seeded",
        schema: AsyncResult.Schema({ success: Schema.String }),
      })
    );
    const ref = AtomRef.make("ref");
    const setup = () => {
      const value = useAtomValue(plain);
      const set = useAtomSet(written);
      set((n) => n + 1);
      const wait = useAtomSuspense(suspended);
      const result = useAtomResult(seeded);
      const refValue = useAtomRef(ref);
      return async () => {
        const live = await result;
        const seededValue =
          live.current._tag === "Success" ? live.current.value : "";
        return `${value.current} ${await wait.current} ${seededValue} ${refValue.current}`;
      };
    };
    const expected = "1 suspended seeded ref";
    // Finalizers run in no particular order across atoms, so compare each render's log as a set.
    const names = ["plain", "written", "suspended", "seeded"];
    const startsAndStops = new Set(
      names.flatMap((name) => [`start ${name}`, `stop ${name}`])
    );
    const expectBalanced = async () => {
      await expect.poll(() => log.length).toBe(startsAndStops.size);
      expect(new Set(log)).toStrictEqual(startsAndStops);
      log.length = 0;
    };

    // A registry the caller owns: every request's atoms are released from it.
    const registry = AtomRegistry.make();
    await repeat(cycles, async () => {
      const output = await renderSetup(setup, registry);
      expect(output.body).toContain(expected);
      await expect.poll(() => registry.getNodes().size).toBe(0);
      await expectBalanced();
    });
    registry.dispose();

    // The provider's own registry: disposing it at the end of the request runs every finalizer.
    await repeat(cycles, async () => {
      const output = await renderSetup(setup);
      expect(output.body).toContain(expected);
      await expectBalanced();
    });
  });

  test("readers of one serialization key embed the first reader's seed, even if the atom changes between them", async () => {
    // Svelte's dev build runs every reader's hydratable callback and throws hydratable_clobbering if
    // what they encode differs.
    const atom = Atom.make<AsyncResult.AsyncResult<string>>(
      AsyncResult.success("seeded")
    ).pipe(
      Atom.serializable({
        key: "changing-seed",
        schema: AsyncResult.Schema({ success: Schema.String }),
      })
    );
    const output = await render(SsrChangingSeed, { props: { atom } });
    expect(output.head + output.body).toContain("seeded");
  });

  test("a serializable atom and Atom.swr wrappers of it share its key, and send its result once", async () => {
    const source = Atom.make(stillRunning("todos")).pipe(
      Atom.serializable({
        key: "swr-shared",
        schema: AsyncResult.Schema({ success: Schema.String }),
      })
    );
    const output = await renderSetup(() => {
      // As when the wrapper is built in a component's script, and that component renders twice.
      const readers = [
        source,
        Atom.swr(source, { staleTime: "1 minute" }),
        Atom.swr(source, { staleTime: "1 minute" }),
      ].map((atom) => useAtomResult(atom));
      return (async () => {
        const results = await Promise.all(readers);
        return () =>
          results
            .map((result) =>
              result.current._tag === "Success" ? result.current.value : ""
            )
            .join(" ");
      })();
    });
    expect(output.body).toContain("todos todos todos");
    expect((output.head + output.body).split('"swr-shared"')).toHaveLength(2);
  });

  test("two different atoms with the same serialization key are rejected", async () => {
    const { Rpc } = makeClients();
    const first = Rpc.query("listTodos", undefined, {
      serializationKey: "dup",
    });
    const second = Rpc.query("listTodos", undefined, {
      reactivityKeys: ["x"],
      serializationKey: "dup",
    });
    await expect(async () => {
      const output = await renderSetup(() => {
        const a = useAtomSuspense(first);
        const b = useAtomSuspense(second);
        return async () => {
          const [left, right] = await Promise.all([a.current, b.current]);
          return `${left.length}${right.length}`;
        };
      });
      return output;
    }).rejects.toThrow('share the serialization key "AtomRpc:listTodos:dup"');
  });
});
