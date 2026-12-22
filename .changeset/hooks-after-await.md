---
"effect-atom-svelte": patch
---

On Svelte 5.62 or later, `useAtomResult` and `useAtomSuspense` start from the server's result wherever the script calls them. Before, a hook called after the script's first top-level `await` missed it, so its atom ran again in the browser. Svelte fixed this ([sveltejs/svelte#19698](https://github.com/sveltejs/svelte/pull/19698)), so there is nothing to change in your code. Older versions of Svelte still work, and the development warning for a missed result now says to upgrade.
