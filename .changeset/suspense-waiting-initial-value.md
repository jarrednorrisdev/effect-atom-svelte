---
"effect-atom-svelte": patch
---

On the server, `useAtomSuspense` with `suspendOnWaiting` renders a still-waiting value from `useAtomInitialValues` as is, as `useAtomResult` already does, instead of running the atom and waiting for it. With a synchronous effect, that wait never ended and the server render hung.
