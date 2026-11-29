import { Effect, Option, Stream } from "effect";

const fruit = [
  "apple",
  "banana",
  "cherry",
  "damson",
  "elderberry",
  "fig",
  "grape",
];

// Pages of up to three, each taking a moment, as from a paginated API.
export const fruitStream = Stream.paginate(0, (start) =>
  Effect.succeed([
    fruit.slice(start, start + 3),
    start + 3 < fruit.length ? Option.some(start + 3) : Option.none(),
  ] as const).pipe(Effect.delay("400 millis"))
);
