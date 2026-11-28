---
"effect-atom-svelte": minor
"effect-atom-svelte-devtools": minor
---

Move to Effect 4.1: the `effect` peer range is now `~4.1.0`, so upgrade `effect` to 4.1 alongside this release. The devtools need `effect-atom-svelte` 0.5.

`useAtomInitialValues` takes the entries Effect 4.1's `Atom.initialValue` makes, options included, as `RegistryProvider`'s `initialValues` already does. Give an effect or stream atom `Atom.initialValue(atom, value, { skipInitialRun: true })` to keep the value in the browser instead of running the atom again on mount, as for data a `load` function already fetched. It runs once it is refreshed.
