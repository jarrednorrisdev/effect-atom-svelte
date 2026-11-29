---
"effect-atom-svelte": patch
"effect-atom-svelte-devtools": patch
---

Correct the API docs that ship with the packages, as editors show them on hover, and the package READMEs. The hooks say they hold an atom, instead of "mounted" or "kept alive"; `useAtomSet` says how concurrent `Atom.fn` calls settle, and that `Atom.Interrupt` and `Atom.Reset` don't stop them; `useAtomResult` and `useAtomSuspense` say when a hydrated atom runs again in the browser, and that they must be called before a component's first `await`; `HydrationBoundary` says an effect or stream atom it hydrates runs again once read unless it sets `skipInitialRun`; and the form docs say which errors clear when. The README says only the async hooks need Svelte's experimental async. The "This atom value is read-only" error also names `useAtomResult`.
