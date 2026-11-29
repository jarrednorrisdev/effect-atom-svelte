---
title: Atoms in Effect code
description: Read and write atoms from services, streams, tests and load functions, through the AtomRegistry service.
---

<script>
  import Aside from "#lib/docs/aside.svelte";
  import Example from "#lib/docs/example.svelte";

  import Autosave from "./autosave.svelte";
  import autosaveSource from "./autosave.svelte?highlight";
  import autosaveAtomsSource from "./autosave.ts?highlight";
  import Toasts from "./toasts.svelte";
  import toastsSource from "./toasts.svelte?highlight";
  import toastsServiceSource from "./toasts.ts?highlight";
  import todosSource from "./todos.ts?highlight";
</script>

Components reach atoms through hooks such as `useAtomValue`. Code written as Effects has no component around it: a service, a helper that several mutations share, a test, a `load` function. It reaches atoms through the [registry](/lifetimes) instead, as a service.

That service is `AtomRegistry.AtomRegistry`, and the `Atom` module has functions that return effects needing it. A service that writes atoms asks for the registry the same way it asks for any other service.

## The registry as a service

`Atom.update` returns an effect that updates an atom in whichever registry runs it. Its type says it needs one:

*Example* (An effect that writes an atom)

```ts
import { Atom } from "effect/reactivity";

export const cartAtom = Atom.make<readonly string[]>([]);

// Effect<void, never, AtomRegistry>
export const addToCart = (item: string) =>
  Atom.update(cartAtom, (items) => [...items, item]);
```

| Function | Its effect |
| --- | --- |
| `Atom.get(atom)` | Succeeds with the atom's value, computing it if needed. |
| `Atom.set(atom, value)` | Writes the atom. For a mutation, starts a call without waiting for it: follow it with `Atom.getResult(atom, { suspendOnWaiting: true })` to wait. |
| `Atom.update(atom, f)` | Writes `f` of the current value. |
| `Atom.modify(atom, f)` | Like `update`, and succeeds with a value too: `f` returns `[result, next]`. |
| `Atom.refresh(atom)` | Computes the atom again, as `useAtomRefresh` does. |
| `Atom.getResult(atom)` | Waits for an async atom's value, and fails with its error. Takes `{ suspendOnWaiting }`, as in [Testing](/testing#async-atoms-with-getresult). |
| `Atom.mount(atom)` | Holds the atom until the effect's `Scope` closes, so it keeps its value. |
| `Atom.toStream(atom)` | A `Stream` of the atom's values: the current one, then each change. |
| `Atom.toStreamResult(atom)` | For an async atom: a stream of its successes, which fails if the atom fails. |

Something has to provide the registry before such an effect can run:

- **Atoms do, for their own effects.** The effect of an async atom, of `Atom.fn`, and of a runtime's `runtime.atom` and `runtime.fn` gets the registry that runs the atom. So a mutation can call `addToCart("milk")` as it is.
- **Runtimes do, for their layers.** A service built by a runtime's layer can ask for the registry: see [A service that writes atoms](#a-service-that-writes-atoms).
- **You do, anywhere else,** such as in a test or a `load` function: see [Outside an atom](#outside-an-atom-tests-and-load).

<Aside type="note" title="Inside an atom, get does the same">

An atom's own function receives `get`. `get(atom)` and `get.set` read and write directly; `get.result` and `get.stream` return an Effect and a Stream that don't need the registry service. Use the `Atom` functions in code that isn't handed `get`, such as a service or a helper shared between mutations.

</Aside>

## A service that writes atoms

Some state is set from deep inside Effect code. A *toast*, the short message that appears in a corner of the page, is raised by whatever has happened: a save went through, a sync failed. Rather than pass a toast list down to every mutation, make it a service. Its layer asks for `AtomRegistry.AtomRegistry` and keeps the registry it gets.

A [runtime](/services) builds its layer with the registry it runs in, which is the page's. So the toasts land in the atom the page reads, and on the server, in that request's registry. A module can't import "the" registry instead: there is one per `RegistryProvider`, and one per request on the server.

<Example files={[{ html: toastsServiceSource, name: "toasts.ts" }, { html: todosSource, name: "todos.ts" }, { html: toastsSource, name: "toasts.svelte" }]} hint="Click Save: saveAtom calls Toasts.show, which writes toastsAtom, and the toast appears. Click Save and Delete quickly: each toast leaves 3 seconds after it came."> <Toasts /> </Example>

Neither mutation knows about `toastsAtom`. They call `Toasts.show`, and a test can give them a `Toasts` layer that records the calls instead, as in [Replacing a runtime's layer](/testing#replacing-a-runtimes-layer).

`show` provides the registry itself so that its type stays `Effect<void>`. Without that, `AtomRegistry` would appear in the type of every effect that calls it. A `runtime.fn` would still run, as atoms provide the registry, but a caller elsewhere would have to provide it.

The dismissal runs in a *fiber*, Effect's unit of work running on its own, like a lightweight thread. A fiber forked with `Effect.forkChild` belongs to the mutation and is interrupted when it ends, so the toast would never leave. A `Scope` is Effect's value that runs finalizers when it closes. `Effect.forkIn(scope)` starts the fiber in the layer's `Scope` instead, which lasts as long as the runtime.

<Aside type="caution" title="A background fiber runs only while the runtime is in use">

A layer can also fork a fiber that writes atoms on its own, such as a poll. But a runtime builds its layer only when one of its atoms is read, and releases it when none is. Reading the plain atom the fiber writes doesn't count: the fiber may never start, or stop while the page still shows its last value. For state that background work keeps up to date, have the page read an atom made from the runtime: a [stream atom](/streams#stream-atoms), or `runtime.subscriptionRef`, below.

</Aside>

## State a service keeps in a SubscriptionRef

A `SubscriptionRef`, from Effect, is a `Ref` (a value that effects read and write) that also gives a stream of its changes. A service that keeps its state in one needs no registry. `runtime.subscriptionRef` takes an effect that returns the ref and makes an atom of it. The atom follows the ref's changes, and writing to the atom sets the ref.

*Example* (Presence kept up to date by the service)

```ts
import { Context, Effect, Layer, Schedule, SubscriptionRef } from "effect";
import { Atom } from "effect/reactivity";

class Presence extends Context.Service<Presence, {
  readonly online: SubscriptionRef.SubscriptionRef<number>;
}>()("app/Presence") {}

const PresenceLayer = Layer.effect(
  Presence,
  Effect.gen(function* () {
    const online = yield* SubscriptionRef.make(0);
    // Background work for as long as the layer lives: a timer here, a socket in an app.
    yield* SubscriptionRef.update(online, (n) => n + 1).pipe(
      Effect.repeat(Schedule.spaced("1 second")),
      Effect.forkScoped
    );
    return Presence.of({ online });
  })
);

const runtime = Atom.runtime(PresenceLayer);

// Writable<AsyncResult<number>, number>
export const onlineAtom = runtime.subscriptionRef(
  Presence.useSync((presence) => presence.online)
);
```

Reading `onlineAtom` builds the layer, which starts the fiber. When the last reader goes, the layer is released and the fiber interrupted. Like a stream atom's, the atom's result stays `waiting` while it follows the ref. For a ref you already have, `Atom.subscriptionRef(ref)` needs no runtime, and its atom holds the plain value rather than an `AsyncResult`.

## Following an atom as a stream

Inside an atom's own function, `get.stream` follows another atom without needing the registry service; in Effect code, `Atom.toStream` follows one through the registry service.

An async atom that reads another atom with `get` runs again when that atom changes, and interrupts the run in progress. For a search box that is what you want, as in [Debounced search](/cookbook#debounced-search). For an autosave it isn't: a save interrupted after the request went out may or may not have reached the server.

`get.stream(atom)` gives an atom's values as a `Stream` instead. An atom made from that stream runs once and follows it, so a change doesn't interrupt anything. `Stream.flatMap` finishes the save in progress before it starts the next. Meanwhile `Stream.debounce` keeps only the latest draft, so the drafts in between are skipped.

<Example files={[{ html: autosaveAtomsSource, name: "autosave.ts" }, { html: autosaveSource, name: "autosave.svelte" }]} hint="Type a word and pause: the save takes 1.5 seconds. Type more while it runs: it finishes, then the next save starts. Turn on Read with get and do the same: your typing interrupts the save."> <Autosave /> </Example>

[Step through the same typing with each version](/diagrams/autosave-get-vs-stream.html): with `get`, the second word interrupts the first save; with the stream, both saves finish.

- `withoutInitialValue` skips the draft the atom holds when the stream starts, so opening the page doesn't save. The `get` version has no such option: it saves the draft it finds as soon as it is read. `Atom.toStream` has none either: add `Stream.drop(1)` to skip the current value.
- `Stream.debounce` waits for a pause in typing, as [`Atom.debounce`](/cookbook#debounced-search) does for an atom. Without it, every draft typed during a save would wait its turn and be saved.
- Each save is a stream of two items, `saving` and then `saved`, and the atom holds the latest. The result stays `waiting` for as long as the stream runs, which is as long as the atom is read, so `waiting` can't show a save in progress: the `saving` item does.
- For an async atom, `get.streamResult` and `Atom.toStreamResult` give its successes only, and fail when it fails. `Atom.toStreamResult` also drops a success equal to the one before it.

## Outside an atom: tests and `load`

An effect that uses the `Atom` functions runs anywhere you provide a registry. `AtomRegistry.layer` makes a new one and disposes of it when the effect ends. Here is the Cookbook's [load function](/cookbook#read-an-atom-in-a-load-function) written that way, without the `try`/`finally`:

*Example* (A load function with its own registry)

```ts
// src/routes/+page.server.ts
import { Effect } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";

import { todosAtom } from "./todos.ts";

export const load = () =>
  Atom.getResult(todosAtom).pipe(
    Effect.map((todos) => ({ todoCount: todos.length })),
    // A failed request leaves the count out rather than failing the page.
    Effect.orElseSucceed(() => ({ todoCount: undefined })),
    Effect.provide(AtomRegistry.layer),
    Effect.runPromise
  );
```

A test does the same, or provides the registry it made with `Effect.provideService(AtomRegistry.AtomRegistry, registry)`. In a component, provide the page's registry from `getRegistry()`, called while the component initializes, as in [Write atoms from a plain function](/cookbook#write-atoms-from-a-plain-function).

`Atom.toStream` suits a test that checks the values an atom goes through:

*Example* (The values an atom takes, in order)

```ts
import { Effect, Fiber, Stream } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";

const countAtom = Atom.make(0);

const seen = await Effect.gen(function* () {
  const fiber = yield* Atom.toStream(countAtom).pipe(
    Stream.take(3),
    Stream.runCollect,
    Effect.forkChild
  );
  // Lets the forked stream subscribe before the writes.
  yield* Effect.yieldNow;
  yield* Atom.set(countAtom, 1);
  yield* Atom.set(countAtom, 2);
  return yield* Fiber.join(fiber);
}).pipe(Effect.provide(AtomRegistry.layer), Effect.runPromise);
// [0, 1, 2]
```

<Aside type="caution" title="An atom nothing holds forgets what you wrote">

Written outside a component, an atom that nothing reads is disposed once the current task ends. An effect that sets an atom, waits, and reads it again gets the atom's starting value back. Hold the atom for the effect's scope with `yield* Atom.mount(atom)`, and wrap the effect in `Effect.scoped`. See [Held atoms](/lifetimes#held-atoms).

</Aside>
