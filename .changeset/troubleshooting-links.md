---
"effect-atom-svelte": patch
---

More error messages and development warnings end with a link to their entry on the [troubleshooting page](https://atom.jarrednorris.dev/troubleshooting): a scoped atom's `use()` outside its provider, `useAtomSet` waiting for `Atom.Reset`, an async hook meeting an atom that has not started on the server, `RegistryProvider`'s props changing, and a serializable atom's result that doesn't encode or decode with its schema. The warning for a plain read on the server of a serializable atom still running now links to a new entry there, instead of to the Hydration page.
