/**
 * Atoms scoped to a component subtree.
 *
 * @since 0.1.0
 */
import type { Atom } from "effect/reactivity";
import { createContext } from "svelte";

import { troubleshooting } from "./internal/troubleshooting.ts";

/**
 * Marks a value as a `ScopedAtom`: every scoped atom has this key, set to this same string, as
 * Effect's own types carry a type id.
 *
 * @stability unstable
 * @since 0.1.0
 * @category type ids
 */
export const TypeId = "~effect-atom-svelte/ScopedAtom" as const;

/**
 * The type of `TypeId`.
 *
 * @stability unstable
 * @since 0.1.0
 * @category type ids
 */
export type TypeId = typeof TypeId;

/**
 * An atom created per component subtree. `provide` builds it once in a parent and puts it in
 * context; `use` reads it in descendants. `provide` takes the factory's input, which may be left
 * out when the factory's input is optional.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface ScopedAtom<A extends Atom.Atom<unknown>, Input = never> {
  readonly [TypeId]: TypeId;
  readonly provide: [Input] extends [never]
    ? () => A
    : undefined extends Input
      ? (input?: Input) => A
      : (input: Input) => A;
  readonly use: () => A;
}

/**
 * Options for `ScopedAtom.make`.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface MakeOptions {
  /** A name for error messages, such as the one thrown when `use` finds no provider. */
  readonly name?: string | undefined;
}

/**
 * Creates a scoped atom from a factory, which runs once per providing component.
 *
 * Each provider gets its own atom, so a factory that makes a serializable atom gives every copy of
 * one input the same key: two providers given the same input make two atoms with one key, and the
 * server render throws once both are read with `useAtomResult` or `useAtomSuspense`. For a value
 * from the server, return a family's
 * atom instead, `ScopedAtom.make((id: string) => userAtom(id))`, so every provider of one input
 * holds the same atom.
 *
 * **Example** (A counter per subtree, started from an input)
 *
 * ```ts
 * import { ScopedAtom } from "effect-atom-svelte";
 * import { Atom } from "effect/reactivity";
 *
 * export const Counter = ScopedAtom.make((start: number) => Atom.make(start), {
 *   name: "Counter",
 * });
 * // A parent's script calls Counter.provide(0); descendants call Counter.use()
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category constructors
 */
export const make = <A extends Atom.Atom<unknown>, Input = never>(
  f: (() => A) | ((input: Input) => A),
  options?: MakeOptions
): ScopedAtom<A, Input> => {
  const [get, set, has] = createContext<A>();
  const provide = (...args: [] | [Input]): A => {
    if (args.length === 1) {
      return set(f(args[0]));
    }
    // SAFETY: `provide`'s type allows no input only when `Input` is never or includes undefined, so
    // `f` is the factory without input or one whose input is optional.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the union of factories can't be narrowed by the argument count
    return set((f as () => A)());
  };
  return {
    [TypeId]: TypeId,
    // SAFETY: `provide` takes no input or one, which every branch of the conditional type accepts;
    // TypeScript can't pick a branch while `Input` is generic.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the conditional type can't be narrowed for a generic `Input`
    provide: provide as ScopedAtom<A, Input>["provide"],
    use: () => {
      if (!has()) {
        const name = options?.name;
        const named = name !== undefined && name !== "";
        const which = named ? `ScopedAtom "${name}"` : "ScopedAtom";
        const call = named ? `${name}.provide()` : "its provide()";
        throw new Error(
          `${which} used outside of the component that provides it. Call ${call} in a parent component's script. ${troubleshooting("used-outside-of-the-component-that-provides-it")}`
        );
      }
      return get();
    },
  };
};
