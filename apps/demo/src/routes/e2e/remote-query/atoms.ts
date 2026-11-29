import { remoteQueryAtom } from "effect-atom-svelte/sveltekit";
import { Atom } from "effect/reactivity";

import {
  clock,
  failsNotFound,
  failsPlain,
  failsTagged,
  getSlow,
  getTodo,
  getTodos,
  whoami,
} from "./fixtures.remote.ts";

export const todosAtom = remoteQueryAtom(() => getTodos());

/** The same query as todosAtom, kept while nothing reads it. */
export const keptTodosAtom = remoteQueryAtom(() => getTodos()).pipe(
  Atom.keepAlive
);

export const todoAtom = Atom.family((id: string) =>
  remoteQueryAtom(() => getTodo(id))
);

export const slowAtom = remoteQueryAtom(() => getSlow()).pipe(Atom.keepAlive);

export const clockAtom = remoteQueryAtom(() => clock());

export const failsPlainAtom = remoteQueryAtom(() => failsPlain());

export const failsNotFoundAtom = remoteQueryAtom(() => failsNotFound());

export const failsTaggedAtom = remoteQueryAtom(() => failsTagged());

export const whoamiAtom = Atom.family((tag: string) =>
  remoteQueryAtom(() => whoami(tag))
);
