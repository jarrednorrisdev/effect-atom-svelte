---
"effect-atom-svelte": minor
---

Add `remoteQueryAtom` to `effect-atom-svelte/sveltekit` (unstable): it turns a SvelteKit 3 remote `query` or `query.live` into an atom that follows every change SvelteKit makes to it — a refresh, a `.set()`, a command's single-flight update, an optimistic `withOverride` and live pushes — and starts in the browser from the result the server render sent. In development, reading one with `useAtomValue` on the server warns that the server renders `Initial`.
