<script lang="ts">
  import { useAtomSet, useAtomValue } from "effect-atom-svelte";

  import Part from "#lib/docs/kit/part.svelte";
  import Parts from "#lib/docs/kit/parts.svelte";
  import ResultChip from "#lib/docs/kit/result-chip.svelte";
  import StateBadge from "#lib/docs/kit/state-badge.svelte";

  import ToastsLog from "./toasts-log.svelte";
  import { toastsAtom } from "./toasts.ts";
  import { deleteAtom, saveAtom } from "./todos.ts";

  const toasts = useAtomValue(toastsAtom);
  const saving = useAtomValue(saveAtom);
  const deleting = useAtomValue(deleteAtom);
  const save = useAtomSet(saveAtom);
  const remove = useAtomSet(deleteAtom);
</script>

<Parts columns={2}>
  <Part code label="saveAtom · deleteAtom">
    <div class="grid gap-2">
      <p class="m-0 flex flex-wrap items-center gap-2">
        <button onclick={() => save("milk")}>Save “milk”</button>
        <StateBadge data-testid="toasts-save-state" result={saving.current} />
      </p>
      <p class="m-0 flex flex-wrap items-center gap-2">
        <button onclick={() => remove("eggs")}>Delete “eggs”</button>
        <StateBadge
          data-testid="toasts-delete-state"
          result={deleting.current}
        />
      </p>
    </div>
  </Part>
  <Part
    code
    count={toasts.current.length}
    countLabel="toasts"
    label="toastsAtom"
  >
    <div class="flex flex-col items-start gap-2" data-testid="toasts-list">
      {#each toasts.current as toast (toast.id)}
        <ResultChip kind="message" role="status" tone="success">
          {toast.text}
        </ResultChip>
      {:else}
        <p class="text-muted-foreground m-0">No toasts.</p>
      {/each}
    </div>
  </Part>
</Parts>
<div class="mt-3">
  <ToastsLog />
</div>
