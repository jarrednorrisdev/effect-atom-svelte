// Which atoms remoteQueryAtom made, so the hooks can warn about reading one in a way that renders
// Initial on the server. Internal: not exported from the package. Kept apart from SvelteKit.ts so
// the hooks don't import SvelteKit.

import type { Atom } from "effect/reactivity";

// An own enumerable property, so the copies Atom.keepAlive, Atom.withLabel and the like make keep it.
const marker = Symbol.for("effect-atom-svelte/remoteQueryAtom");

/** Records an atom made by remoteQueryAtom. */
export const markRemoteQueryAtom = (atom: Atom.Atom<unknown>): void => {
  Reflect.set(atom, marker, true);
};

/** Whether remoteQueryAtom made this atom, or it is a copy of one. */
export const isRemoteQueryAtom = (atom: Atom.Atom<unknown>): boolean =>
  Object.hasOwn(atom, marker);
