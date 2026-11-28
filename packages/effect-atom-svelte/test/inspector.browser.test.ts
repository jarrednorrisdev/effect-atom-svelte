import { Effect, Layer, Match } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, test } from "vitest";
import { render } from "vitest-browser-svelte";

import { getRegistry, useAtomValue } from "../src/index.ts";
import { inspect, registries, watchRegistries } from "../src/Inspector.ts";
import type { Event } from "../src/Inspector.ts";
import Harness from "./fixtures/harness.svelte";
import { sleep } from "./helpers.ts";

const name = (node: AtomRegistry.Node<unknown>) => node.atom.label?.[0] ?? "?";

/** One line per event, enough to tell what happened to which atom. */
const describeEvent = (event: Event): string => {
  const node = name(event.node);
  return Match.valueTags(event, {
    Built: ({ cause }) =>
      `Built ${node} ${
        cause._tag === "ParentChanged"
          ? `ParentChanged(${cause.parents.map(name).join(", ")})`
          : cause._tag
      }`,
    Finalized: ({ finalizers }) => `Finalized ${node} ${finalizers}`,
    Interrupted: () => `Interrupted ${node}`,
    NodeAdded: () => `NodeAdded ${node}`,
    NodeRemoved: () => `NodeRemoved ${node}`,
    ReadersChanged: ({ readers }) => `ReadersChanged ${node} ${readers}`,
    Updated: ({ previous, source, value }) =>
      `Updated ${node} ${String(previous)} -> ${String(value)} (${source})`,
  });
};

const record = (registry: AtomRegistry.AtomRegistry) => {
  const log: string[] = [];
  inspect(registry).subscribe((event) => log.push(describeEvent(event)));
  return log;
};

describe(inspect, () => {
  test("reports nodes added, computed and updated, with why and from where", () => {
    const registry = AtomRegistry.make();
    const count = Atom.make(1).pipe(Atom.withLabel("count"));
    const double = Atom.make((get) => get(count) * 2).pipe(
      Atom.withLabel("double")
    );
    const log = record(registry);

    const release = registry.mount(double);
    expect(log).toStrictEqual([
      "NodeAdded double",
      "Built double FirstRead",
      "NodeAdded count",
      "Built count FirstRead",
      "Updated count undefined -> 1 (build)",
      "Updated double undefined -> 2 (build)",
      "ReadersChanged double 1",
    ]);

    log.length = 0;
    registry.set(count, 5);
    expect(log).toStrictEqual([
      "Updated count 1 -> 5 (write)",
      "Built double ParentChanged(count)",
      "Updated double 2 -> 10 (build)",
    ]);
    release();
    registry.dispose();
  });

  test("says when a computation was asked for with refresh", () => {
    const registry = AtomRegistry.make();
    let runs = 0;
    const counter = Atom.make(() => {
      runs += 1;
      return runs;
    }).pipe(Atom.withLabel("counter"));
    const release = registry.mount(counter);
    const log = record(registry);
    registry.refresh(counter);
    expect(log).toStrictEqual([
      "Built counter Refreshed",
      "Updated counter 1 -> 2 (build)",
    ]);
    release();
    registry.dispose();
  });

  test("watches the nodes a registry already held", () => {
    const registry = AtomRegistry.make();
    const count = Atom.make(1).pipe(Atom.keepAlive, Atom.withLabel("count"));
    registry.get(count);
    const log = record(registry);
    registry.set(count, 2);
    expect(log).toStrictEqual(["Updated count 1 -> 2 (write)"]);
    registry.dispose();
  });

  test("counts readers as they come and go", () => {
    const registry = AtomRegistry.make();
    const count = Atom.make(1).pipe(Atom.withLabel("count"));
    const log = record(registry);
    const first = registry.mount(count);
    const second = registry.subscribe(count, () => {});
    second();
    first();
    expect(
      log.filter((line) => line.startsWith("ReadersChanged"))
    ).toStrictEqual([
      "ReadersChanged count 1",
      "ReadersChanged count 2",
      "ReadersChanged count 1",
      "ReadersChanged count 0",
    ]);
    registry.dispose();
  });

  test("reports an effect that settles after its computation as async", async () => {
    const registry = AtomRegistry.make();
    const slow = Atom.make(Effect.as(Effect.sleep(10), "done")).pipe(
      Atom.withLabel("slow")
    );
    const updates: string[] = [];
    inspect(registry).subscribe((event) => {
      if (event._tag === "Updated") {
        updates.push(event.source);
      }
    });
    const release = registry.mount(slow);
    await expect.poll(() => updates).toStrictEqual(["build", "async"]);
    release();
    registry.dispose();
  });

  test("reports an effect interrupted when its last reader goes, then its finalizers and removal", async () => {
    const registry = AtomRegistry.make();
    const forever = Atom.make(Effect.never).pipe(Atom.withLabel("forever"));
    const release = registry.mount(forever);
    const log = record(registry);
    release();
    await expect
      .poll(() => log)
      .toStrictEqual([
        "ReadersChanged forever 0",
        "Interrupted forever",
        "Finalized forever 2",
        "NodeRemoved forever",
      ]);
    registry.dispose();
  });

  test("reports finalizers without an interruption for an effect that finished", async () => {
    const registry = AtomRegistry.make();
    const done = Atom.make(Effect.succeed(1)).pipe(Atom.withLabel("done"));
    const release = registry.mount(done);
    const log = record(registry);
    release();
    await sleep(20);
    expect(log).not.toContain("Interrupted done");
    expect(log).toContain("NodeRemoved done");
    registry.dispose();
  });

  test("reports only the effect, not a debounced wrapper passing its result on, when both go mid-load", async () => {
    const registry = AtomRegistry.make();
    const slow = Atom.make(Effect.never).pipe(Atom.withLabel("slow"));
    const debounced = slow.pipe(Atom.debounce(10), Atom.withLabel("debounced"));
    // Watching before the results are made, so the inspector knows which atom made each.
    const log = record(registry);
    const release = registry.mount(debounced);
    release();
    await expect.poll(() => log).toContain("NodeRemoved debounced");
    await expect.poll(() => log).toContain("NodeRemoved slow");
    expect(log.filter((line) => line.startsWith("Interrupted"))).toStrictEqual([
      "Interrupted slow",
    ]);
    registry.dispose();
  });

  test("reports only the effect, not a refresh-on-signal wrapper passing its result on, when both go mid-load", async () => {
    const registry = AtomRegistry.make();
    const signal = Atom.make(0).pipe(Atom.withLabel("signal"));
    const slow = Atom.make(Effect.never).pipe(Atom.withLabel("slow"));
    const wrapped = slow.pipe(
      Atom.makeRefreshOnSignal(signal),
      Atom.withLabel("wrapped")
    );
    // Watching before the results are made, so the inspector knows which atom made each.
    const log = record(registry);
    const release = registry.mount(wrapped);
    release();
    await expect.poll(() => log).toContain("NodeRemoved wrapped");
    await expect.poll(() => log).toContain("NodeRemoved slow");
    expect(log.filter((line) => line.startsWith("Interrupted"))).toStrictEqual([
      "Interrupted slow",
    ]);
    registry.dispose();
  });

  test("still reports an effect interrupted by a refresh while a child passes its result on", () => {
    const registry = AtomRegistry.make();
    const slow = Atom.make(Effect.never).pipe(Atom.withLabel("slow"));
    const same = Atom.make((get) => get(slow)).pipe(Atom.withLabel("same"));
    const release = registry.mount(same);
    const log = record(registry);
    registry.refresh(slow);
    expect(log.filter((line) => line.startsWith("Interrupted"))).toStrictEqual([
      "Interrupted slow",
    ]);
    release();
    registry.dispose();
  });

  test("doesn't report a runtime released while its layer builds as interrupted, as its build goes on", async () => {
    const registry = AtomRegistry.make();
    const runtime = Atom.runtime(Effect.sleep(50).pipe(Layer.effectDiscard));
    const query = runtime.atom(Effect.succeed(1));
    const release = registry.mount(query);
    const events: Event[] = [];
    inspect(registry).subscribe((event) => events.push(event));
    release();
    await expect
      .poll(() =>
        events.some(
          (event) => event._tag === "NodeRemoved" && event.node.atom === runtime
        )
      )
      .toBe(true);
    expect(
      events.filter((event) => event._tag === "Interrupted")
    ).toStrictEqual([]);
    registry.dispose();
  });

  test("reports a node removed after its idle TTL once its teardown is reported", async () => {
    const registry = AtomRegistry.make();
    const forever = Atom.make(Effect.never).pipe(
      Atom.setIdleTTL(20),
      Atom.withLabel("forever")
    );
    const release = registry.mount(forever);
    const log = record(registry);
    release();
    await expect
      .poll(() => log, { timeout: 3000 })
      .toContain("NodeRemoved forever");
    await sleep(20);
    expect(log).toStrictEqual([
      "ReadersChanged forever 0",
      "Interrupted forever",
      "Finalized forever 2",
      "NodeRemoved forever",
    ]);
    registry.dispose();
  });

  test("reports the readers registry.reset drops", () => {
    const registry = AtomRegistry.make();
    const count = Atom.make(1).pipe(Atom.withLabel("count"));
    const release = registry.mount(count);
    const log = record(registry);
    registry.reset();
    expect(log).toContain("ReadersChanged count 0");
    release();
    registry.dispose();
  });

  test("names only the parent that changed since a lazy atom last computed", () => {
    const registry = AtomRegistry.make();
    const c = Atom.make(1).pipe(Atom.keepAlive, Atom.withLabel("c"));
    const d = Atom.make(1).pipe(Atom.keepAlive, Atom.withLabel("d"));
    const b = Atom.make((get) => get(c) * 2).pipe(
      Atom.keepAlive,
      Atom.withLabel("b")
    );
    const a = Atom.make((get) => get(b) + get(d)).pipe(
      Atom.keepAlive,
      Atom.withLabel("a")
    );
    registry.get(a);
    const log = record(registry);
    // a computes b on reading it, and b's change comes while a is computing, before a has read it:
    // a reads the new value, so the change isn't a cause of a's next computation.
    registry.set(c, 2);
    registry.get(a);
    log.length = 0;
    registry.set(d, 2);
    registry.get(a);
    expect(log.filter((line) => line.startsWith("Built"))).toStrictEqual([
      "Built a ParentChanged(d)",
    ]);
    registry.dispose();
  });

  test("reports the first computation of a node that held an initial value as its first read", () => {
    const count = Atom.make(() => 0).pipe(Atom.withLabel("count"));
    const registry = AtomRegistry.make({ initialValues: [[count, 5]] });
    const log = record(registry);
    expect(registry.get(count)).toBe(5);
    expect(log.filter((line) => line.startsWith("Built"))).toStrictEqual([
      "Built count FirstRead",
    ]);
    registry.dispose();
  });

  test("returns one inspector per registry", () => {
    const registry = AtomRegistry.make({ defaultIdleTTL: 400 });
    const inspector = inspect(registry);
    expect(inspect(registry)).toBe(inspector);
    expect(inspector.complete).toBe(true);
    registry.dispose();
  });

  test("gives idle TTLs", () => {
    const registry = AtomRegistry.make({ defaultIdleTTL: 400 });
    const inspector = inspect(registry);
    expect(inspector.idleTTL(Atom.make(0))).toBe(400);
    expect(inspector.idleTTL(Atom.make(0).pipe(Atom.setIdleTTL(50)))).toBe(50);
    expect(
      inspector.idleTTL(Atom.make(0).pipe(Atom.keepAlive))
    ).toBeUndefined();
    expect(inspect(AtomRegistry.make()).idleTTL(Atom.make(0))).toBeUndefined();
    registry.dispose();
  });

  test("gives no idle TTL for an atom removed as soon as its last reader goes", () => {
    const registry = AtomRegistry.make({ defaultIdleTTL: 400 });
    const removedAtOnce = Atom.make(0).pipe(Atom.setIdleTTL(0));
    expect(inspect(registry).idleTTL(removedAtOnce)).toBeUndefined();
    registry.dispose();
  });

  test("keeps a listener that throws from breaking the registry", () => {
    const registry = AtomRegistry.make();
    const count = Atom.make(1);
    const original = console.error;
    console.error = () => {};
    try {
      inspect(registry).subscribe(() => {
        throw new Error("listener");
      });
      registry.set(count, 2);
      expect(registry.get(count)).toBe(2);
    } finally {
      console.error = original;
    }
    registry.dispose();
  });

  test("a refresh that changes nothing doesn't make a later computation 'Refreshed'", () => {
    const registry = AtomRegistry.make();
    const base = Atom.make(1).pipe(Atom.withLabel("base"));
    const double = base.pipe(
      Atom.map((n) => n * 2),
      Atom.withLabel("double")
    );
    const release = registry.mount(double);
    const log = record(registry);
    registry.refresh(double);
    log.length = 0;
    registry.set(base, 5);
    expect(log).toStrictEqual([
      "Updated base 1 -> 5 (write)",
      "Built double ParentChanged(base)",
      "Updated double 2 -> 10 (build)",
    ]);
    release();
    registry.dispose();
  });
});

describe(registries, () => {
  test("lists a provider's registry while it is mounted", async () => {
    let provided: AtomRegistry.AtomRegistry | undefined;
    const seen: number[] = [];
    const stop = watchRegistries((list) => seen.push(list.length));
    const screen = await render(Harness, {
      setup: () => {
        provided = getRegistry();
        useAtomValue(Atom.make(1));
        return () => "ready";
      },
    });
    expect(registries()).toContain(provided);
    await screen.unmount();
    expect(registries()).not.toContain(provided);
    stop();
    expect(seen.length).toBeGreaterThanOrEqual(3);
  });
});
