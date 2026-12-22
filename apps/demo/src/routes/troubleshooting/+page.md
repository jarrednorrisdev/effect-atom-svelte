---
title: Troubleshooting
description: Common errors and surprises, what causes them and how to fix them.
---

<script>
  import Aside from "#lib/docs/aside.svelte";
</script>

Find an error under the text it shows; problems with no message are under Symptoms.

## Error messages

### "No AtomRegistry in context"

The server throws this when a hook runs with no registry above it. Every hook reads from the nearest `RegistryProvider`, and on the server there is no fallback, because one registry shared at module level would leak one visitor's state into another visitor's page.

Put a `RegistryProvider` around the whole app, in the root layout. See [Add a registry](/installation#add-a-registry).

In the browser, a component with no provider above it uses a shared default registry, so a missing provider only shows up once the page renders on the server.

### "can only be used during component initialisation"

The hooks find the registry through Svelte's context, which is only available while a component initializes. Svelte throws `lifecycle_outside_component` when a hook is called later, such as from an event handler, a `setTimeout`, or after an `await` inside a function of your own. Call hooks at the top level of the script. To use the registry later, keep what the hook returns, or call [`getRegistry()`](/cookbook#write-atoms-from-a-plain-function) at the top level and keep the registry.

### "used outside of the component that provides it"

A [scoped atom](/scoped-atoms)'s `use()` found no `provide()` above it, so the component isn't inside one that provides the atom. The message names the scoped atom when `ScopedAtom.make` was given a `name`. Call `provide()` in a component that wraps every component calling `use()`, such as the table around its rows, and call both at the top level of the script.

### Async mode is not turned on

Without async mode, Svelte reports one of two errors. The compiler rejects an `await` in markup, `$derived` or at the top level of a script:

```txt
Cannot use `await` in deriveds and template expressions, or at the top level of a component, unless the `experimental.async` compiler option is `true`
```

`useAtomResult` and `useAtomSuspense` call Svelte's `hydratable` for a serializable atom, which throws at runtime. In development the error reads:

```txt
experimental_async_required
Cannot use `hydratable(...)` unless the `experimental.async` compiler option is `true`
```

Turn on async mode in `vite.config.ts`, and in a separate Vitest config if you have one. See [Turn on async mode](/installation#turn-on-async-mode).

### "hydratable_missing_but_required"

While the page hydrates, a hook asked for the server's result for an atom the server never rendered. Svelte throws this in development. A production build only warns, then runs the atom in the browser, and the markup can mismatch.

It happens when a hook's getter picks a different serializable atom in the browser than it did on the server, usually because the choice depends on state only the browser has, such as `localStorage`. Base the first choice on state the server also has, or keep the server's choice until the component has mounted. See [A getter must pick the same atom](/hydration#a-getter-must-pick-the-same-atom).

### "Two different atoms share the serialization key"

The server rendered two atoms with the same serialization key. It sends one result per key, so it couldn't tell which atom the result belongs to. Only the server throws this, and only when both atoms are read with `useAtomResult` or `useAtomSuspense`. The browser can't treat a shared key as a mistake: a remount, as with `{#key}`, briefly has the old and the new copy alive, and the registry gives them one value.

It usually means a fixed key on an atom that has more than one copy: `Atom.serializable({ key: "todo" })` inside a family, or on an atom created in a component. Put what tells the copies apart into the key, such as the todo's id, and define atoms at module level. A scoped atom with the same input in two providers makes two atoms with one key too: provide a family's atom from it instead, as in [Scoped atoms](/hydration#scoped-atoms) on the Hydration page. For an `AtomRpc` or `AtomHttpApi` query, give each `serializationKey` to only one set of arguments.

### "doesn't encode with its schema, so it isn't sent to the browser"

In development, the server warns when a serializable atom's result doesn't encode with its schema, such as a value that fails one of the schema's checks, or a typed error the schema has no `error` for. The page still renders, but the result isn't sent, so the browser computes the atom again. Fix the schema, or the effect, so the two agree. See [Serializable atoms](/hydration#serializable-atoms).

### "doesn't decode with its schema, so the browser computes the atom again"

In development, the browser warns when a result the server sent doesn't decode with the atom's schema. The page still works, but the browser runs the atom's effect again. Either the schema's encoded form doesn't decode back, as with a transformation that only works one way, or the server and the browser use different schemas for the key, such as one picked with `import.meta.env.SSR`. Check that the schema decodes what it encodes, and that both sides define the atom the same way.

### "only useAtomResult and useAtomSuspense send an atom's result to the browser"

In development, the server warns, once per key, when `useAtomValue` or `useAtom` reads a serializable atom that is still running, such as an atom made with `Atom.serializable`, or an `AtomRpc` or `AtomHttpApi` query with a `serializationKey`. Those two hooks render what the atom holds at that moment without waiting, so its result isn't sent with the page and the browser runs the atom again.

It doesn't warn when the page sends the result some other way:

- A `HydrationBoundary` above the component has the atom's value.
- A component rendered earlier, such as a parent, reads the atom with `useAtomResult` or `useAtomSuspense`. One that does so later in the page sends the result too, but the earlier plain read still warns.

If the server should render the result, read the atom with `useAtomResult` or `useAtomSuspense`, which wait for it and send it. See [How the result travels](/hydration#how-the-result-travels). If the browser can load it, the atom doesn't need to be serializable.

### "useAtomSuspense read an atom whose server value is pending"

On the server, `useAtomSuspense` read an atom whose [server value](/server-rendering#server-values) is `Initial`, as with `Atom.withServerValueInitial`. The server never runs such an atom, so it has nothing to render. Read it inside a `<svelte:boundary>` with a `pending` snippet, which the server renders instead, or read it with `useAtomResult`.

### "read an atom that has not started on the server"

On the server, `useAtomResult` or `useAtomSuspense` read an atom whose result is `Initial` with nothing running it, such as an `Atom.fn` no one has called. Nothing would start it during the render, so instead of waiting forever, the hook rejects. Read the atom with `useAtomValue`, which renders `Initial`, or read it inside a `<svelte:boundary>` with a `pending` snippet, which the server renders instead. See [What the render waits for](/server-rendering#what-the-render-waits-for).

### "got no value from the server, so it runs again in the browser"

A `useAtomResult` or `useAtomSuspense` call came after a top-level `await` in its component's script, where Svelte before 5.62 no longer reads the results the server sent. Upgrade Svelte to 5.62 or later, or call the hook before the first `await`, awaiting several together with `Promise.all`. See [Hooks after an await](/hydration#hooks-after-an-await). The warning is shown in development only.

### "read a remoteQueryAtom on the server before its query returned"

In development, the server warns when `useAtomValue` or `useAtom` reads an atom made with [`remoteQueryAtom`](/sveltekit#remote-queries-as-atoms) before its query has returned. Those hooks don't wait, so the server's HTML shows the atom loading, while SvelteKit still sends the query's result with the page and the browser starts from it: the page changes as it hydrates. Read the atom with `await useAtomResult` or `useAtomSuspense`, so the render waits for the query.

### "remoteQueryAtom needs SvelteKit 3"

`remoteQueryAtom` follows the state SvelteKit 3's remote queries keep, and was called in an app with another version. Upgrade to SvelteKit 3 and turn on `experimental: { remoteFunctions: true }`, or hand the query's result to atoms with a [`HydrationBoundary`](/hydration#hydrationboundary).

### "remoteQueryAtom's function must return a remote query"

`remoteQueryAtom` takes a function that calls a remote `query` or `query.live`, as in `remoteQueryAtom(() => getTodos())`, and the function returned something else: a plain promise, say, or the result of a `prerender` function, which can't be refreshed. A prerendered result doesn't change, so read it with an ordinary atom, such as `Atom.make(Effect.promise(() => getPrices()))`.

### "provideRegistry takes an existing registry or options for a new one, not both"

A `RegistryProvider` or `provideRegistry` got a `registry` along with `initialValues`, `scheduleTask`, `timeoutResolution` or `defaultIdleTTL`. Those options only apply to a registry the provider creates. Pass them to `AtomRegistry.make` when you create the registry instead.

### "RegistryProvider reads its props once"

In development, a `RegistryProvider` warns when its `registry` or `revalidateOnHydrate` prop changes after it has created its registry. The provider reads its props once, so the change does nothing. To switch to a new registry, remount the provider with `{#key}`, as in [Reset state when the user changes](/cookbook#reset-state-when-the-user-changes).

It reads `initialValues` once too, without a warning when they change. To write new values into the registry during the visit, as after a sign-in, see [Values that change during the visit](/sveltekit#values-that-change-during-the-visit).

### "This atom value is read-only"

Something assigned `current` on what `useAtomValue`, `useAtomResult` or `useAtomSuspense` returned, or on what `useAtomRef` returned for a read-only ref, such as one from `map`, for example with `bind:value`. Those only read. Use `useAtom` to read and write an atom. For a ref, `useAtomRef` and `useAtomRefPropValue` read and write a writable ref or one of its properties.

### "cannot wait for Atom.Reset"

A setter from `useAtomSet` with `mode: "promise"` or `"promiseExit"` was given `Atom.Reset`. After a reset the result is `Initial`, which never settles, so the promise would never resolve. TypeScript rejects the call; this error is for one that gets past the types. Reset with a setter in the default `"value"` mode. See [Canceling and resetting](/mutations#canceling-and-resetting).

### "registry is disposed"

Something read or wrote an atom through a registry that has been disposed. A `RegistryProvider` disposes of the registry it created when it is destroyed, such as when `{#key}` remounts it. Code that kept that registry, say from [`getRegistry()`](/cookbook#write-atoms-from-a-plain-function), and uses it afterwards gets this error. Get the registry again from a component below the new provider, or stop the work when the component that started it is destroyed.

### "Service not found"

An atom from a runtime failed with a defect such as `Service not found: app/Weather`. The runtime's layer doesn't provide a service the effect uses. This often happens in tests, where a layer given through `initialValues` replaces the runtime's layer and isn't type-checked. Add the missing service to the layer. See [Replacing a runtime's layer](/testing#replacing-a-runtimes-layer).

### "Avoid calling fetch eagerly during server-side rendering"

In development, SvelteKit 3 prints this warning, `ssr_fetch_eager`, when something calls `fetch` while a page renders on the server. An async atom that calls an API does that, so the server's terminal shows the warning once for each render of a page that awaits one. Production builds don't warn, and neither does a `fetch` inside a remote function.

The warning suggests moving the `fetch` into `onMount` or a `load` function, but atoms don't need that. The hooks wait for the atom on the server, and send a serializable atom's result with the page, as `load` would (see [Hydration](/hydration)).

It does point at one real difference: unlike SvelteKit's `fetch` in `load`, this `fetch` doesn't send the visitor's cookies. See [Sending the visitor's credentials](/sveltekit#sending-the-visitors-credentials).

### Relative URLs on the server

When a page renders on the server, its queries run there too. A client built with a relative URL, such as `/api/rpc`, works in the browser, where the page's origin fills in the rest, but on the server the request fails with an `InvalidUrlError`.

Give the server an absolute URL when you build the client:

*Example* (An absolute URL on the server)

```ts
const origin = import.meta.env.SSR ? "http://localhost:3010" : "";

// In the client's protocol layer.
RpcClient.layerProtocolHttp({ url: `${origin}/api/rpc` });
```

For `AtomHttpApi`, set `baseUrl` the same way. In a real app, read the server's origin from an environment variable rather than writing it into the code.

## Symptoms

### Two copies of effect

In a monorepo, a workspace package compiled from source can get its own copy of `effect`. Most things still work across the two copies, schemas and services included, but each copy has its own `Reactivity` service: a mutation with `reactivityKeys` from one copy doesn't refresh an atom that `Atom.withReactivity` tagged with the other, so a list stays stale after a save.

Make sure the bundler loads one copy, for example with `resolve.dedupe` in `vite.config.ts`:

*Example* (Loading one copy of effect)

```ts
// vite.config.ts
export default defineConfig({
  plugins: [sveltekit()],
  resolve: { dedupe: ["effect"] },
});
```

If Vitest has a config of its own, it needs the same setting. To see how many copies are installed, ask your package manager, for example with `npm ls effect`.

### An atom loads forever, or starts over on every read

A hook that gets a new atom on every read starts it again each time. An async atom then never settles, and a writable one loses each write. Look for a new atom made where the hook reads it:

- *`Atom.make` in a getter or `$derived`.* `useAtomValue(() => Atom.make(...))` makes a new atom each time the getter runs. Define the atom at module level, or use a [family](/families) for one atom per key.
- *A family key that compares by reference.* A family returns the same atom for keys with the same contents, but a function compares by reference, so a key that holds one makes a new atom each call. See [Which keys count as the same](/families#which-keys-count-as-the-same).

### My state reset

An atom's value lives in a registry, and the registry only keeps it while something needs it. When a value goes back to its default, look for one of these:

- *Nothing was reading it.* When the last reader goes away, for example when you navigate to a page that doesn't show it, the registry disposes of the atom, and the next read starts again from the initial value. Call `useAtomMount` in a component that stays, such as the layout, to keep it while that component lives. To keep it without a component, give the atom `Atom.keepAlive` or an idle TTL, which apply in any registry. See [Lifetimes](/lifetimes#keeping-atoms-alive).
- *It was set through `initialValues`.* Atoms given a value by `RegistryProvider` are disposed like any other. Give them `Atom.keepAlive`, as in [Starting atoms from request data](/sveltekit#starting-atoms-from-request-data), or hold them with `useAtomMount` in a component below the provider, such as a child layout. `useAtomInitialValues` holds its atoms while its component lives, so call it in a component that stays, such as the layout.
- *The atom is created inside a component.* `Atom.make` in a component's script makes a new atom each time the component is created. Define atoms at module level, in `<script module>` or a `.ts` file, or use a [family](/families) or a [scoped atom](/scoped-atoms) for one atom per key or per subtree.
- *A second `RegistryProvider`.* Components below a nested provider read its registry, not the root one, and the provider disposes of its registry when it is destroyed. Keep one provider at the root unless you want a separate registry.
- *A save never finished.* A mutation called with the default `"value"` mode is interrupted when its component is destroyed, so navigating away mid-save abandons it. See [Mutations](/mutations#waiting-for-the-result).
- *The page was reloaded.* The browser's registry lasts one page load. To keep a value across reloads, store it with [`Atom.kvs`](/browser#persisting-to-localstorage) or in the URL.

The opposite can surprise too:

- *`useAtomInitialValues` applied only once.* It sets each atom once while the atom is held. A component that mounts again while something still holds the atom, or gets a new prop, doesn't set it again; once the atom has been disposed, the next component to mount sets it again. Write the atom with `useAtomSet` when the prop changes. On the server, each request sets them again.
- *Kept atoms pile up.* `Atom.keepAlive` keeps an atom for the registry's whole life. In a family, every key is an atom of its own, so each key ever used stays. Prefer an idle TTL there. See [Keeping a family's atoms](/families#keeping-a-familys-atoms).

### One visitor sees another visitor's data

Something holds per-visitor state where every request can reach it. Look for one of these:

- *Module state written on the server.* An `AtomRef`, `$state` in a `.svelte.ts` module, a store or a variable at module level is shared by every request. See [Module state is shared between visitors](/server-rendering#module-state-is-shared-between-visitors).
- *A registry that outlives the request.* A registry made at module level and passed to `RegistryProvider` serves every request. Let the provider create one. See [One registry per request](/server-rendering#one-registry-per-request).
- *A shared cache.* A prerendered page, or one a CDN keeps, is served to everyone. See [Prerender or render per request](/sveltekit#prerender-or-render-per-request).
