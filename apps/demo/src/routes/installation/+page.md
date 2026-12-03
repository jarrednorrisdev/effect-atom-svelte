---
title: Installation
description: Install the package, turn on Svelte's async mode and add a registry.
---

<script>
  import Aside from "#lib/docs/aside.svelte";
  import InstallCommand from "#lib/docs/install-command.svelte";
</script>

Setting up takes three steps: install the packages, turn on Svelte's experimental async support for the async hooks, and put a registry at the root of your app. [Your first atom](/first-atom) uses neither async hook, so it needs only the first and last.

## Install the packages

effect-atom-svelte needs `effect` 4.1.x or 4.2.x alongside it. Atoms come from `effect/reactivity`, which is part of `effect` itself. The commands pin `effect@~4.2.0`: the bindings use parts of Effect's atom registry that aren't public API, and a minor release of Effect can change those without notice. So the library's peer range lists only the minor releases its tests pass on. A daily CI run tests each new one, such as 4.3, and a release of effect-atom-svelte adds it to the range once the tests pass. For Effect 4.0, use effect-atom-svelte 0.4 (and effect-atom-svelte-devtools 0.3).

<InstallCommand />

The app must load one copy of `effect`. See [Two copies of effect](/troubleshooting#two-copies-of-effect) if a monorepo gives it two.

## Turn on async mode

The async hooks (`useAtomSuspense`, `useAtomResult`) depend on Svelte's experimental async support. `RegistryProvider`, `useAtom`, `useAtomValue` and the other hooks work without it, on the server too, so you can skip this step until you await an atom. `HydrationBoundary` works without it but can't update atoms that already exist while the page hydrates. SvelteKit 3 reads Svelte's options from `vite.config.ts`, so add `compilerOptions` to the options you already pass to `sveltekit()`:

*Example* (Turning on experimental async in SvelteKit 3)

```ts
// vite.config.ts
import adapter from "@sveltejs/adapter-auto";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    sveltekit({
      adapter: adapter(),
      compilerOptions: { experimental: { async: true } },
    }),
  ],
});
```

SvelteKit 2 reads them from `svelte.config.js` instead: put the same `compilerOptions` in its exported config. Without SvelteKit, see [Plain Svelte](#plain-svelte-no-sveltekit). SvelteKit's `experimental: { remoteFunctions: true }` is not needed here; turn it on only if your app uses remote functions, as `remoteQueryAtom` does.

## Add a registry

An atom doesn't hold a value itself. It describes how to compute one, and an *atom registry* stores the values. Every hook reads from the nearest registry above it, so put a `RegistryProvider` around your whole app:

*Example* (Providing a registry from the root layout)

```svelte
<!-- src/routes/+layout.svelte -->
<script lang="ts">
  import { RegistryProvider } from "effect-atom-svelte";

  const { children } = $props();
</script>

<RegistryProvider>{@render children()}</RegistryProvider>
```

In the browser, one registry lives for the whole visit. On the server, the provider creates one for each request, so visitors never see each other's state: see [One registry per request](/server-rendering#one-registry-per-request).

<Aside type="danger" title="Always provide a registry when you render on the server">

Without a provider, the browser falls back to a shared default registry, but the server throws `No AtomRegistry in context`.

</Aside>

### Registry options

Most apps need no options. Two are worth knowing from the start:

| Option | Does |
| --- | --- |
| `initialValues` | Starting values, as `[atom, value]` pairs, such as data from a `load` function. An effect or stream atom given one still runs when it is first read in the browser, unless its entry sets [`skipInitialRun`](/hydration#hydrationboundary). See [Starting atoms from request data](/sveltekit#starting-atoms-from-request-data). |
| `registry` | An existing registry to provide instead of creating one, such as one a test made. You dispose of it yourself, and it can't be combined with the options that shape a new registry. On the server, never pass one that outlives the request: see [One registry per request](/server-rendering#one-registry-per-request). |

The rest come up later: `defaultIdleTTL` in [Lifetimes](/lifetimes#keeping-atoms-alive), and `revalidateOnHydrate` in [Hydration](/hydration#running-again-after-hydration). [RegistryProvider](/reference#RegistryProvider) in the API reference lists them all. The provider reads its props once, when it creates the registry: changing `initialValues` or another prop later doesn't change the registry or create a new one.

To provide a registry from a component's script instead of its markup, call `provideRegistry` with the same options. It returns the registry.

## Plain Svelte (no SvelteKit)

effect-atom-svelte doesn't depend on SvelteKit. Only `effect-atom-svelte/sveltekit` (the `handleError` hooks, `useUnsavedChangesGuard` and `remoteQueryAtom`) is specific to it, and you can leave it out. Without SvelteKit:

- *Async mode, for the async hooks.* Pass `compilerOptions: { experimental: { async: true } }` to `svelte()` from `@sveltejs/vite-plugin-svelte`.
- *The registry.* Wrap your root component's markup in `RegistryProvider`, as you would the root layout.
- *Server rendering.* Await `render` from `svelte/server`: it waits for the async work in your components, then returns the page's `head` and `body`. The results for [hydration](/hydration) are written into `head`, so put it in the page's `<head>`. In the browser, start the app with `hydrate` from `svelte` instead of `mount`.

A client-only app needs none of the server rendering setup. It still needs async mode for `useAtomSuspense` and `useAtomResult`.
