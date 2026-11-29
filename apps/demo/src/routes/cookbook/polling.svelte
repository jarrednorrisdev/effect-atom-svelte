<script module lang="ts">
  import { Atom } from "effect/reactivity";

  import { TodosRpc } from "#lib/clients.ts";

  // Fetches the list again on every tick of the signal below.
  // withServerValueInitial keeps the timer off the server, which would
  // otherwise run it until the render ended.
  const polledTodosAtom = TodosRpc.query("listTodos", undefined).pipe(
    Atom.makeRefreshOnSignal(
      // Changes every three seconds while something reads it.
      Atom.readable((get) => {
        let ticks = 0;
        const interval = setInterval(() => {
          ticks += 1;
          get.setSelf(ticks);
        }, 3000);
        get.addFinalizer(() => clearInterval(interval));
        return ticks;
      })
    ),
    Atom.withServerValueInitial
  );
</script>

<script lang="ts">
  import { useAtomValue } from "effect-atom-svelte";

  import FlashValue from "#lib/docs/kit/flash-value.svelte";
  import ResultHistory from "#lib/docs/kit/result-history.svelte";
  import StateBadge from "#lib/docs/kit/state-badge.svelte";

  const polled = useAtomValue(polledTodosAtom);
</script>

<div class="flex flex-wrap items-center gap-3">
  {#if polled.current._tag === "Success"}
    <p data-testid="polled">
      {polled.current.value.length} todos, checked at
      <FlashValue
        value={new Date(polled.current.timestamp).toLocaleTimeString()}
      />
    </p>
  {:else if polled.current._tag === "Failure"}
    <p>Could not check the todos.</p>
  {:else}
    <p aria-busy="true">Checking…</p>
  {/if}
  <StateBadge
    data-testid="polled-state"
    result={polled.current}
    sound={false}
  />
</div>
<ResultHistory
  data-testid="polled-history"
  format={(todos) => (Array.isArray(todos) ? `${todos.length} todos` : "")}
  label="Checks"
  reserve
  result={polled.current}
/>
