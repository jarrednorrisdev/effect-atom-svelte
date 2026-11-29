<script lang="ts">
  // Not part of the example's code: logs each toast as it comes and goes, by following
  // toastsAtom in the page's registry.
  import { getRegistry } from "effect-atom-svelte";
  import { onMount } from "svelte";

  import EventLog from "#lib/docs/kit/event-log.svelte";
  import { EventLogState } from "#lib/docs/kit/event-log.svelte.ts";

  import { toastsAtom } from "./toasts.ts";
  import type { Toast } from "./toasts.ts";

  const registry = getRegistry();
  const log = new EventLogState({ limit: 8, separate: true });

  onMount(() => {
    let before: readonly Toast[] = registry.get(toastsAtom);
    return registry.subscribe(toastsAtom, (toasts) => {
      for (const toast of toasts) {
        if (!before.some((old) => old.id === toast.id)) {
          log.add(`${toast.text} shown`, { tone: "success" });
        }
      }
      for (const toast of before) {
        if (!toasts.some((now) => now.id === toast.id)) {
          log.add(`${toast.text} dismissed`, { tone: "idle" });
        }
      }
      before = toasts;
    });
  });
</script>

<EventLog
  data-testid="toasts-log"
  empty="No toast yet."
  entries={log.entries}
  label="toastsAtom's changes"
  max={6}
/>
