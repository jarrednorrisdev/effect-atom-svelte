---
"effect-atom-svelte": patch
---

A `HydrationBoundary` no longer runs a hydrated atom's effect again during the server render. An effect or stream atom whose `Success` or `Failure` a `load` function dehydrated now renders that result on the server without repeating the request, as it did before Effect 4.1, with or without `skipInitialRun`. A promise-encoded `Initial` (`Hydration.dehydrate(registry, { encodeInitialAs: "promise" })`) is still waited for during the render, and so is a stream's `Success` that is still waiting when read with `useAtomResult` or `useAtomSuspense` and `suspendOnWaiting: true`: the stream runs again, and the settled result is what the server renders and sends. The browser is unchanged: there, the atom runs again once read unless its `Atom.serializable` sets `skipInitialRun: true`.
