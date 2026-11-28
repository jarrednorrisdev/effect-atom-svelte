---
"effect-atom-svelte": patch
---

`useAtomSubscribe` no longer breaks its component when the atom's first computation throws, such as a derived atom parsing bad input. The error is left to the atom's readers, as in `@effect/atom-react`, and the callback hears the atom once it recovers. With `immediate`, the error still reaches the component, since there is no value to call the callback with.
