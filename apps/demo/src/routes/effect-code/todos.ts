import { Effect } from "effect";
import { Atom } from "effect/reactivity";

import { Toasts, ToastsLayer } from "./toasts.ts";

const runtime = Atom.runtime(ToastsLayer);

export const saveAtom = runtime.fn((title: string) =>
  Effect.gen(function* save() {
    // The request.
    yield* Effect.sleep("400 millis");
    yield* Toasts.use((toasts) => toasts.show(`Saved “${title}”`));
  })
);

export const deleteAtom = runtime.fn((title: string) =>
  Effect.gen(function* remove() {
    yield* Effect.sleep("400 millis");
    yield* Toasts.use((toasts) => toasts.show(`Deleted “${title}”`));
  })
);
