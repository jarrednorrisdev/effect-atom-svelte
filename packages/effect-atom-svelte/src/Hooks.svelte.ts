/**
 * Hooks that read, write and await atoms from Svelte 5 components.
 *
 * @since 0.1.0
 */
import { Cause, Effect, Exit } from "effect";
import type { Schema } from "effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import type { AtomRef } from "effect/reactivity";
import { BROWSER, DEV } from "esm-env";
import { getAbortSignal, hydratable, untrack } from "svelte";
import { createSubscriber } from "svelte/reactivity";

import type * as Form from "./Form.ts";
import { awaitWrite } from "./internal/awaitWrite.ts";
import { queuedByBoundary } from "./internal/boundaries.ts";
import { onDispose } from "./internal/disposal.ts";
import { engineOf, initialGetter } from "./internal/form/engineOf.ts";
import {
  decodeSeed,
  encodeSeed,
  isWaiting,
  noSeed,
  revalidatesOnHydrate,
} from "./internal/hydration.ts";
import { isRemoteQueryAtom } from "./internal/remoteQueries.ts";
import { onRenderEnd } from "./internal/renderEnd.ts";
import { reportReads } from "./internal/scope.svelte.ts";
import type { ReadKind } from "./internal/scope.svelte.ts";
import { onTeardown } from "./internal/teardown.svelte.ts";
import { troubleshooting } from "./internal/troubleshooting.ts";
import { getRegistry } from "./RegistryContext.ts";

/**
 * An atom, or a getter so the hook follows the atom when reactive state picks a different one.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export type AtomInput<A> = A | (() => A);

/**
 * A reactive read-only value. Read `.current` in markup, `$derived` or `$effect` to track it.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface AtomValue<A> {
  readonly current: A;
}

/**
 * A reactive value that can also be assigned, so `bind:value={state.current}` works.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface AtomState<R, W = R> {
  // oxlint-disable-next-line typescript/related-getter-setter-pairs -- reads a result and writes a value: an async atom reads an AsyncResult and is written its input
  get current(): R;
  set current(value: W);
}

/**
 * How a setter from `useAtomSet` reports back: not at all, with the result, or with the `Exit`.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export type WriteMode = "value" | "promise" | "promiseExit";

/**
 * Options for a promise-mode setter call.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface WriteOptions {
  readonly signal?: AbortSignal | undefined;
}

const isGetter = <A>(input: AtomInput<A>): input is () => A =>
  typeof input === "function" && !Atom.isAtom(input);

const toGetter = <A>(input: AtomInput<A>): (() => A) =>
  isGetter(input) ? input : () => input;

// The registry notifies subscribers synchronously while it computes an atom, and Svelte throws
// state_unsafe_mutation if state changes while a template or $derived is evaluating. Reads are
// counted, and a notification raised during one is delivered on a microtask instead. Outside a
// read, notifications stay synchronous so writes from event handlers update in the same tick.
// useAtomSubscribe keeps its own order on top of this (see orderedDelivery).
let activeReads = 0;

const afterReads = (update: () => void): void => {
  if (activeReads > 0) {
    queueMicrotask(update);
  } else {
    update();
  }
};

const notifyAfterReads = (update: () => void) => () => {
  afterReads(update);
};

const duringRead = <A>(f: () => A): A => {
  activeReads += 1;
  try {
    return f();
  } finally {
    activeReads -= 1;
  }
};

/** Holds read and write closures; a class so `.current` is a real accessor `bind:` can use. */
class AtomCell<R, W> {
  readonly #read: () => R;
  readonly #write: (value: W) => void;

  constructor(read: () => R, write: (value: W) => void) {
    this.#read = read;
    this.#write = write;
  }

  // oxlint-disable-next-line typescript/related-getter-setter-pairs -- implements AtomState, whose read and write types differ
  get current(): R {
    return this.#read();
  }

  set current(value: W) {
    this.#write(value);
  }
}

const readOnly = (): never => {
  throw new Error(
    `This atom value is read-only: useAtomValue, useAtomResult and useAtomSuspense only read, as does useAtomRef for a ref without set, such as one from map. Write an atom with useAtom or useAtomSet, and a writable ref by assigning useAtomRef's current. ${troubleshooting("this-atom-value-is-read-only")}`
  );
};

const valueOrThrow = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  throw Cause.squash(exit.cause);
};

/**
 * Whether a result is `Initial` with nothing running to settle it, as an `Atom.fn` nothing has
 * called. On the server nothing will start it during the render, so waiting would hang it.
 */
const notStarted = (
  result: AsyncResult.AsyncResult<unknown, unknown>
): boolean => result._tag === "Initial" && !result.waiting;

/**
 * Whether the atom has a `withServerValue` override. The server reads that instead and never
 * computes the atom, as its real read is often browser-only.
 */
const hasServerValue = (atom: Atom.Atom<unknown>): boolean =>
  Atom.ServerValueTypeId in atom;

/** The parts of the registry implementation's nodes the hooks use beyond Effect's `Node`. */
interface RegistryNode<A> extends AtomRegistry.Node<A> {
  /** Whether the node holds an initial value its first build will keep. */
  preserveInitialValueOnBuild: boolean;
  readonly _value: A;
  readonly setValue: (value: A) => void;
  readonly failed: boolean;
  /** The interface's, with the option `AtomRegistry.make`'s `initialValues` pass it (Effect 4.1). */
  readonly setInitialValue: (value: A, skipInitialRun?: boolean) => void;
}

/** The atom's node, created if the registry has none yet. */
const nodeOf = <A>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<A>
): RegistryNode<A> =>
  // SAFETY: ensureNode returns the implementation's node (Effect 4.2.1), which has
  // preserveInitialValueOnBuild, _value, setValue and failed (set while a first build has thrown)
  // beside the Node interface, and a setInitialValue that also takes skipInitialRun;
  // @effect/atom-react calls its setValue the same way.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- those members are on the implementation only, which Effect doesn't export
  registry.ensureNode(atom) as RegistryNode<A>;

/** The atom that holds a value given to `atom`: a wrapper such as `withRefresh` passes it on. */
const initialValueTarget = <A>(atom: Atom.Atom<A>): Atom.Atom<A> => {
  let target = atom;
  while (target.initialValueTarget) {
    target = target.initialValueTarget;
  }
  return target;
};

/**
 * The atom whose serialization key carries `atom`'s result between server and browser: `atom`
 * itself, or the source of a wrapper that passes its value on, as `Atom.swr` does. `AtomRpc` and
 * `AtomHttpApi` build a query with a `serializationKey` and a `staleTime` that way: the wrapper
 * isn't serializable, its source is.
 */
const serializableOf = <A>(
  atom: Atom.Atom<A>
): (Atom.Atom<A> & Atom.Serializable<Schema.Constraint>) | undefined => {
  let current: Atom.Atom<A> | undefined = atom;
  while (current) {
    if (Atom.isSerializable(current)) {
      return current;
    }
    current = current.initialValueTarget;
  }
  return undefined;
};

/**
 * Keeps an atom's node in the registry without computing it, as a mount would but without the read.
 * The registry sweeps a node without listeners, so a listener holds it; letting go schedules the
 * sweep, as an unsubscribe does. Each hold has its own listener: the node keeps its listeners in a
 * set, so holds sharing one would all end with the first to let go.
 */
const holdNode = (
  registry: AtomRegistry.AtomRegistry,
  node: AtomRegistry.Node<unknown>
): (() => void) => {
  const unsubscribe = node.subscribe(() => {
    // Only there to hold the node.
  });
  return () => {
    unsubscribe();
    if (node.canBeRemoved) {
      registry.scheduleNodeRemoval(node);
    }
  };
};

/**
 * Lets a node that has taken a value since it was given an initial one compute as usual again.
 * Effect's `setValue` (4.0.1) leaves the mark that tells a node's next build to keep its initial
 * value, so a node given a seed or a `HydrationBoundary` value over one would keep that through its
 * next build, a refresh's, and drop the build's result. Call it once the node holds a value of its
 * own: after `setValue`, or after subscribing, which builds a node still waiting for its first build
 * (using the mark up) and, as a lookup, applies a value a `HydrationBoundary` queued. Only a valid
 * node loses the mark: a stale one still keeps its initial value through its first build. The atoms
 * a wrapper such as `withRefresh` passes an initial value to are cleared too, as subscribing to the
 * wrapper builds them.
 */
const dropInitialValueMark = (
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<unknown>
): void => {
  let current: Atom.Atom<unknown> | undefined = atom;
  while (current) {
    const node = nodeOf(registry, current);
    if (node.currentState() === "valid") {
      node.preserveInitialValueOnBuild = false;
    }
    current = current.initialValueTarget;
  }
};

/** Whether a hook stops waiting at a result: it has left `Initial`, and isn't refreshing if asked. */
const settles = (
  result: AsyncResult.AsyncResult<unknown, unknown>,
  suspendOnWaiting: boolean
): boolean =>
  result._tag !== "Initial" && !(suspendOnWaiting && result.waiting);

/**
 * Whether the atom's own node holds a value a `HydrationBoundary` brought that the server builds
 * and waits for rather than rendering. Since Effect 4.1, a value a boundary queued for the atom's
 * own node is applied as an initial value, as it always was for a wrapper's source. A settled one
 * is rendered as is, like any initial value: building the node would run the effect again, after
 * `load` ran it (#103). An `Initial` isn't: the hooks wait for it, as they did when Effect applied
 * it as the node's value (4.0), since it may be promise-encoded, with a result that lands during
 * the render. Nor, for a reader with `suspendOnWaiting`, is a `Success` still waiting, as `load`
 * sends for a running stream: that reader asked to wait for the refresh, so the stream runs again.
 */
const boundaryWaitedFor = (
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<unknown>,
  value: unknown,
  suspendOnWaiting: boolean
): boolean =>
  Atom.isSerializable(atom) &&
  queuedByBoundary(registry, atom[Atom.SerializableTypeId].key) &&
  AsyncResult.isAsyncResult(value) &&
  !settles(value, suspendOnWaiting);

/**
 * On the server, the node holding an initial value for an atom, from `useAtomInitialValues` or a
 * `HydrationBoundary`: its own, or its source's for a wrapper such as `withRefresh`, which passes
 * the value on and reads as its source. The server renders that value: mounting, reading or waiting
 * for the atom would build it, and a build runs the atom's read, the source's included, even when it
 * keeps the value. That read may be browser-only or start a request the value was there to save.
 * `suspendOnWaiting` is the reader's option: with it, a boundary's waiting value is waited for.
 *
 * For a wrapper, this assumes it reads as its source, as every wrapper Effect makes with
 * `initialValueTarget` does. A user's `Atom.transform` given `initialValueTarget` that changes the
 * value would render its source's value on the server, where Effect computes the transform.
 */
const initialNodeOnServer = <A>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<A>,
  suspendOnWaiting = false
): RegistryNode<A> | undefined => {
  if (BROWSER) {
    return undefined;
  }
  const target = initialValueTarget(atom);
  const node = nodeOf(registry, target);
  if (!node.preserveInitialValueOnBuild) {
    return undefined;
  }
  return target === atom &&
    boundaryWaitedFor(registry, atom, node._value, suspendOnWaiting)
    ? undefined
    : node;
};

/** Whether, on the server, an atom renders an initial value (see `initialNodeOnServer`). */
const initialOnServer = (
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<unknown>,
  suspendOnWaiting = false
): boolean =>
  initialNodeOnServer(registry, atom, suspendOnWaiting) !== undefined;

/** Keeps an atom for the server render: a node with an initial value is held, not mounted. */
const serverMount = (
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<unknown>
): (() => void) => {
  const node = initialNodeOnServer(registry, atom);
  return node ? holdNode(registry, node) : registry.mount(atom);
};

/** Reads an atom without building it on the server while it renders an initial value. */
const serverGet = <A>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<A>
): A => {
  const node = initialNodeOnServer(registry, atom);
  return node ? node._value : registry.get(atom);
};

const awaitResult = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  options?: { readonly suspendOnWaiting?: boolean | undefined },
  signal?: AbortSignal
): Promise<Exit.Exit<A, E>> =>
  Effect.runPromiseExit(AtomRegistry.getResult(registry, atom, options), {
    signal,
  });

/**
 * Waits for an async atom to settle, as `awaitResult` does, but resolves with the atom's own result
 * rather than an `Exit` rebuilt from it, which would drop a `Failure`'s `previousSuccess`.
 * Interrupted, with a failed `Exit`, once `signal` aborts.
 */
const awaitSettled = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  options: { readonly suspendOnWaiting?: boolean | undefined },
  signal: AbortSignal
): Promise<Exit.Exit<AsyncResult.AsyncResult<A, E>>> => {
  const suspendOnWaiting = options.suspendOnWaiting ?? false;
  return Effect.runPromiseExit(
    Effect.callback<AsyncResult.AsyncResult<A, E>>((resume) => {
      const current = registry.get(atom);
      if (settles(current, suspendOnWaiting)) {
        resume(Effect.succeed(current));
        return;
      }
      const cancel = registry.subscribe(atom, (value) => {
        if (settles(value, suspendOnWaiting)) {
          resume(Effect.succeed(value));
          cancel();
        }
      });
      return Effect.sync(cancel);
    }),
    { signal }
  );
};

/** A subscription a reader holds on after switching away from its atom. */
interface KeptSubscription<A> {
  readonly atom: Atom.Atom<A>;
  readonly cancel: () => void;
}

// On the server, per registry, how many renders' seeds carry each key, until those renders end.
const seededKeys = new WeakMap<
  AtomRegistry.AtomRegistry,
  Map<string, number>
>();

/** Whether a render using the registry sends the key's result to the browser with a seed. */
const seededOnServer = (
  registry: AtomRegistry.AtomRegistry,
  key: string
): boolean => (seededKeys.get(registry)?.get(key) ?? 0) > 0;

/** Counts the key as seeded until the render ends. */
const countSeeded = (
  registry: AtomRegistry.AtomRegistry,
  key: string
): void => {
  let keys = seededKeys.get(registry);
  if (!keys) {
    keys = new Map();
    seededKeys.set(registry, keys);
  }
  keys.set(key, (keys.get(key) ?? 0) + 1);
  onRenderEnd(() => {
    const count = (keys.get(key) ?? 1) - 1;
    if (count > 0) {
      keys.set(key, count);
    } else {
      keys.delete(key);
    }
  });
};

// The keys of the atoms useAtomValue has warned about, so the server warns once per key, not per
// request.
const warnedUnsent = new Set<string>();

/** The hooks that read an atom plainly, without sending its result to the browser. */
type PlainRead = "useAtomValue" | "useAtom";

const warnedRemoteQuery = new WeakSet<Atom.Atom<unknown>>();

/**
 * In development, warns once per atom that a plain read on the server met a remoteQueryAtom still
 * waiting for its query. SvelteKit sends the query's result with the page anyway, so the browser
 * starts from the value while the server's HTML shows the loading state.
 */
const warnRemoteQueryRead = (
  atom: Atom.Atom<unknown>,
  value: unknown,
  hook: PlainRead
): void => {
  if (
    !AsyncResult.isAsyncResult(value) ||
    !value.waiting ||
    warnedRemoteQuery.has(atom)
  ) {
    return;
  }
  warnedRemoteQuery.add(atom);
  console.warn(
    `effect-atom-svelte: ${hook} read a remoteQueryAtom on the server before its query returned, so the server's HTML shows it loading while the browser starts from SvelteKit's result. Read it with await useAtomResult or useAtomSuspense, so the render waits for the query. ${troubleshooting("read-a-remotequeryatom-on-the-server-before-its-query-returned")}`
  );
};

/**
 * In development, warns once per key that a plain read on the server met a serializable async atom
 * still running: only useAtomResult and useAtomSuspense send an atom's result to the browser, so
 * the browser runs it again, and the page can show a loading state over what the server rendered.
 * Not for a key the page sends anyway, with a seed or a HydrationBoundary's value, nor for a result
 * nothing is computing, such as an Atom.fn nobody called or a value written to the atom.
 */
const warnUnsent = (
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<unknown>,
  value: unknown,
  hook: PlainRead
): void => {
  if (DEV && isRemoteQueryAtom(atom)) {
    warnRemoteQueryRead(atom, value, hook);
    return;
  }
  const source = DEV ? serializableOf(atom) : undefined;
  if (!(source && AsyncResult.isAsyncResult(value)) || !value.waiting) {
    return;
  }
  const { key } = source[Atom.SerializableTypeId];
  if (
    warnedUnsent.has(key) ||
    queuedByBoundary(registry, key) ||
    seededOnServer(registry, key)
  ) {
    return;
  }
  warnedUnsent.add(key);
  console.warn(
    `effect-atom-svelte: ${hook} read the serializable atom "${key}" on the server while it was still running, but only useAtomResult and useAtomSuspense send an atom's result to the browser, so it runs again there. Read it with one of them. ${troubleshooting("only-useatomresult-and-useatomsuspense-send-an-atoms-result-to-the-browser")}`
  );
};

/**
 * Reads the getter's atom and follows it. `plainRead` names the plain read, `useAtomValue` or
 * `useAtom`, for `warnUnsent`; the async hooks send their atom's result themselves.
 */
const subscribedReader = <A>(
  registry: AtomRegistry.AtomRegistry,
  getAtom: () => Atom.Atom<A>,
  plainRead?: PlainRead
): (() => A) => {
  if (!BROWSER) {
    // Nothing subscribes during SSR, so without a mount the registry would sweep the node while the
    // render awaits, losing initial values and refetching async atoms. Mounting at setup, before any
    // await, keeps it for the request. The mounts are released when the server render ends,
    // because a registry passed in by the caller outlives the request (JND-17).
    // An atom with a withServerValue override is never computed on the server, so it is not mounted:
    // mounting would run its real read, which is often browser-only. One with an initial value, from
    // useAtomInitialValues or a HydrationBoundary, is held and read without building it (see
    // initialNodeOnServer).
    // Once the render has ended, a read that switches atoms, as from a reader kept past the render,
    // takes no mount: nothing would release it.
    let ended = false;
    const releases: (() => void)[] = [];
    onRenderEnd(() => {
      ended = true;
      for (const release of releases) {
        release();
      }
    });
    const mount = (atom: Atom.Atom<A>) => {
      if (!ended && !hasServerValue(atom)) {
        releases.push(serverMount(registry, atom));
      }
      return atom;
    };
    let mounted = mount(getAtom());
    return () => {
      const atom = getAtom();
      if (atom !== mounted) {
        mounted = mount(atom);
      }
      if (hasServerValue(atom)) {
        return Atom.getServerValue(atom, registry);
      }
      // An initial value is what the browser starts from too.
      if (initialOnServer(registry, atom)) {
        return serverGet(registry, atom);
      }
      const value = registry.get(atom);
      if (plainRead) {
        warnUnsent(registry, atom, value, plainRead);
      }
      return value;
    };
  }
  reportReads(registry, getAtom, "read");
  // The atom is picked on every read, not held in a $derived. In async mode Svelte renders a batch
  // with other pending batches' changes rolled back, deriveds included, but registry reads always
  // see the latest state; a derived atom could then pair an old atom with new state, and that
  // render could commit last and stick (JND-23). One subscription follows whichever atom was read.
  let atom: Atom.Atom<A> | undefined;
  let notify: (() => void) | undefined;
  let cancel: (() => void) | undefined;
  // The atom the last commit picked. When a read switches away from it, its subscription is kept
  // until a commit picks another: a render with the switch rolled back reads it again, and a
  // released atom would compute again (JND-35). Atoms no commit picked are released at once, so an
  // abandoned pending atom is still interrupted (JND-16).
  let committed: Atom.Atom<A> | undefined;
  let kept: KeptSubscription<A> | undefined;
  const releaseKept = () => {
    kept?.cancel();
    kept = undefined;
  };
  // The atom this reader's own registry.get is reading. A subscribed node is rebuilt as soon as it
  // goes stale, so the read builds it only the first time, and that build announces the very value
  // the read returns, so it is dropped: it could only re-render a read that already has the value.
  // Before mount, delivered on a microtask it started a Svelte batch that, when the first render ran
  // after an await in markup (a HydrationBoundary awaiting its state), committed before hydration's
  // own and made Svelte's dev build throw "Batch has scheduled effects" (JND-95). After mount, a
  // getter switched to an atom not built yet ran a transform twice, made a new object for an
  // unchanged value, and re-ran an $effect that first read the atom. Only the build's own
  // announcement is dropped: a value set during a registry batch is announced at commit, after
  // `reading` is reset, and later changes arrive as usual. A getter switched in onMount once
  // depended on that update, by accident (JND-98, fixed in the effect below). After mount, only a
  // first build is dropped: a stale node the read rebuilds, as after a failed rebuild, announces a
  // value the reader's other reads haven't seen.
  let mounted = false;
  let reading: Atom.Atom<A> | undefined;
  const listen = (current: Atom.Atom<A>, update: () => void) => {
    const unsubscribe = registry.subscribe(current, () => {
      if (reading !== current) {
        update();
      }
    });
    dropInitialValueMark(registry, current);
    return unsubscribe;
  };
  const follow = (current: Atom.Atom<A>) => {
    if (kept?.atom === current) {
      const { cancel: keptCancel } = kept;
      kept = undefined;
      return keptCancel;
    }
    return notify ? listen(current, notify) : undefined;
  };
  $effect(() => {
    mounted = true;
    committed = getAtom();
    if (kept && kept.atom !== committed) {
      releaseKept();
    }
    // A render with the switch rolled back can read the old atom after the render that commits, so
    // the subscription may follow an atom the commit did not pick. It moves to the committed atom,
    // or that atom's later changes, a refresh's result or failure included, would not reach the
    // page (JND-93).
    // The atom it leaves is kept, not released: this effect can run before the switch it reads has
    // committed. A getter switched in onMount is read here in the same flush, while Svelte's batch
    // for the switch is still pending, and the renders with that batch rolled back read the old
    // atom. Released here, the registry could sweep it before they do, and they would compute it
    // again (JND-98). A later run that commits another atom releases it.
    if (atom !== undefined && atom !== committed) {
      const previous = atom;
      const previousCancel = cancel;
      // Subscribing can throw, as it rebuilds a stale atom; nothing moves until it has succeeded.
      const next = follow(committed);
      atom = committed;
      cancel = next;
      if (previousCancel) {
        releaseKept();
        kept = { atom: previous, cancel: previousCancel };
      }
    }
  });
  const subscribe = createSubscriber((update) => {
    notify = notifyAfterReads(update);
    cancel = atom ? follow(atom) : undefined;
    return () => {
      cancel?.();
      cancel = undefined;
      releaseKept();
      notify = undefined;
    };
  });
  return () =>
    duringRead(() => {
      const current = getAtom();
      if (current !== atom) {
        const previous = atom;
        const previousCancel = cancel;
        // As in the effect: a throwing subscribe leaves the reader on its old atom, to try again.
        const next = follow(current);
        atom = current;
        cancel = next;
        if (
          previous === committed &&
          previous !== undefined &&
          previousCancel
        ) {
          releaseKept();
          kept = { atom: previous, cancel: previousCancel };
        } else {
          previousCancel?.();
        }
      }
      subscribe();
      const outer = reading;
      if (!mounted) {
        reading = current;
      }
      try {
        // After mount, only a first build is dropped: a stale node rebuilt here, as after a failed
        // rebuild, announces a change other reads of this reader have not seen. A node whose first
        // build failed is still uninitialized, but the page has shown that failure, so it counts too.
        const node = nodeOf(registry, current);
        if (node.currentState() === "uninitialized" && !node.failed) {
          reading = current;
        }
        return registry.get(current);
      } finally {
        reading = outer;
      }
    });
};

/**
 * Reads an atom, optionally through a transform. The hook
 * [holds](https://atom.jarrednorris.dev/lifetimes#held-atoms) the atom while something reactive
 * reads `.current`, and lets it go when nothing does. The transform runs again only when the atom,
 * or state the transform reads, changes, so a transform that builds an object returns the same
 * object until then. A read outside a reactive context, such as in an event handler, runs it again.
 *
 * **Example** (Reading an atom through a transform)
 *
 * ```ts
 * import { useAtomValue } from "effect-atom-svelte";
 * import { countAtom } from "./atoms.ts";
 *
 * const doubled = useAtomValue(countAtom, (count) => count * 2);
 * // In the markup: {doubled.current}
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export function useAtomValue<A>(input: AtomInput<Atom.Atom<A>>): AtomValue<A>;
export function useAtomValue<A, B>(
  input: AtomInput<Atom.Atom<A>>,
  f: (value: A) => B
): AtomValue<B>;
export function useAtomValue<A, B>(
  input: AtomInput<Atom.Atom<A>>,
  f?: (value: A) => B
): AtomValue<A | B> {
  const read = subscribedReader(getRegistry(), toGetter(input), "useAtomValue");
  if (!f) {
    return new AtomCell<A, never>(read, readOnly);
  }
  // A derived keeps the transform's result, and its identity, until the atom or state the transform
  // reads changes. Outside a reactive context nothing subscribes, so the derived would not hear the
  // atom change: such a read runs the transform again (JND-25).
  const mapped = $derived(f(read()));
  return new AtomCell<B, never>(
    () => ($effect.tracking() ? mapped : f(read())),
    readOnly
  );
}

/**
 * Reads and writes a writable atom through `.current`, so `bind:value={state.current}` works.
 *
 * **Example** (Binding an input to an atom)
 *
 * ```ts
 * import { useAtom } from "effect-atom-svelte";
 * import { nameAtom } from "./atoms.ts";
 *
 * const name = useAtom(nameAtom);
 * // In the markup: <input bind:value={name.current} />
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export const useAtom = <R, W>(
  input: AtomInput<Atom.Writable<R, W>>
): AtomState<R, W> => {
  const registry = getRegistry();
  const getAtom = toGetter(input);
  return new AtomCell<R, W>(
    subscribedReader(registry, getAtom, "useAtom"),
    (value) => {
      registry.set(getAtom(), value);
    }
  );
};

/** useAtomMount, telling an inspector scope why the atom is held: `useAtomSet` holds it to write. */
const mountWhileAlive = (
  input: AtomInput<Atom.Atom<unknown>>,
  kind: ReadKind
): void => {
  const registry = getRegistry();
  const getAtom = toGetter(input);
  reportReads(registry, getAtom, kind);
  $effect(() => {
    const atom = getAtom();
    const release = registry.mount(atom);
    dropInitialValueMark(registry, atom);
    return release;
  });
};

/**
 * [Holds](https://atom.jarrednorris.dev/lifetimes#held-atoms) an atom while the component lives,
 * even when no component reads it. Use it in a component that outlives the readers, such as a
 * layout, so the atom keeps its value while they come and go. Holding an atom that hasn't been
 * computed also computes it.
 *
 * **Example** (Keeping a connection open while a component lives)
 *
 * ```ts
 * import { useAtomMount } from "effect-atom-svelte";
 * import { socketAtom } from "./atoms.ts";
 *
 * // Not disposed while this component lives, even though nothing reads it.
 * useAtomMount(socketAtom);
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export const useAtomMount = (input: AtomInput<Atom.Atom<unknown>>): void => {
  mountWhileAlive(input, "mount");
};
/**
 * Returns a setter. The hook [holds](https://atom.jarrednorris.dev/lifetimes#held-atoms) the atom
 * while the component lives, so an `Atom.fn` keeps its state between calls and is not disposed
 * between set and read.
 *
 * In `value` mode a function passed to the setter is an updater, called with the current value. To
 * store a function in an atom, wrap it: `set(() => handler)`.
 *
 * In `promise` and `promiseExit` modes the setter returns a promise that settles with the atom's
 * next settled result:
 *
 * - **After the component is destroyed.** The wait holds the atom, so a call still in flight keeps
 *   running until it settles, unless the `RegistryProvider` that created the registry is destroyed:
 *   that interrupts the call and settles it as interrupted.
 * - **`signal`.** Aborting `signal` settles the promise as interrupted; a signal that is already
 *   aborted settles without writing, as `fetch` does. The call itself runs on while something holds
 *   the atom; write `Atom.Interrupt` to stop it. Neither `Atom.Interrupt` nor `Atom.Reset` stops a
 *   `concurrent` `Atom.fn`'s calls: they run until it is disposed, and a later call waits on them
 *   too.
 * - **Shared result.** Calls on one `Atom.fn` share its single result. By default a new call
 *   interrupts the one in flight, and every pending call settles with the newest call's result. With
 *   `concurrent: true`, calls run together and settle with the oldest running call's success once
 *   all have finished, or with the first failure at once.
 * - **A write that throws.** As an `Atom.fn` that throws before returning its Effect does, it
 *   settles the call as that defect: `promiseExit` resolves with `Exit.die`, `promise` rejects with
 *   the error.
 * - **`Atom.Reset`.** It has no result to wait for, so these modes leave it out of their types and
 *   reject it; reset with a `value` mode setter. A reset written while a promise-mode call is pending
 *   settles that promise as interrupted.
 *
 * **Example** (Updating an atom from its current value)
 *
 * ```ts
 * import { useAtomSet } from "effect-atom-svelte";
 * import { countAtom } from "./atoms.ts";
 *
 * const setCount = useAtomSet(countAtom);
 * // In the markup: <button onclick={() => setCount((n) => n + 1)}>+</button>
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export function useAtomSet<R, W>(
  input: AtomInput<Atom.Writable<R, W>>,
  options?: { readonly mode?: "value" | undefined }
): (value: W | ((current: R) => W)) => void;
export function useAtomSet<A, E, W>(
  input: AtomInput<Atom.Writable<AsyncResult.AsyncResult<A, E>, W>>,
  options: { readonly mode: "promise" }
): (value: Exclude<W, Atom.Reset>, options?: WriteOptions) => Promise<A>;
export function useAtomSet<A, E, W>(
  input: AtomInput<Atom.Writable<AsyncResult.AsyncResult<A, E>, W>>,
  options: { readonly mode: "promiseExit" }
): (
  value: Exclude<W, Atom.Reset>,
  options?: WriteOptions
) => Promise<Exit.Exit<A, E>>;
export function useAtomSet<A, E, W>(
  input: AtomInput<Atom.Writable<AsyncResult.AsyncResult<A, E>, W>>,
  options?: { readonly mode?: WriteMode | undefined }
): (
  value: W,
  options?: WriteOptions
) => undefined | Promise<A> | Promise<Exit.Exit<A, E>>;
export function useAtomSet(
  input: AtomInput<Atom.Writable<unknown, unknown>>,
  options?: { readonly mode?: WriteMode | undefined }
) {
  const registry = getRegistry();
  const getAtom = toGetter(input);
  mountWhileAlive(getAtom, "write");
  const mode = options?.mode ?? "value";

  if (mode === "value") {
    return (value: unknown) => {
      const atom = getAtom();
      if (typeof value !== "function") {
        registry.set(atom, value);
        return;
      }
      // SAFETY: the overloads type a function value as an update from the current value.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a typeof check can't recover the function's signature
      const updateFrom = value as (current: unknown) => unknown;
      registry.set(atom, updateFrom(registry.get(atom)));
    };
  }
  const settle = (exit: Exit.Exit<unknown, unknown>) =>
    mode === "promiseExit" ? exit : valueOrThrow(exit);
  return async (value: unknown, writeOptions?: WriteOptions) => {
    if (value === Atom.Reset) {
      // Excluded by the types: a reset result is Initial, which never settles, so the wait would
      // never end.
      throw new TypeError(
        `useAtomSet's ${mode} mode cannot wait for Atom.Reset; reset with a value mode setter. ${troubleshooting("cannot-wait-for-atomreset")}`
      );
    }
    // SAFETY: the overloads offer the promise modes only for an atom that holds an AsyncResult.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the implementation signature can't carry the overloads' atom type
    const atom = getAtom() as Atom.Writable<
      AsyncResult.AsyncResult<unknown, unknown>,
      unknown
    >;
    // An already aborted signal settles as interrupted without writing, as fetch does (JND-25). It
    // skips the wait too: Effect checks the signal only after a first run, which would return a
    // result the atom already holds from an earlier call.
    let exit: Exit.Exit<unknown, unknown>;
    if (writeOptions?.signal?.aborted === true) {
      exit = Exit.interrupt();
    } else {
      // oxlint-disable-next-line effecttsgo/global-date -- compared with an AsyncResult's timestamp, which Effect takes from Date.now
      const start = Date.now();
      try {
        registry.set(atom, value);
      } catch (error) {
        // As an Atom.fn that throws before returning its Effect does: a defect, so promiseExit mode
        // still resolves, with it.
        return settle(Exit.die(error));
      }
      // A provider disposing of its registry ends the call without a last result, so the wait ends
      // there too, as interrupted.
      const controller = new AbortController();
      const abort = () => {
        controller.abort();
      };
      writeOptions?.signal?.addEventListener("abort", abort, { once: true });
      const cancel = onDispose(registry, abort);
      try {
        exit = await awaitWrite(registry, atom, start, controller.signal);
      } finally {
        cancel();
        writeOptions?.signal?.removeEventListener("abort", abort);
      }
    }
    return settle(exit);
  };
}

/**
 * Returns a function that runs the atom again. It also
 * [holds](https://atom.jarrednorris.dev/lifetimes#held-atoms) the atom while the component lives,
 * so the refreshed result is kept even when nothing on screen reads it.
 *
 * **Example** (Running an atom again on click)
 *
 * ```ts
 * import { useAtomRefresh } from "effect-atom-svelte";
 * import { dieAtom } from "./atoms.ts";
 *
 * const roll = useAtomRefresh(dieAtom);
 * // In the markup: <button onclick={roll}>Roll</button>
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export const useAtomRefresh = (
  input: AtomInput<Atom.Atom<unknown>>
): (() => void) => {
  const registry = getRegistry();
  const getAtom = toGetter(input);
  useAtomMount(getAtom);
  return () => {
    registry.refresh(getAtom());
  };
};

/**
 * Delivers each value to `f` as afterReads would, but in order and only while subscribed. Once a
 * change raised during a read is deferred, later changes queue behind it, so `f` never hears an
 * older value after a newer one; whatever is still queued when the subscription ends is dropped.
 */
const orderedDelivery = <A>(
  f: (value: A) => void
): ((value: A) => void) & { readonly stop: () => void } => {
  let live = true;
  let flushing = false;
  // Boxed, so an empty queue is told apart from a queued undefined.
  const queue: { readonly value: A }[] = [];
  // Stopping empties the queue, which ends a flush in progress.
  const flush = () => {
    try {
      for (let next = queue.shift(); next; next = queue.shift()) {
        f(next.value);
      }
    } finally {
      // Still queued only if `f` threw: the rest goes out on the next microtask.
      flushing = queue.length > 0;
      if (flushing) {
        queueMicrotask(flush);
      }
    }
  };
  const deliver = (value: A) => {
    if (!live) {
      return;
    }
    if (flushing || activeReads > 0) {
      queue.push({ value });
      if (!flushing) {
        flushing = true;
        queueMicrotask(flush);
      }
    } else {
      f(value);
    }
  };
  return Object.assign(deliver, {
    stop: () => {
      live = false;
      queue.length = 0;
    },
  });
};

/**
 * Calls `f` on every change while the component lives, and with the current value first when
 * `immediate` is set. The hook [holds](https://atom.jarrednorris.dev/lifetimes#held-atoms) the atom
 * and computes it once the component mounts, never on the server, so a derived or effect atom that
 * nothing else reads still runs and reports its changes.
 *
 * A change raised while another component is reading an atom reaches `f` on a microtask, so `f` can
 * write `$state` (Svelte forbids that during a read). Changes after it wait their turn, so `f` sees
 * every change in order; any other change reaches it synchronously. Nothing reaches `f` once the
 * component is destroyed, not even a change still waiting for its microtask.
 *
 * If the atom's first computation throws, the error is left to the atom's readers and `f` hears the
 * atom once it recovers; with `immediate`, it throws in the component, as there is no value to call
 * `f` with.
 *
 * **Example** (Saving every change)
 *
 * ```ts
 * import { useAtomSubscribe } from "effect-atom-svelte";
 * import { draftAtom } from "./atoms.ts";
 *
 * useAtomSubscribe(draftAtom, (draft) => localStorage.setItem("draft", draft));
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export const useAtomSubscribe = <A>(
  input: AtomInput<Atom.Atom<A>>,
  f: (value: A) => void,
  options?: { readonly immediate?: boolean | undefined }
): void => {
  const registry = getRegistry();
  const getAtom = toGetter(input);
  reportReads(registry, getAtom, "subscribe");
  // The effect follows the atom, not what the getter reads: a getter that runs again and returns
  // the same atom must not call `immediate` again, nor drop a change still waiting for delivery.
  const current = $derived(getAtom());
  $effect(() => {
    const atom = current;
    // `immediate` calls `f` now, inside this effect; what `f` reads must not re-run it.
    return untrack(() => {
      if (options?.immediate === true) {
        f(duringRead(() => registry.get(atom)));
      }
      const deliver = orderedDelivery(f);
      // Since Effect 4.1, registry.subscribe computes an atom nothing has read yet, so an atom
      // nothing else reads still runs and a derived atom hears its sources. A first computation
      // that throws is left for the atom's readers to report, and `f` hears the atom once it
      // recovers. It counts as a read, so a change the computation raises waits for its microtask.
      const cancel = duringRead(() => registry.subscribe(atom, deliver));
      dropInitialValueMark(registry, atom);
      return () => {
        deliver.stop();
        cancel();
      };
    });
  });
};

/**
 * Gives an atom a value without computing it. The public registry can only queue a value for an
 * atom's next read; this sets it on the node now, which is valid, so nothing reads it again.
 */
const setNodeValue = (
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<unknown>,
  value: unknown
): void => {
  nodeOf(registry, atom).setValue(value);
  dropInitialValueMark(registry, atom);
};

// The nodes given a value by useAtomInitialValues. A node belongs to one registry, and a node the
// registry sweeps is gone from here too, so the next component to start it gives it the value again.
const initialValuesApplied = new WeakSet<AtomRegistry.Node<unknown>>();

// On the server, how many renders hold each applied node. The value applies again only once none
// does, so a request ending doesn't let a request starting overwrite the value another still renders.
const serverHolders = new WeakMap<AtomRegistry.Node<unknown>, number>();

/**
 * Sets starting values from a component, as `AtomRegistry.make({ initialValues })` would.
 *
 * - **Once while the atom is held.** Each atom takes the first value a component gives it. Another
 *   call while something still holds the atom, as from a component mounting again or a second
 *   component with its own value, doesn't set it again; once the atom has been disposed, the next
 *   component to start it sets it again. An atom already in use without a value, read by another
 *   component, is set to it, as `@effect/atom-react` does.
 * - **Held while the component lives.** The hook
 *   [holds](https://atom.jarrednorris.dev/lifetimes#held-atoms) its atoms without computing them:
 *   the first component to read an atom computes it, starting from the value, so a value set in a
 *   layout is still there when a page reads it later.
 * - **Once per render on the server.** Each server render sets its values again and renders them
 *   without running the atom, so an atom that can only compute in the browser can start from a
 *   value on the server. Renders at the same time on a shared registry share the value the first
 *   one applied, until the last of them ends.
 * - **Wrapped and derived atoms.** A wrapper such as `Atom.withRefresh`, `Atom.swr` or
 *   `Atom.debounce` passes the value to its source. The atom starts from the value and still reads
 *   its sources, so a derived atom computes again when one of them changes.
 * - **Effect and stream atoms.** In the browser, an atom that runs an effect or a stream still runs
 *   it when it is first read, as with `AtomRegistry.make`, and shows the value until the run
 *   finishes. To keep the value instead, as for data a `load` function already fetched, pass the
 *   entry as `Atom.initialValue(atom, value, { skipInitialRun: true })` (Effect 4.1): the atom then
 *   runs once it is refreshed, or once an atom its function reads before returning the effect
 *   changes.
 *
 * **Example** (Starting an atom from a prop)
 *
 * ```ts
 * import { untrack } from "svelte";
 * import { useAtomInitialValues, useAtomValue } from "effect-atom-svelte";
 * import { countAtom } from "./atoms.ts";
 *
 * const { start } = $props();
 * // Only the first value counts, so untrack says a later change to the prop is not followed.
 * useAtomInitialValues([[countAtom, untrack(() => start)]]);
 * const count = useAtomValue(countAtom);
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export const useAtomInitialValues = (
  initialValues: Iterable<
    readonly [Atom.Atom<unknown>, unknown, Atom.InitialValueOptions?]
  >
): void => {
  const registry = getRegistry();
  const releases: (() => void)[] = [];
  // Registered before the loop: an entry that throws midway leaves the earlier ones held otherwise.
  onTeardown(() => {
    for (const release of releases) {
      release();
    }
  });
  for (const [atom, value, options] of initialValues) {
    const node = nodeOf(registry, initialValueTarget(atom));
    if (!initialValuesApplied.has(node)) {
      initialValuesApplied.add(node);
      node.setInitialValue(value, options?.skipInitialRun);
    }
    if (!BROWSER) {
      // A registry passed in by the caller outlives the request, and its node may not be swept
      // before the next request starts, whose value must apply too (JND-17). Requests rendering at
      // the same time share the value the first applied, until the last of them ends.
      serverHolders.set(node, (serverHolders.get(node) ?? 0) + 1);
      releases.push(() => {
        const holders = (serverHolders.get(node) ?? 1) - 1;
        serverHolders.set(node, holders);
        if (holders === 0) {
          initialValuesApplied.delete(node);
        }
      });
    }
    releases.push(holdNode(registry, node));
  }
};

const isWritableRef = <A>(
  ref: AtomRef.ReadonlyRef<A>
): ref is AtomRef.AtomRef<A> => "set" in ref;

/** Writes a ref that has `set`; a read-only ref, as from `map`, throws as `useAtomValue` would. */
const writeRef =
  <A>(getRef: () => AtomRef.ReadonlyRef<A>) =>
  (value: A): void => {
    const ref = getRef();
    if (!isWritableRef(ref)) {
      return readOnly();
    }
    ref.set(value);
  };

/**
 * Reads an `AtomRef`, following it when the getter returns a different ref. For a writable ref,
 * `current` can be assigned too, which sets the ref, so `bind:value={name.current}` works; a
 * read-only ref, as from `map`, can't be. For one property of a ref, use `useAtomRefPropValue`.
 *
 * A ref has no registry. On the server, one created at module level is shared by every request,
 * so don't write a visitor's data to it there: see
 * [Module state is shared between visitors](https://atom.jarrednorris.dev/server-rendering#module-state-is-shared-between-visitors).
 *
 * **Example** (Reading a ref)
 *
 * ```ts
 * import { useAtomRef } from "effect-atom-svelte";
 * import { profile } from "./refs.ts";
 *
 * const user = useAtomRef(profile);
 * // In the markup: {user.current.name}
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export function useAtomRef<A>(
  input: AtomInput<AtomRef.AtomRef<A>>
): AtomState<A>;
export function useAtomRef<A>(
  input: AtomInput<AtomRef.ReadonlyRef<A>>
): AtomValue<A>;
export function useAtomRef<A>(
  input: AtomInput<AtomRef.ReadonlyRef<A>>
): AtomState<A> {
  const getRef = toGetter(input);
  if (!BROWSER) {
    return new AtomCell<A, A>(() => getRef().value, writeRef(getRef));
  }
  const ref = $derived(getRef());
  const subscribe = $derived.by(() => {
    const current = ref;
    return createSubscriber((update) =>
      current.subscribe(notifyAfterReads(update))
    );
  });
  return new AtomCell<A, A>(
    () =>
      duringRead(() => {
        subscribe();
        return ref.value;
      }),
    writeRef(() => ref)
  );
}

/**
 * Returns `ref.prop(prop)`, the `AtomRef` for one property of an `AtomRef`. It takes the ref
 * itself, not a getter, and does not follow later changes to `ref` or `prop`; to read a property
 * of a ref picked by a getter, use `useAtomRefPropValue`.
 *
 * **Example** (Writing one property of a ref)
 *
 * ```ts
 * import { useAtomRefProp } from "effect-atom-svelte";
 * import { profile } from "./refs.ts";
 *
 * const name = useAtomRefProp(profile, "name");
 * const rename = (next: string) => name.set(next); // profile.value.name changes too
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export const useAtomRefProp = <A, K extends keyof A>(
  ref: AtomRef.AtomRef<A>,
  prop: K
): AtomRef.AtomRef<A[K]> => ref.prop(prop);

/**
 * Reads one property of an `AtomRef`, following the getter to a different ref. `prop` is taken
 * once, when the component starts, and is not followed. Assigning `current` sets the property, so
 * `bind:checked={done.current}` works.
 *
 * **Example** (Reading one property of a ref)
 *
 * ```ts
 * import { useAtomRefPropValue } from "effect-atom-svelte";
 * import { profile } from "./refs.ts";
 *
 * const name = useAtomRefPropValue(profile, "name");
 * // In the markup: {name.current}
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export const useAtomRefPropValue = <A, K extends keyof A>(
  input: AtomInput<AtomRef.AtomRef<A>>,
  prop: K
): AtomState<A[K]> => {
  const getRef = toGetter(input);
  const propRef = $derived(getRef().prop(prop));
  return useAtomRef(() => propRef);
};

// ---------------------------------------------------------------------------------------------
// Async: experimental async components, SSR and hydration
//
// Each hook does its context work (registry lookup, subscriptions, teardowns) synchronously, before
// its own first await, so it works anywhere Svelte has restored component context: at the top level
// of a component script, including after earlier top-level awaits.
// ---------------------------------------------------------------------------------------------

// Internal shorthand; exported signatures spell the type out so the API reference shows it.
type ResultAtom<A, E> = Atom.Atom<AsyncResult.AsyncResult<A, E>>;

const notStartedError = (hook: string): Error =>
  new Error(
    `${hook} read an atom that has not started on the server: its result is Initial and nothing is running it, as for an Atom.fn that has not been called, so the render would wait for it forever. Read it with useAtomValue, which renders Initial, or inside a <svelte:boundary> with a pending snippet, which the server renders instead. ${troubleshooting("read-an-atom-that-has-not-started-on-the-server")}`
  );

/** One serialization key's seed in a registry, shared by every component using that key. */
interface Seed {
  readonly done: Promise<void>;
  /**
   * Counts a component using the key until it calls the returned release, and whether it wants the
   * atom fetched again once seeded.
   */
  readonly hold: (revalidate: boolean) => () => void;
}

/**
 * Puts the server's value in the registry as current, so nothing fetches it again (JND-19). Seeding
 * through `setSerializable` would not: for an atom that wraps another, such as a query with
 * reactivity keys, the registry seeds the inner atom but marks it stale, and building it to wire up
 * reactivity starts the request again. The value goes on the innermost atom, where the registry
 * would put it, so the wrapper still builds and wires up on first read.
 */
const applySeed = (
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<unknown>,
  value: unknown,
  revalidate: boolean
): void => {
  const target = initialValueTarget(atom);
  setNodeValue(registry, target, value);
  // Released at once, so the registry sweeps the node if the atom is not mounted soon.
  registry.mount(target)();
  if (revalidate) {
    registry.refresh(target);
  }
};

/**
 * A registry's seeds in the browser. A key is held while a component uses it, then spent: its
 * server value is never applied again, as it would be however old by then (JND-37). Only the key is
 * kept, not the atom, so a spent atom can be collected and a new atom can reuse the key, as when a
 * component creates its atom or HMR re-runs the module that defines it (JND-60).
 */
interface Seeds {
  readonly held: Map<string, Seed>;
  readonly spent: Set<string>;
}

const seeds = new WeakMap<AtomRegistry.AtomRegistry, Seeds>();

// hydratable returns one promise per key per render, so it identifies the atom that claimed a key.
const serverSeeds = new WeakMap<Promise<unknown>, Atom.Atom<unknown>>();
// The keys, by their render's promise, that some reader reads with suspendOnWaiting: the seed is
// then the settled result that reader renders, whichever reader claimed the key first.
const settledSeeds = new WeakSet<Promise<unknown>>();

/**
 * On the server each request seeds for itself: `hydratable` already shares one result per key
 * within a render, and a per-registry record would outlive the request when the caller owns the
 * registry, so later requests would skip embedding their seed (JND-17).
 */
const seedOnServer = (
  registry: AtomRegistry.AtomRegistry,
  atom: ResultAtom<unknown, unknown>,
  key: string,
  encode: (value: AsyncResult.AsyncResult<unknown, unknown>) => unknown,
  suspendOnWaiting = false
): Promise<void> => {
  // The atom whose key and schema carry the result: `atom`, or the source a wrapper such as
  // Atom.swr passes its value to. Its own value is sent, as the browser applies the seed to it.
  const owner = serializableOf(atom) ?? atom;
  // Mounted until the render ends, so the settled node is what the render reads.
  const release = serverMount(registry, atom);
  // A render ends before its seeds settle only when it fails, as when a later reader throws during
  // setup. The provider has disposed of the registry by then, so the seed reads nothing from it.
  let ended = false;
  onRenderEnd(() => {
    ended = true;
    release();
  });
  countSeeded(registry, key);
  // hydratable hands every later reader of a key the first reader's value, but Svelte's dev build
  // also runs each later reader's callback and throws hydratable_clobbering if what it encodes
  // differs. Reading the atom again there would encode whatever it holds by then, so a later
  // reader's callback encodes the first reader's seed instead: the callback runs inside hydratable,
  // and once it has returned, `claim.first` says whose call it was.
  const claim: { first?: Promise<unknown>; own?: Promise<unknown> } = {};
  const encoded = hydratable(key, () => {
    claim.own = (async () => {
      await Promise.resolve();
      if (ended) {
        return noSeed;
      }
      if (claim.first !== claim.own) {
        return await claim.first;
      }
      // Not waited for if nothing has started it: the hook rejects once seeded. Waited for as the hook
      // waits, so with suspendOnWaiting the seed is the settled result the render shows, not one the
      // browser would run again because it was still waiting.
      // A later reader of the key that has already asked for the settled result counts too: a
      // HydrationBoundary's waiting value is waited for only then (see initialNodeOnServer).
      let settled =
        suspendOnWaiting ||
        (claim.first !== undefined && settledSeeds.has(claim.first));
      if (
        !initialOnServer(registry, atom, settled) &&
        !notStarted(registry.get(atom))
      ) {
        await awaitResult(registry, atom, { suspendOnWaiting: settled });
        // A later reader of the key may want the settled result once this one's wait has begun.
        if (!settled && claim.first && settledSeeds.has(claim.first)) {
          settled = true;
          await awaitResult(registry, atom, { suspendOnWaiting: settled });
        }
      }
      if (ended) {
        return noSeed;
      }
      return encodeSeed(key, encode, serverGet(registry, owner));
    })();
    return claim.own;
  });
  claim.first = encoded;
  if (suspendOnWaiting) {
    settledSeeds.add(encoded);
  }
  // Wrappers of one serializable atom, such as two Atom.swr of one query, send the same result.
  const claimed = serverSeeds.get(encoded);
  if (claimed && claimed !== owner) {
    throw new Error(
      `Two different atoms share the serialization key "${key}", so the server can't tell whose result to send. Put what tells the copies apart into the key, such as an id, and define atoms at module level. ${troubleshooting("two-different-atoms-share-the-serialization-key")}`
    );
  }
  serverSeeds.set(encoded, owner);
  return (async () => {
    await encoded;
  })();
};

/** A hook's wait for its seed. */
interface SeedWait {
  /** Resolves once the seed is in, or there is none to wait for. */
  readonly done: Promise<void>;
  /**
   * Lets go of the mount that holds the seeded atom for the hook, once the hook holds what it
   * reads itself. Until then the mount lasts until the component is destroyed or commits a switch
   * to another atom, which while a first load is pending is never (JND-59).
   */
  readonly letGo: () => void;
}

const noSeedMount = (): void => undefined;

/**
 * The keys of the server's values on this page that a reader has had its chance at, per page: for
 * each, `hydratable` either returned the server's value or the development warning below was shown.
 * Svelte keeps the values on `window.__svelte.h` and never removes them, so a key a reader has had
 * is not missed when a later render, after client-side navigation, reads it again.
 */
const claimedKeys = new WeakMap<object, Set<string>>();

// The store is not public API, so a Svelte that changes its shape or drops it turns the warning off
// rather than throwing.
const serverValues = (): ReadonlyMap<string, unknown> | undefined => {
  const svelte: unknown = Object.getOwnPropertyDescriptor(
    globalThis,
    "__svelte"
  )?.value;
  const store =
    typeof svelte === "object" && svelte !== null && "h" in svelte
      ? svelte.h
      : undefined;
  return store instanceof Map ? store : undefined;
};

const warnIfSent = async (key: string, sent: unknown): Promise<void> => {
  try {
    // Undefined when the key wasn't sent, null when the server sent that it had no seed for it, as
    // for a defect: either way the browser was always going to compute the atom.
    const value = await sent;
    if (value === undefined || value === null) {
      return;
    }
  } catch {
    return;
  }
  console.warn(
    `effect-atom-svelte: the atom with serialization key "${key}" got no value from the server, so it runs again in the browser. Before Svelte 5.62, a hook called after a component script's first top-level \`await\` misses it: upgrade svelte, or call useAtomResult and useAtomSuspense before the \`await\`, for example in one Promise.all. See https://atom.jarrednorris.dev/hydration#call-hooks-before-the-first-await`
  );
};

/**
 * Records that a reader had its chance at the server's value for `key`. Development builds warn
 * when it missed one the server sent for it: before Svelte 5.62 (sveltejs/svelte#19698), a hook
 * called after a component script's first top-level `await` gets nothing, and its atom runs again
 * in the browser (JND-96). This reads Svelte's internal store only to warn, and can go once the
 * peer range starts at 5.62.
 */
const claimServerValue = (key: string, missed: boolean): void => {
  const store = DEV ? serverValues() : undefined;
  if (store === undefined) {
    return;
  }
  let claimed = claimedKeys.get(store);
  if (!claimed) {
    claimed = new Set();
    claimedKeys.set(store, claimed);
  }
  if (claimed.has(key)) {
    return;
  }
  claimed.add(key);
  if (!missed || !store.has(key)) {
    return;
  }
  // A result the server couldn't pass on, such as a defect, is sent as nothing: missing it changes
  // nothing. The value may still be on its way, as a promise.
  void warnIfSent(key, store.get(key));
};

/**
 * For the getter's first atom, if serializable, resolves it and passes the encoded result from
 * server to client with `hydratable`, so hydration seeds the registry instead of fetching again.
 * Must run synchronously during component init. Returns undefined for atoms without a
 * serialization key. The atom is fetched again once seeded if any component using the key then
 * asked to revalidate.
 */
const seedFromServer = (
  registry: AtomRegistry.AtomRegistry,
  getAtom: () => ResultAtom<unknown, unknown>,
  // oxlint-disable-next-line sonarjs/bool-param-default -- undefined is "the hook gave no option", so the provider's default applies
  revalidateOption: boolean | undefined,
  suspendOnWaiting = false
): SeedWait | undefined => {
  const atom = getAtom();
  // The server never computes an atom with a server value, so it has no value to pass on, and the
  // browser must not ask for one: hydratable throws for a key the server didn't write (JND-58).
  const source = serializableOf(atom);
  if (!source || hasServerValue(atom)) {
    return undefined;
  }
  const { decode, encode, key } = source[Atom.SerializableTypeId];
  if (!BROWSER) {
    return {
      done: seedOnServer(registry, atom, key, encode, suspendOnWaiting),
      letGo: noSeedMount,
    };
  }
  const revalidate = revalidatesOnHydrate(revalidateOption);
  let registrySeeds = seeds.get(registry);
  if (!registrySeeds) {
    registrySeeds = { held: new Map(), spent: new Set() };
    seeds.set(registry, registrySeeds);
  }
  const { held, spent } = registrySeeds;
  // The server's value belongs to the key, not to an atom: the registry keeps a serializable atom's
  // value under its key, so every atom with the key reads it, as HydrationBoundary assumes too.
  // A remounted branch, as under {#key}, makes a new atom with the old one's key while the old one
  // still holds it, until Svelte destroys the old branch or its outro ends: the new atom joins it.
  let entry = held.get(key);
  if (!entry && spent.has(key)) {
    return undefined;
  }
  if (!entry) {
    // hydratable runs this only when it has no value from the server, as after client-side
    // navigation. It fetches nothing: the hook fetches the atom itself, with a wait that is
    // interrupted when the component goes away (JND-57). A wait here would hold the atom until
    // its request finished.
    let computedHere = false;
    const encoded = hydratable(key, (): unknown => {
      computedHere = true;
      return undefined;
    });
    claimServerValue(key, computedHere);
    let holders = 0;
    let revalidating = 0;
    entry = {
      done: (async () => {
        const value = await encoded;
        // Only the server's value is a seed, and only while someone is there to read it now: a seed
        // set later would show data however old by then (JND-37).
        // The server sends no seed for a result it can't or mustn't pass on, such as a defect: the
        // atom computes here instead. A seed still waiting, as a stream's between its values, runs
        // again too: the server's run ended with the render, so it would wait forever.
        const seed =
          !computedHere && holders > 0
            ? decodeSeed(key, value, decode)
            : undefined;
        if (seed !== undefined) {
          applySeed(registry, atom, seed, revalidating > 0 || isWaiting(seed));
        }
      })(),
      hold: (wantsRevalidate) => {
        const counted = wantsRevalidate ? 1 : 0;
        holders += 1;
        revalidating += counted;
        return () => {
          holders -= 1;
          revalidating -= counted;
          if (holders === 0) {
            held.delete(key);
            spent.add(key);
          }
        };
      },
    };
    held.set(key, entry);
  }
  // Every caller holds the atom until it is destroyed, not only the first, which may go first and
  // leave the others' seed to be swept (JND-36). It is mounted only once the seed is in: the
  // seed must be in before the atom first computes, or mounting would fetch what hydration is about
  // to provide.
  const { done } = entry;
  const unhold = entry.hold(revalidate);
  let release: (() => void) | undefined;
  let handedOver = false;
  const letGo = () => {
    handedOver = true;
    release?.();
    release = undefined;
  };
  let left = false;
  const leave = () => {
    if (!left) {
      left = true;
      unhold();
      letGo();
    }
  };
  onTeardown(leave);
  // A committed switch to another atom lets go too: the hook's own subscription follows the getter,
  // and this mount would keep the old atom running for nobody (JND-59).
  $effect(() => {
    if (getAtom() !== atom) {
      leave();
    }
  });
  return {
    done: (async () => {
      await done;
      if (!left && !handedOver) {
        release = registry.mount(atom);
      }
    })(),
    letGo,
  };
};

/**
 * Options for `useAtomResult`.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface ResultOptions {
  /**
   * Treat a refreshing result as pending, so the await waits for the refresh instead of resolving
   * with the current value.
   */
  readonly suspendOnWaiting?: boolean | undefined;
  /**
   * Run a server-rendered atom again once the page has hydrated. Overrides `RegistryProvider`'s
   * `revalidateOnHydrate`, which defaults to `false`.
   */
  readonly revalidateOnHydrate?: boolean | undefined;
}

/**
 * Awaits an async atom's first result, then returns a live handle to its `AsyncResult`. Use it as
 * a top-level `await` in a component script; server rendering waits for it. With a serialization
 * key the browser starts from the server's result instead of running the atom again, unless
 * `revalidateOnHydrate` is set, the server's result was still `waiting`, or the atom is a
 * `staleTime` (`Atom.swr`) query that is stale or failed with no earlier success.
 *
 * To await several atoms, call it for each in one `Promise.all`, so they load together. Before
 * Svelte 5.62, an atom read after the script's first `await` also runs again in the browser. See
 * [Hooks after an await](https://atom.jarrednorris.dev/hydration#hooks-after-an-await).
 *
 * With a getter, only the first atom is awaited: when the getter picks another atom the handle
 * follows it, starting from that atom's current result (often `Initial`), and the component's
 * await does not run again. On the server, an atom with a `withServerValue` override
 * reads as that value and is never computed. An atom that has not started, whose result is
 * `Initial` with nothing running, as an `Atom.fn` nothing has called, keeps the await pending in the
 * browser until something writes it; on the server, where nothing will during the render, the
 * await rejects.
 *
 * **Example** (Awaiting an atom picked by a prop)
 *
 * ```ts
 * import { useAtomResult } from "effect-atom-svelte";
 * import { todoAtom } from "./atoms.ts";
 *
 * const { id } = $props();
 * const todo = await useAtomResult(() => todoAtom(id));
 * // todo.current is the AsyncResult, a Success or a Failure by now
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category async
 */
export const useAtomResult = async <A, E>(
  input: AtomInput<Atom.Atom<AsyncResult.AsyncResult<A, E>>>,
  options?: ResultOptions
): Promise<AtomValue<AsyncResult.AsyncResult<A, E>>> => {
  const registry = getRegistry();
  const getAtom = toGetter(input);
  const value = new AtomCell<AsyncResult.AsyncResult<A, E>, never>(
    subscribedReader(registry, getAtom),
    readOnly
  );
  const atom = getAtom();
  let release: (() => void) | undefined;
  // Aborted when the component is destroyed, which interrupts the wait below so the atom is not held.
  const lifetime = new AbortController();
  onTeardown(() => {
    lifetime.abort();
    release?.();
  });
  // Later atoms are mounted by this effect, which runs once the component mounts, so usually after
  // the await below. The first atom's mount is released then, as the effect holds it from there.
  let effectHolds = false;
  $effect(() => {
    effectHolds = true;
    const unmount = registry.mount(getAtom());
    release?.();
    release = undefined;
    return unmount;
  });
  const seed = seedFromServer(
    registry,
    getAtom,
    options?.revalidateOnHydrate,
    options?.suspendOnWaiting
  );
  if (seed) {
    await seed.done;
  }
  // Destroyed while seeding: reading the atom now would only compute it for nobody. On the server,
  // an atom with a server value is read as that value, with nothing to wait for.
  if (lifetime.signal.aborted || (!BROWSER && hasServerValue(atom))) {
    return value;
  }
  // On the server, an initial value is what the render shows, with nothing to wait for.
  if (initialOnServer(registry, atom, options?.suspendOnWaiting)) {
    release = serverMount(registry, atom);
    return value;
  }
  if (effectHolds) {
    // Mounted while seeding, as when the promise is not awaited straight away: the effect holds the
    // getter's atom, and a mount here would never be released. Once the getter has switched away,
    // waiting would only compute the first atom for nobody.
    seed?.letGo();
    if (untrack(getAtom) !== atom) {
      return value;
    }
  } else {
    // Mounted only after seeding, so hydration's value is in place before the atom first computes.
    release = registry.mount(atom);
    seed?.letGo();
  }
  if (!BROWSER && notStarted(registry.get(atom))) {
    throw notStartedError("useAtomResult");
  }
  await awaitResult(registry, atom, options, lifetime.signal);
  return value;
};

/**
 * Options for `useAtomSuspense`.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface SuspenseOptions {
  /**
   * Treat a refreshing result as pending, so the await waits for the refresh instead of resolving
   * with the current value. The boundary keeps showing its content meanwhile; use
   * `$effect.pending()` to show progress.
   */
  readonly suspendOnWaiting?: boolean | undefined;
  /**
   * Resolve with the whole `Success` or `Failure` result instead of the value, rather than
   * rejecting when the atom fails.
   */
  readonly includeFailure?: boolean | undefined;
  /**
   * Run a server-rendered atom again once the page has hydrated. Overrides `RegistryProvider`'s
   * `revalidateOnHydrate`, which defaults to `false`.
   */
  readonly revalidateOnHydrate?: boolean | undefined;
}

/** Whether the hook waits for a result: it is `Initial`, or refreshing with `suspendOnWaiting`. */
const isPending = <A, E>(
  current: AsyncResult.AsyncResult<A, E>,
  options: SuspenseOptions
): boolean =>
  current._tag === "Initial" ||
  (options.suspendOnWaiting === true && current.waiting);

/** What the promise resolves with, or the error it rejects with, for a result that is not pending. */
const fromSettled = <A, E>(
  current: AsyncResult.AsyncResult<A, E>,
  options: SuspenseOptions
): unknown => {
  if (current._tag === "Success") {
    return options.includeFailure === true ? current : current.value;
  }
  if (current._tag === "Failure" && options.includeFailure !== true) {
    throw Cause.squash(current.cause);
  }
  return current;
};

/**
 * On the server, an atom with a server value resolves from that value and is never computed. An
 * `Initial` server value, as from `withServerValueInitial`, has nothing to resolve with, and waiting
 * would hang the render, so it rejects with what to do instead (JND-58).
 */
const fromServerValue = <A, E>(
  current: AsyncResult.AsyncResult<A, E>,
  options: SuspenseOptions
): Promise<unknown> => {
  if (isPending(current, options)) {
    return Promise.reject(
      new Error(
        `useAtomSuspense read an atom whose server value is pending, so the server has nothing to render. Read it inside a <svelte:boundary> with a pending snippet, which the server renders instead, or use useAtomResult. ${troubleshooting("useatomsuspense-read-an-atom-whose-server-value-is-pending")}`
      )
    );
  }
  try {
    return Promise.resolve(fromSettled(current, options));
  } catch (error) {
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- rejects with the atom's squashed error, as awaiting the atom would, whatever its type
    return Promise.reject(error);
  }
};

const suspend = async <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: ResultAtom<A, E>,
  current: AsyncResult.AsyncResult<A, E>,
  options: SuspenseOptions,
  signal: AbortSignal
): Promise<unknown> => {
  // On the server, an initial value is what the render shows, as for useAtomResult: a waiting one
  // isn't waited for, even with suspendOnWaiting. Waiting would build the atom, running its read,
  // and the build keeps the initial value, so a synchronous result would be dropped and the wait
  // would never end (#106). A HydrationBoundary's waiting value isn't an initial value here (see
  // initialNodeOnServer).
  const waits =
    !BROWSER && initialOnServer(registry, atom, options.suspendOnWaiting)
      ? { ...options, suspendOnWaiting: false }
      : options;
  if (isPending(current, waits)) {
    if (!BROWSER && notStarted(current)) {
      throw notStartedError("useAtomSuspense");
    }
    const exit = await awaitSettled(
      registry,
      atom,
      { suspendOnWaiting: waits.suspendOnWaiting },
      signal
    );
    // Abandoned: rejects with the reason its last reader's signal was aborted with. For a re-run
    // that is Svelte's STALE_REACTION, which it ignores, so a pending render that still awaits this
    // wait keeps waiting for its next run instead of showing the interruption (JND-22).
    signal.throwIfAborted();
    // Only an abort, handled above, ends the wait without a result.
    if (Exit.isFailure(exit)) {
      throw Cause.squash(exit.cause);
    }
    return fromSettled(exit.value, options);
  }
  return fromSettled(current, options);
};

/** The derived or effect reading now's abort signal, which Svelte aborts when it re-runs or is destroyed. */
const readerSignal = (): AbortSignal | undefined => {
  if (!BROWSER) {
    return undefined;
  }
  try {
    return getAbortSignal();
  } catch {
    return undefined;
  }
};

/**
 * Mounts an atom until every signal has aborted. The release waits a microtask, as a reaction aborts
 * its signal before it re-runs, and the re-run's own subscription takes over.
 */
const holdWhileRead = (
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<unknown>,
  signals: readonly AbortSignal[]
): void => {
  const release = registry.mount(atom);
  let holders = signals.length;
  const letGo = () => {
    holders -= 1;
    if (holders === 0) {
      queueMicrotask(release);
    }
  };
  for (const signal of signals) {
    signal.addEventListener("abort", letGo, { once: true });
  }
};

/** A wait shared by every read of one result; each reader holds it until its signal aborts. */
interface SharedWait {
  readonly promise: Promise<unknown>;
  readonly hold: (signal: AbortSignal) => void;
  /** Whether the promise has resolved or rejected. */
  readonly settled: () => boolean;
}

/**
 * Once no reader holds a pending wait, it is interrupted so it stops holding the atom, which lets
 * the registry dispose it and interrupt its request (JND-16), and `onAbandoned` drops it from the
 * cache. A settled wait is kept, so its promise stays the same for the next reader.
 */
const sharedWait = (
  start: (signal: AbortSignal) => Promise<unknown>,
  onAbandoned: () => void
): SharedWait => {
  const controller = new AbortController();
  const promise = start(controller.signal);
  let settled = false;
  // Each holder's abort listener, removed once the wait settles: the signal may outlive it by far, as
  // the component's lifetime signal does, and would otherwise keep one listener per result it read.
  const listeners: (readonly [AbortSignal, () => void])[] = [];
  void (async () => {
    try {
      await promise;
    } catch {
      // Rejections belong to the awaiting template; this stops an unread one being reported as unhandled.
    }
    settled = true;
    for (const [signal, listener] of listeners) {
      signal.removeEventListener("abort", listener);
    }
    listeners.length = 0;
  })();
  let holders = 0;
  // Each signal holds once: reads outside a reaction all share the component's lifetime signal, and
  // would otherwise add a holder and a listener per read until it is destroyed (JND-59).
  const held = new WeakSet<AbortSignal>();
  const release = (reason: unknown) => {
    holders -= 1;
    // A reaction aborts its signal before it re-runs, so wait a microtask: the re-run may read the
    // same result again and hold the wait instead of starting a new one.
    queueMicrotask(() => {
      if (holders === 0 && !settled && !controller.signal.aborted) {
        controller.abort(reason);
        onAbandoned();
      }
    });
  };
  return {
    hold: (signal) => {
      // A settled wait is never interrupted, so it needs no holders.
      if (settled || signal.aborted || held.has(signal)) {
        return;
      }
      held.add(signal);
      holders += 1;
      const listener = () => {
        release(signal.reason);
      };
      signal.addEventListener("abort", listener, { once: true });
      listeners.push([signal, listener]);
    },
    promise,
    settled: () => settled,
  };
};

/**
 * Exposes an async atom as a promise for `await` in markup or `$derived(await ...)`. The promise is
 * stable while the result is unchanged, and a new one is issued when the result changes, so Svelte
 * re-runs dependents only on real updates. With a serialization key the browser starts from the
 * server's result instead of running the atom again, unless `revalidateOnHydrate` is set, the
 * server's result was still `waiting`, or the atom is a `staleTime` (`Atom.swr`) query that is
 * stale or failed with no earlier success.
 *
 * Before Svelte 5.62, call it before the script's first `await`: an atom read after that `await`
 * runs again in the browser. See
 * [Hooks after an await](https://atom.jarrednorris.dev/hydration#hooks-after-an-await).
 *
 * - **A new promise.** Unchanged means the same atom and the same result object: a refresh issues
 *   a new promise even if its value is equal, and so does a read after every reader of a pending
 *   promise went away, as that wait was interrupted.
 * - **Failures.** The promise rejects with `Cause.squash` of the cause, or resolves with the
 *   `Failure` when `includeFailure` is set.
 * - **On the server.** An atom with a `withServerValue` override resolves from that value and is
 *   never computed; if the value is `Initial`, the promise rejects, so read it inside a
 *   `<svelte:boundary>` with a `pending` snippet.
 * - **An atom nothing has started.** One whose result is `Initial` with nothing running, as an
 *   `Atom.fn` nothing has called, stays pending in the browser until something writes it, and
 *   rejects on the server.
 *
 * **Example** (Awaiting an atom in the markup)
 *
 * ```ts
 * import { useAtomSuspense } from "effect-atom-svelte";
 * import { todosAtom } from "./atoms.ts";
 *
 * const todos = useAtomSuspense(todosAtom);
 * // In the markup, inside a <svelte:boundary>: {#each await todos.current as todo}
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category async
 */
export function useAtomSuspense<A, E>(
  input: AtomInput<Atom.Atom<AsyncResult.AsyncResult<A, E>>>,
  options?: SuspenseOptions & { readonly includeFailure?: false | undefined }
): AtomValue<Promise<A>>;
export function useAtomSuspense<A, E>(
  input: AtomInput<Atom.Atom<AsyncResult.AsyncResult<A, E>>>,
  options: SuspenseOptions & { readonly includeFailure: true }
): AtomValue<Promise<AsyncResult.Success<A, E> | AsyncResult.Failure<A, E>>>;
export function useAtomSuspense<A, E>(
  input: AtomInput<Atom.Atom<AsyncResult.AsyncResult<A, E>>>,
  options?: SuspenseOptions & { readonly includeFailure?: boolean | undefined }
): AtomValue<
  Promise<A | AsyncResult.Success<A, E> | AsyncResult.Failure<A, E>>
>;
export function useAtomSuspense<A, E>(
  input: AtomInput<Atom.Atom<AsyncResult.AsyncResult<A, E>>>,
  options: SuspenseOptions = {}
): AtomValue<Promise<unknown>> {
  const registry = getRegistry();
  const getAtom = toGetter(input);
  const result = new AtomCell<AsyncResult.AsyncResult<A, E>, never>(
    subscribedReader(registry, getAtom),
    readOnly
  );
  const seed = seedFromServer(
    registry,
    getAtom,
    options.revalidateOnHydrate,
    options.suspendOnWaiting
  );
  // A plain variable, not $state: a render in a batch with this write rolled back would take the
  // pre-seed path and track nothing but the flag. Reading `trackSeed` asks for a re-read instead.
  let seeded = seed === undefined;
  if (seed) {
    void (async () => {
      await seed.done;
      seeded = true;
    })();
  }
  const trackSeed =
    seed && BROWSER
      ? createSubscriber((update) => {
          let live = true;
          void (async () => {
            await seed.done;
            if (live) {
              update();
            }
          })();
          return () => {
            live = false;
          };
        })
      : undefined;
  // Per atom, the promise every reader before the seed shares, and those readers' signals.
  const afterSeed = new WeakMap<
    ResultAtom<A, E>,
    { readonly promise: Promise<unknown>; readonly readers: Set<AbortSignal> }
  >();
  // Holds waits read outside any derived or effect (a top-level await in the script, an event
  // handler), which cannot say when they are done with them, until the component is destroyed.
  const lifetime = new AbortController();
  // Each reaction's signal, also aborted when the component is destroyed. Svelte aborts a derived's
  // signal when it runs again or loses its last reader, and doesn't destroy deriveds with their
  // component, so a derived only the script or an event handler reads would never abort it, and
  // the wait it holds would keep the atom after the component is gone. Kept per signal, so a signal
  // still holds a wait once (see sharedWait); those still live are aborted at teardown.
  const bounded = new WeakMap<AbortSignal, AbortSignal>();
  const liveAborts = new Set<() => void>();
  onTeardown(() => {
    lifetime.abort();
    // Each abort deletes itself, which a Set's iteration allows.
    for (const abort of liveAborts) {
      abort();
    }
  });
  const untilDestroyed = (signal: AbortSignal): AbortSignal => {
    let combined = bounded.get(signal);
    if (!combined) {
      const controller = new AbortController();
      combined = controller.signal;
      bounded.set(signal, combined);
      // The reaction's reason, such as Svelte's STALE_REACTION, which it ignores (JND-22).
      const reason = (): unknown =>
        signal.aborted ? signal.reason : lifetime.signal.reason;
      if (signal.aborted || lifetime.signal.aborted) {
        controller.abort(reason());
      } else {
        const abort = () => {
          liveAborts.delete(abort);
          signal.removeEventListener("abort", abort);
          controller.abort(reason());
        };
        liveAborts.add(abort);
        signal.addEventListener("abort", abort, { once: true });
      }
    }
    return combined;
  };

  // Keyed by atom, then result: atoms can share a result object, as a derived atom returning its
  // source's result does, and a wait holds and waits for one atom.
  const waits = new WeakMap<
    ResultAtom<A, E>,
    WeakMap<AsyncResult.AsyncResult<A, E>, SharedWait>
  >();
  // Per atom, the wait the last read got, for a read after the component is destroyed.
  const lastWaits = new WeakMap<ResultAtom<A, E>, SharedWait>();
  const settle = (
    atom: ResultAtom<A, E>,
    current: AsyncResult.AsyncResult<A, E>,
    signal: AbortSignal
  ): Promise<unknown> => {
    let atomWaits = waits.get(atom);
    if (!atomWaits) {
      atomWaits = new WeakMap();
      waits.set(atom, atomWaits);
    }
    let wait = atomWaits.get(current);
    if (!wait) {
      const forAtom = atomWaits;
      wait = sharedWait(
        (abort) => suspend(registry, atom, current, options, abort),
        () => forAtom.delete(current)
      );
      atomWaits.set(current, wait);
    }
    wait.hold(signal);
    lastWaits.set(atom, wait);
    return wait.promise;
  };

  const fromServer = new WeakMap<
    AsyncResult.AsyncResult<A, E>,
    Promise<unknown>
  >();

  return new AtomCell<Promise<unknown>, never>(() => {
    if (!BROWSER && hasServerValue(getAtom())) {
      const { current } = result;
      let promise = fromServer.get(current);
      if (!promise) {
        promise = fromServerValue(current, options);
        fromServer.set(current, promise);
      }
      return promise;
    }
    const signal = readerSignal();
    const holder = signal ? untilDestroyed(signal) : lifetime.signal;
    if (holder.aborted) {
      // Read once the reader is gone, as in onDestroy or a handler that resumes after the component
      // is destroyed. A result it had settled is still there; a new wait would hold the atom until it
      // settles, as nothing could let go of it. Handled here, so a read nobody awaits isn't reported
      // as unhandled.
      const last = lastWaits.get(getAtom());
      if (last?.settled() === true) {
        return last.promise;
      }
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- rejects with the reader's abort reason, such as Svelte's STALE_REACTION, which Svelte recognises
      const gone = Promise.reject(holder.reason);
      void (async () => {
        try {
          await gone;
        } catch {
          // Belongs to whoever awaits it.
        }
      })();
      return gone;
    }
    if (!seeded && seed) {
      // Reading the atom before the seed lands would fetch what hydration is about to provide.
      const atom = getAtom();
      trackSeed?.();
      let pending = afterSeed.get(atom);
      if (!pending) {
        const readers = new Set<AbortSignal>();
        const promise = (async () => {
          await seed.done;
          // Held by the readers still there, not the component, so a getter switch while the first
          // load is pending interrupts it. None left, as when destroyed: nobody awaits this, and
          // reading would compute the atom for nobody.
          const live = [...readers].filter((reader) => !reader.aborted);
          if (live.length === 0) {
            return;
          }
          // A read outside any reaction can't say when it is done, so it doesn't hold the atom: held
          // by the component's lifetime, the atom would stay mounted after the getter moves on.
          const reactions = live.filter((reader) => reader !== lifetime.signal);
          if (reactions.length > 0) {
            holdWhileRead(registry, atom, reactions);
          }
          seed.letGo();
          // On the server, an initial value is read without building the atom.
          const current = serverGet(registry, atom);
          let waited: Promise<unknown> | undefined;
          for (const reader of live) {
            waited = settle(atom, current, reader);
          }
          return await waited;
        })();
        pending = { promise, readers };
        afterSeed.set(atom, pending);
      }
      pending.readers.add(holder);
      return pending.promise;
    }
    const promise = settle(getAtom(), result.current, holder);
    if (signal) {
      // A reaction read it, so the reader's subscription holds the atom from here.
      seed?.letGo();
    }
    return promise;
  }, readOnly);
}

/**
 * Creates an instance of a form from `Form.make` in a component. Its state lives in the
 * component's registry and is released when the component is destroyed; a submit in flight keeps
 * it, and keeps its atom running, until the submit settles, so a save finishes after a dialog
 * closes. Share an instance by passing it down, or create it in the parent whose lifetime it
 * should have, such as a wizard around its steps.
 *
 * Pass `id` from `$props.id()`: field ids are built from it, and must match between the server and
 * the browser. On the server the form renders from `initialValues` and doesn't validate, so there
 * is nothing to hydrate. A getter for `initialValues` is followed: when it changes, a clean form
 * takes the new values and a dirty one keeps its edits.
 *
 * **Example** (A login form)
 *
 * ```svelte
 * <script lang="ts">
 *   import { useForm } from "effect-atom-svelte";
 *   import { Login, loginAtom } from "./forms.ts";
 *
 *   const id = $props.id();
 *   const form = useForm(Login, {
 *     id,
 *     initialValues: { email: "", password: "" },
 *     submit: { atom: loginAtom },
 *     mapError: (error) =>
 *       error._tag === "WrongPassword"
 *         ? { form: "Wrong email or password" }
 *         : undefined,
 *   });
 *   const email = form.field("email");
 * </script>
 *
 * <form {...form.attrs}>
 *   <label for={email.id}>Email</label>
 *   <input {...email.attrs} bind:value={email.value} />
 *   {#if email.error}
 *     <p id={email.errorId}>{email.error}</p>
 *   {/if}
 *   {#if form.rootError}
 *     <p role="alert">{form.rootError}</p>
 *   {/if}
 *   <button disabled={form.submitting}>Log in</button>
 * </form>
 * ```
 *
 * @stability unstable
 * @since 0.4.0
 * @category hooks
 */
export function useForm<
  F extends Form.Form<Schema.Top>,
  A,
  E,
  W,
  Args = undefined,
>(
  form: F,
  options: Form.InstanceOptions<Form.Encoded<F>, Form.Decoded<F>, A, E, W, Args>
): Form.Instance<Form.Encoded<F>, Form.Decoded<F>, A, E, Args>;
export function useForm<F extends Form.Form<Schema.Top>>(
  form: F,
  options: Form.ValidateOnlyOptions<Form.Encoded<F>>
): Form.Instance<
  Form.Encoded<F>,
  Form.Decoded<F>,
  Form.Decoded<F>,
  never,
  void
>;
export function useForm(
  form: Form.Form<Schema.Top>,
  options: Form.BaseInstanceOptions<unknown> & {
    readonly submit?:
      | { readonly atom: unknown; readonly payload?: unknown }
      | undefined;
    readonly mapError?: unknown;
    readonly autoSubmit?: boolean | undefined;
  }
): unknown {
  const registry = getRegistry();
  const initial = options.initialValues;
  const getInitial = initialGetter(initial);
  const engine = engineOf(form, {
    ...options,
    initialValues: getInitial ? getInitial() : initial,
    registry,
    validates: BROWSER,
  });
  const state = useAtomValue(engine.stateAtom);
  const values = useAtomValue(engine.valuesAtom);
  engine.setReaders(
    () => state.current,
    () => values.current
  );
  if (getInitial && BROWSER) {
    $effect.pre(() => {
      const next = getInitial();
      untrack(() => {
        engine.setInitial(next);
      });
    });
  }
  onTeardown(() => {
    engine.dispose();
  });
  return engine.root;
}
