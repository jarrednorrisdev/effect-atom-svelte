import { Effect, Queue, Stream } from "effect";

// The demo server sends a numbered message every 600 milliseconds.
export const events = Stream.callback<string>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const source = new EventSource("/api/events");
      source.addEventListener("message", (event) => {
        Queue.offerUnsafe(queue, String(event.data));
      });
      return source;
    }),
    (source) =>
      Effect.sync(() => {
        source.close();
      })
  )
);
