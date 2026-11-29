import { Effect, Stream } from "effect";
import { Atom } from "effect/reactivity";

import { Drafts, DraftsLayer } from "./drafts.ts";

export const draftAtom = Atom.make("");

export interface Progress {
  readonly status: "saving" | "saved";
  readonly text: string;
}

const runtime = Atom.runtime(DraftsLayer);

// One save as a stream of its progress: "saving", then "saved" once Drafts.save is done.
const save = (text: string): Stream.Stream<Progress, never, Drafts> =>
  Stream.concat(
    Stream.succeed({ status: "saving", text }),
    Stream.fromEffect(
      Drafts.use((drafts) => drafts.save(text)).pipe(
        Effect.as({ status: "saved", text })
      )
    )
  );

// Follows draftAtom: one stream for as long as the atom is read.
export const autosaveAtom = runtime.atom((get) =>
  get.stream(draftAtom, { withoutInitialValue: true }).pipe(
    Stream.debounce("600 millis"),
    // One save at a time: a change during a save waits for it.
    Stream.flatMap(save)
  )
);

// The toggle's version: runs again on every change, interrupting the save.
export const autosaveWithGetAtom = runtime.atom((get) => {
  const text = get(draftAtom);
  return Stream.fromEffect(Effect.sleep("600 millis")).pipe(
    Stream.flatMap(() => save(text))
  );
});
