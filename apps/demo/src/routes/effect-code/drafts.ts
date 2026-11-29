import { Context, Effect, Layer } from "effect";

import { EventLogState } from "#lib/docs/kit/event-log.svelte.ts";

// A pretend API for the autosave example. Each save takes 1.5 seconds, as a slow request would,
// and the log under the example shows when one starts, finishes or is interrupted.
export const saveLog = new EventLogState({ limit: 12, separate: true });

const quote = (text: string) => {
  const short = text.length > 24 ? `${text.slice(0, 24)}…` : text;
  return `“${short}”`;
};

export class Drafts extends Context.Service<
  Drafts,
  {
    readonly save: (text: string) => Effect.Effect<void>;
  }
>()("app/Drafts") {}

export const DraftsLayer = Layer.succeed(
  Drafts,
  Drafts.of({
    save: Effect.fn("Drafts.save")(
      function* save(text) {
        saveLog.add(`save ${quote(text)} started`, { tone: "running" });
        yield* Effect.sleep("1500 millis");
        saveLog.add(`save ${quote(text)} finished`, { tone: "success" });
      },
      (effect, text) =>
        effect.pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              saveLog.add(`save ${quote(text)} interrupted`, {
                tone: "interrupted",
              });
            })
          )
        )
    ),
  })
);
