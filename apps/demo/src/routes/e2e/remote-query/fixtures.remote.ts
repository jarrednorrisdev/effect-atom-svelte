// Remote functions for the remoteQueryAtom e2e tests (e2e/remote-query.test.ts). Their state is
// module state of one preview server, so each Playwright worker has its own; the tests reset it.
import { command, getRequestEvent, query, requested } from "$app/server";
import { error } from "@sveltejs/kit";
import { Effect, Schema } from "effect";

import { fixturesOnly } from "./guard.server.ts";
import { openStream, state } from "./state.server.ts";

const pause = (ms: number) => Effect.runPromise(Effect.sleep(ms));

// Counts each run, by whether the browser asked for it (a remote request) or a server render did.
const ran = (name: string) => {
  fixturesOnly();
  const kind = getRequestEvent().isRemoteRequest ? "remote" : "render";
  const key = `${name}:${kind}`;
  state.runs[key] = (state.runs[key] ?? 0) + 1;
};

export const getTodos = query(async () => {
  ran("getTodos");
  await pause(150);
  if (state.failNext) {
    state.failNext = false;
    throw new Error("the database is down");
  }
  return state.todos;
});

/** Makes the next run of getTodos fail. */
export const failNextTodos = command(() => {
  fixturesOnly();
  state.failNext = true;
});

/** Adds a todo and refreshes getTodos on the server: the new list comes back with the response. */
export const addTodo = command("unchecked", (text: string) => {
  fixturesOnly();
  state.todos = [...state.todos, text];
  void getTodos().refresh();
});

/** Adds a todo, for a client that asks for getTodos with `.updates(...)`: SvelteKit 3 needs `requested`. */
export const addTodoRequested = command("unchecked", async (text: string) => {
  fixturesOnly();
  await pause(400);
  state.todos = [...state.todos, text];
  await requested(getTodos, 5).refreshAll();
});

const items = new Map([
  ["a", "Todo a"],
  ["b", "Todo b"],
  ["c", "Todo c"],
]);

export const getTodo = query("unchecked", async (id: string) => {
  ran(`getTodo-${id}`);
  await pause(100);
  return items.get(id) ?? "missing";
});

/** A slow query, for a navigation abandoned while it loads. */
export const getSlow = query(async () => {
  ran("getSlow");
  await pause(1200);
  return `slow ${state.runs["getSlow:remote"] ?? 0}`;
});

export const clock = query.live(async function* clockTicks() {
  ran("clock");
  // Only the browser's streams: the server render reads the first value and stops.
  const stream = getRequestEvent().isRemoteRequest ? openStream() : undefined;
  let tick = 0;
  try {
    while (true) {
      tick += 1;
      yield tick;
      // oxlint-disable-next-line eslint/no-await-in-loop -- a live query pushes a value, then waits for the next
      await pause(250);
    }
  } finally {
    if (stream !== undefined) {
      state.liveStreams.delete(stream);
    }
  }
});

class TodoLocked extends Schema.TaggedError<TodoLocked>()("TodoLocked", {}) {}

/** Fails with an Error that has no _tag: the demo's handleError hook adds nothing to it. */
export const failsPlain = query(async () => {
  ran("failsPlain");
  await pause(20);
  throw new Error("plain failure");
});

/** Fails with error(...): its body reaches the page as it is. */
export const failsNotFound = query(async () => {
  ran("failsNotFound");
  await pause(20);
  error(404, "No such todo");
});

/** Fails with a tagged error: the demo's handleError hook adds its tag to the body. */
export const failsTagged = query(async () => {
  ran("failsTagged");
  await pause(20);
  throw new TodoLocked();
});

/** The request's x-probe header, read after an await: shows which request a run belongs to. */
export const whoami = query("unchecked", async (tag: string) => {
  ran(`whoami-${tag}`);
  const before = getRequestEvent().request.headers.get("x-probe");
  // A different pause per request, so concurrent requests interleave.
  await pause(5 + ((before?.codePointAt(before.length - 1) ?? 0) % 20));
  const after = getRequestEvent().request.headers.get("x-probe");
  return { after, before, tag };
});
