---
"effect-atom-svelte": patch
---

`useAtomResult` and `useAtomSuspense` now send the server's result for an `AtomRpc` or `AtomHttpApi` query with both a `serializationKey` and a `staleTime`, and for any serializable atom wrapped in `Atom.swr`. The wrapper isn't serializable itself, so before, the browser fetched the query again while hydrating. The hooks now send the result under the wrapped atom's key, and `staleTime` decides in the browser whether it's fresh, counting from when the server fetched it. A plain read on the server of such a query still running now gets the development warning that its result isn't sent, as a serializable atom's does.
