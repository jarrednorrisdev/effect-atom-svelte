import { Effect, Schema } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";

/** Which atoms ran their effect in this environment, so a test can tell a seed from a fetch. */
export const swrComputed: string[] = [];

/**
 * A serializable query wrapped in `Atom.swr`, as `AtomRpc` and `AtomHttpApi` build one with a
 * `serializationKey` and a `staleTime`: the wrapper isn't serializable, its source is.
 */
const swrQuery = (name: string, staleTime: number) =>
  Atom.make(
    // Counted when the effect runs, as a fetch would: with skipInitialRun, Effect still calls the
    // read function to learn its dependencies, and drops the effect.
    Effect.sync(() => {
      swrComputed.push(name);
      const where = typeof window === "undefined" ? "server" : "browser";
      return `${name} from the ${where}`;
    }).pipe(Effect.delay("20 millis"))
  ).pipe(
    Atom.serializable({
      key: `swr-seed-${name}`,
      schema: AsyncResult.Schema({ success: Schema.String }),
      skipInitialRun: true,
    }),
    Atom.swr({ staleTime })
  );

/** Fresh for an hour, so the server's result stands. */
export const freshAtom = swrQuery("fresh", 60 * 60 * 1000);
/** Stale at once, so the browser shows the server's result and fetches again behind it. */
export const staleAtom = swrQuery("stale", 0);
