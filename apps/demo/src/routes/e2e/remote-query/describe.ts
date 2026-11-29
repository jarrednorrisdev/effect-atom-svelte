import { Cause, Option } from "effect";
import type { AsyncResult } from "effect/reactivity";

/** What the fixtures' queries return. */
type Shown = readonly string[] | number | string;

const list = (value: Shown): string =>
  Array.isArray(value) ? value.join(", ") : String(value);

/** A result as text, for the tests to match: its state, whether it waits, and its value or error. */
export const describe = (
  result: AsyncResult.AsyncResult<Shown, App.Error>
): string => {
  const waiting = result.waiting ? " (waiting)" : "";
  if (result._tag === "Initial") {
    return `Initial${waiting}`;
  }
  if (result._tag === "Success") {
    return `Success${waiting}: ${list(result.value)}`;
  }
  const error = result.cause.pipe(Cause.findErrorOption, Option.getOrUndefined);
  if (error === undefined) {
    return `Failure${waiting}: a defect`;
  }
  const tag = error.tag === undefined ? "" : ` [${error.tag}]`;
  const previous = Option.match(result.previousSuccess, {
    onNone: () => "",
    onSome: (success) => ` (was: ${list(success.value)})`,
  });
  return `Failure${waiting}: ${error.status} ${error.message}${tag}${previous}`;
};
