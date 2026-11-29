/**
 * The registry that hooks read from, and how a component tree gets one.
 *
 * @since 0.1.0
 */
import { AtomRegistry } from "effect/reactivity";
import { BROWSER, DEV } from "esm-env";
import { createContext } from "svelte";

import { disposeRegistry } from "./internal/disposal.ts";
import { setRevalidateOnHydrate } from "./internal/hydration.ts";
import { track } from "./internal/registries.ts";
import { onTeardownAfterChildren } from "./internal/teardown.svelte.ts";
import { troubleshooting } from "./internal/troubleshooting.ts";

/**
 * Options for a registry created by `provideRegistry` or `RegistryProvider`: the options of
 * Effect's `AtomRegistry.make`, all optional.
 *
 * - `initialValues`: pairs of an atom and its starting value, such as `[[tokenAtom, token]]`. An
 *   entry can take options as a third element, as `Atom.initialValue(atom, value, options)` makes:
 *   `{ skipInitialRun: true }` keeps an effect or stream atom's value instead of running it on
 *   mount. The registry disposes of an atom nothing reads, starting value included, so give an
 *   atom that is read later `Atom.keepAlive`.
 * - `scheduleTask`: schedules the registry's deferred work, such as disposing of atoms nobody
 *   reads. It takes a task and returns a function that cancels it.
 * - `defaultIdleTTL`: in milliseconds, how long an atom nobody reads is kept before it is disposed
 *   of, for atoms without an idle TTL of their own. Without it, such atoms are disposed of shortly
 *   after their last reader goes.
 * - `timeoutResolution`: in milliseconds, how finely idle timeouts are grouped. Defaults to half
 *   of `defaultIdleTTL`, or 1000.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export type RegistryOptions = NonNullable<
  Parameters<typeof AtomRegistry.make>[0]
>;

const [getContextRegistry, setContextRegistry, hasContextRegistry] =
  createContext<AtomRegistry.AtomRegistry>();

let browserRegistry: AtomRegistry.AtomRegistry | undefined;

/**
 * Returns the registry from the nearest `provideRegistry` or `RegistryProvider`. Call it while a
 * component initializes, as Svelte reads context only then, and keep the registry it returns for
 * later, such as for an event handler.
 *
 * In the browser a shared default registry is used when none is provided. On the server there is
 * no default: one module-level registry would share atom state between concurrent requests.
 *
 * **Example** (Writing an atom from code that is not reactive)
 *
 * ```ts
 * import { getRegistry } from "effect-atom-svelte";
 * import { countAtom } from "./atoms.ts";
 *
 * const registry = getRegistry(); // while the component initializes
 * const reset = () => registry.set(countAtom, 0);
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category registry
 */
export const getRegistry = (): AtomRegistry.AtomRegistry => {
  if (hasContextRegistry()) {
    return getContextRegistry();
  }
  if (!BROWSER) {
    throw new Error(
      `No AtomRegistry in context. Wrap the app in <RegistryProvider> so each server request gets its own registry. ${troubleshooting("no-atomregistry-in-context")}`
    );
  }
  if (browserRegistry === undefined) {
    browserRegistry = AtomRegistry.make();
    if (DEV) {
      track(browserRegistry);
    }
  }
  return browserRegistry;
};

/**
 * The options `provideRegistry` and `RegistryProvider` take whether they create a registry or are
 * given one.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface ProvideRegistryCommon {
  /**
   * Run server-rendered async atoms again once the page has hydrated. Defaults to `false`: on a
   * page rendered per request the server's result is milliseconds old. Set it on a prerendered
   * page, whose results are as old as the build. It applies to atoms the hooks hydrate, not to a
   * `HydrationBoundary`'s. Children inherit it; the async hooks' own option overrides it.
   * `@effect/atom-react` runs every hydrated effect or stream atom again unless the atom sets
   * `skipInitialRun`.
   */
  readonly revalidateOnHydrate?: boolean | undefined;
}

/**
 * Provides a registry made elsewhere. The `AtomRegistry.make` options apply only to a registry the
 * provider creates, so they are not accepted here.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface ProvideExistingRegistry extends ProvideRegistryCommon {
  /** An existing registry to provide instead of creating one. The caller disposes of it. */
  readonly registry: AtomRegistry.AtomRegistry;
  readonly initialValues?: undefined;
  readonly scheduleTask?: undefined;
  readonly timeoutResolution?: undefined;
  readonly defaultIdleTTL?: undefined;
}

/**
 * Creates a registry with the `AtomRegistry.make` options, owned by the component.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface ProvideNewRegistry
  extends RegistryOptions, ProvideRegistryCommon {
  readonly registry?: undefined;
}

/**
 * Options for `provideRegistry` and `RegistryProvider`: an existing `registry`, or the options for
 * a new one, not both (JND-61).
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export type ProvideRegistryOptions =
  | ProvideExistingRegistry
  | ProvideNewRegistry;

/**
 * Puts a registry in context for this component and its children.
 *
 * A registry created here is owned by the component and disposed of with it, which on the server
 * means at the end of the request. A registry passed in is left for the caller to dispose of.
 * In the browser, a finalizer that throws while the provider disposes of its registry is reported
 * as an uncaught error after teardown, rather than thrown into Svelte's teardown.
 *
 * **Example** (Giving the app a registry from the root layout)
 *
 * ```ts
 * import { provideRegistry } from "effect-atom-svelte";
 *
 * // In src/routes/+layout.svelte: one registry per server request,
 * // disposed of when the request ends
 * provideRegistry();
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category registry
 */
export const provideRegistry = (
  options: ProvideRegistryOptions = {}
): AtomRegistry.AtomRegistry => {
  const {
    defaultIdleTTL,
    initialValues,
    registry: provided,
    revalidateOnHydrate,
    scheduleTask,
    timeoutResolution,
  } = options;
  // Picked one by one, as RegistryProvider passes its props here, children included.
  const registryOptions: RegistryOptions = {
    defaultIdleTTL,
    initialValues,
    scheduleTask,
    timeoutResolution,
  };
  if (
    provided &&
    Object.values(registryOptions).some((value) => value !== undefined)
  ) {
    // The types rule this out; a caller without them would otherwise lose the options silently.
    throw new Error(
      `provideRegistry takes an existing registry or options for a new one, not both. Apply initialValues to the existing registry yourself. ${troubleshooting("provideregistry-takes-an-existing-registry-or-options-for-a-new-one-not-both")}`
    );
  }
  const registry = provided ?? AtomRegistry.make(registryOptions);
  setContextRegistry(registry);
  if (revalidateOnHydrate !== undefined) {
    setRevalidateOnHydrate(revalidateOnHydrate);
  }
  // Not onDestroy: in the browser it never runs for a component destroyed while its script awaits.
  if (!provided) {
    onTeardownAfterChildren(() => {
      disposeRegistry(registry);
    });
  }
  if (DEV && BROWSER) {
    // For developer tools to find (effect-atom-svelte/inspector).
    onTeardownAfterChildren(track(registry));
  }
  return registry;
};
