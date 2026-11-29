// A stand-in for a SvelteKit remote query in the browser: the same state fields, kept in Svelte
// state, and a promise that settles when the current fetch does. It counts reads of its state, so a
// test can tell whether anything still follows it.
/* oxlint-disable unicorn/no-thenable, github/no-then, promise/prefer-await-to-then, promise/prefer-catch -- SvelteKit's query is a thenable, which is what this stands in for */
import { Deferred, Effect, Schema } from "effect";

import type { RemoteQueryLike } from "../../src/SvelteKit.ts";

export type FakeQuery<A> = RemoteQueryLike<A> & {
  /** How many times something read `current`. */
  readonly reads: number;
  /** How many times `refresh` (or `reconnect`) was called. */
  readonly refreshes: number;
  readonly set: (value: A) => void;
  /** Settles the fetch in flight with a value. */
  readonly resolve: (value: A) => void;
  /** Settles the fetch in flight with an error. */
  readonly reject: (error: App.Error) => void;
};

/** What the query's promise rejects with, as SvelteKit's rejects with an HttpError. */
class FetchFailedError extends Schema.TaggedError<FetchFailedError>()(
  "FetchFailedError",
  { message: Schema.String }
) {}

/** A query that starts with `initial` when given one, as after hydration, and fetching otherwise. */
export const fakeQuery = <A>(
  options: { readonly initial?: A; readonly live?: boolean } = {}
): FakeQuery<A> => {
  const hydrated = "initial" in options;
  let ready = $state(hydrated);
  let loading = $state(!hydrated);
  let current = $state.raw<A | undefined>(options.initial);
  let error = $state.raw<App.Error | undefined>(undefined);
  let reads = 0;
  let refreshes = 0;
  // Settled when the fetch in flight is.
  let fetch = Deferred.makeUnsafe<undefined>();
  const settle = () => Deferred.doneUnsafe(fetch, Effect.undefined);
  if (hydrated) {
    settle();
  }
  const refresh = () => {
    refreshes += 1;
    loading = true;
    fetch = Deferred.makeUnsafe<undefined>();
    return Effect.runPromise(Deferred.await(fetch));
  };
  const outcome = () => {
    if (error !== undefined) {
      return Effect.fail(new FetchFailedError({ message: error.message }));
    }
    // SAFETY: the fetch settled without an error, so it set `current`.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see SAFETY above
    return Effect.succeed(current as A);
  };
  const settled = Effect.suspend(() => Deferred.await(fetch)).pipe(
    Effect.andThen(outcome)
  );
  const query = {
    get current() {
      reads += 1;
      return current;
    },
    get error() {
      return error;
    },
    get loading() {
      return loading;
    },
    get reads() {
      return reads;
    },
    get ready() {
      return ready;
    },
    get refreshes() {
      return refreshes;
    },
    reject: (next: App.Error) => {
      error = next;
      loading = false;
      settle();
    },
    resolve: (value: A) => {
      current = value;
      error = undefined;
      ready = true;
      loading = false;
      settle();
    },
    set: (value: A) => {
      current = value;
      error = undefined;
      ready = true;
      loading = false;
    },
    then: <B = A, C = never>(
      onFulfilled?: ((value: A) => B | PromiseLike<B>) | null,
      onRejected?: ((reason: unknown) => C | PromiseLike<C>) | null
    ): PromiseLike<B | C> =>
      Effect.runPromise(settled).then(onFulfilled, onRejected),
  };
  // SAFETY: `current` is set whenever `ready` is true, as RemoteQueryLike's union says; the object
  // can't state that through its getters.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see SAFETY above
  return Object.assign(
    query,
    options.live === true ? { reconnect: refresh } : { refresh }
  ) as unknown as FakeQuery<A>;
};
