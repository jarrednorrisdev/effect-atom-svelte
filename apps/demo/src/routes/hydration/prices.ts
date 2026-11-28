import { browser } from "$app/env";
import { Effect, Schema } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";

// Records where it ran.
const where = Effect.sync((): string => (browser ? "browser" : "server")).pipe(
  Effect.delay("500 millis")
);
const schema = AsyncResult.Schema({ success: Schema.String });

// Keeps the result the boundary brings in, rather than running again in the browser.
export const pricesAtom = Atom.make(where).pipe(
  Atom.serializable({ key: "prices", schema, skipInitialRun: true })
);

// Wrapped to run again when the "prices" reactivity key is invalidated, and without
// skipInitialRun, so it also runs again once the boundary has hydrated it.
export const pricesWithKeysAtom = Atom.make(where).pipe(
  Atom.withReactivity(["prices"]),
  Atom.serializable({ key: "prices-with-keys", schema })
);
