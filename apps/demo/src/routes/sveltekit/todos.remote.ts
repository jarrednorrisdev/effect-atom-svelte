import { command, getRequestEvent, query } from "$app/server";
import { Effect, Option, Schema } from "effect";

// Each visitor's todos live in a cookie of theirs, so the server keeps nothing.
const cookie = "remote-todos";
const Todos = Schema.String.pipe(Schema.Array, Schema.fromJsonString);
const readTodos = (): readonly string[] =>
  Option.getOrElse(
    Schema.decodeUnknownOption(Todos)(getRequestEvent().cookies.get(cookie)),
    () => ["Try remoteQueryAtom"]
  );

export const getTodos = query(async () => {
  // Takes a moment, as a database would.
  await Effect.runPromise(Effect.sleep("500 millis"));
  return readTodos();
});

const Text = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(40));

export const addTodo = command(Schema.toStandardSchemaV1(Text), (text) => {
  const todos = [...readTodos(), text].slice(-5);
  getRequestEvent().cookies.set(cookie, JSON.stringify(todos), {
    httpOnly: true,
    path: "/",
    sameSite: "lax",
  });
  // Runs getTodos again here, and sends its result back with this response.
  void getTodos().refresh();
});
