import { remoteQueryAtom } from "effect-atom-svelte/sveltekit";
import { AsyncResult, Atom } from "effect/reactivity";

import { getTodos } from "./todos.remote.ts";

// Atom<AsyncResult<ReadonlyArray<string>, App.Error>>, following getTodos.
export const todosAtom = remoteQueryAtom(() => getTodos());

// Other atoms build on it as on any atom.
export const countAtom = Atom.make((get) =>
  AsyncResult.map(get(todosAtom), (todos) => todos.length)
);
