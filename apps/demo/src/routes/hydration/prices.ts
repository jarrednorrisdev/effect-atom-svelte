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

// Without skipInitialRun, so it runs again in the browser once the boundary has
// hydrated it, showing the boundary's result until its own arrives.
export const pricesRefreshedAtom = Atom.make(where).pipe(
  Atom.serializable({ key: "prices-refreshed", schema })
);
