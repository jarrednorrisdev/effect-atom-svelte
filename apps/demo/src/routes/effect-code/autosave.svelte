<script lang="ts">
  import { useAtom, useAtomValue } from "effect-atom-svelte";
  import { AsyncResult } from "effect/reactivity";

  import EventLog from "#lib/docs/kit/event-log.svelte";
  import Part from "#lib/docs/kit/part.svelte";
  import Parts from "#lib/docs/kit/parts.svelte";
  import ResultChip from "#lib/docs/kit/result-chip.svelte";
  import StateBadge from "#lib/docs/kit/state-badge.svelte";

  import { autosaveAtom, autosaveWithGetAtom, draftAtom } from "./autosave.ts";
  import { saveLog } from "./drafts.ts";

  let withGet = $state(false);

  const draft = useAtom(draftAtom);
  // A getter, so the hook follows the toggle.
  const saved = useAtomValue(() =>
    withGet ? autosaveWithGetAtom : autosaveAtom
  );
</script>

<Parts columns={2}>
  <Part code label="draftAtom">
    <textarea
      aria-label="Note"
      bind:value={draft.current}
      class="w-full"
      data-testid="autosave-draft"
      placeholder="A note"
      rows="2"
    ></textarea>
    {#snippet actions()}
      <button aria-pressed={withGet} onclick={() => (withGet = !withGet)}>
        Read with get
      </button>
    {/snippet}
  </Part>
  <Part code label={withGet ? "autosaveWithGetAtom" : "autosaveAtom"}>
    <p class="mt-0">
      <StateBadge
        data-testid="autosave-state"
        result={saved.current}
        sound={false}
      />
    </p>
    {#if AsyncResult.isSuccess(saved.current)}
      {const { status, text } = $derived(saved.current.value)}
      <ResultChip
        data-testid="autosave-progress"
        kind="message"
        tone={status === "saving" ? "running" : "success"}
      >
        {status === "saving" ? "Saving" : "Saved"} “{text}”
      </ResultChip>
    {:else}
      <p class="text-muted-foreground m-0">Nothing saved yet.</p>
    {/if}
  </Part>
</Parts>
<div class="mt-3">
  <EventLog
    code
    data-testid="autosave-log"
    empty="No save yet."
    entries={saveLog.entries}
    label="Drafts.save"
    max={6}
  />
</div>
