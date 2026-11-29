// Follows Svelte state that lives outside any component, such as a SvelteKit remote query's.
// Internal: not exported from the package.
import { untrack } from "svelte";

/**
 * Runs `read` in a pre effect of its own root, so it is owned by no component, and calls `changed`
 * after every run, untracked. Returns the function that stops it. The effect's first run waits for
 * Svelte's next flush, and during a navigation's fork for the fork to commit, so a caller that needs
 * a value sooner reads it itself.
 */
export const follow = (read: () => void, changed: () => void): (() => void) =>
  $effect.root(() => {
    $effect.pre(() => {
      read();
      untrack(changed);
    });
  });
