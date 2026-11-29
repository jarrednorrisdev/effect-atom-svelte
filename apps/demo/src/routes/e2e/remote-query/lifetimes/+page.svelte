<!-- Mounts and unmounts readers, and counts the atoms' nodes through the Inspector. -->
<script lang="ts">
  import { getRegistry } from "effect-atom-svelte";
  import { inspect } from "effect-atom-svelte/inspector";

  import { keptTodosAtom, todosAtom } from "../atoms.ts";
  import { getTodos } from "../fixtures.remote.ts";
  import Reader from "./reader.svelte";

  const registry = getRegistry();
  const counts = { added: 0, built: 0, finalized: 0, removed: 0 };
  Reflect.set(globalThis, "remoteQueryCounts", counts);
  const watched = new Set<unknown>([todosAtom, keptTodosAtom]);
  $effect(() =>
    inspect(registry).subscribe((event) => {
      if (!watched.has(event.node.atom)) {
        return;
      }
      if (event._tag === "Built") {
        counts.built += 1;
      }
      if (event._tag === "Finalized") {
        counts.finalized += 1;
      }
      if (event._tag === "NodeAdded") {
        counts.added += 1;
      }
      if (event._tag === "NodeRemoved") {
        counts.removed += 1;
      }
    })
  );
  let plain = $state(false);
  let kept = $state(false);
</script>

<h1>lifetimes</h1>
<button onclick={() => (plain = !plain)}>toggle todos</button>
<button onclick={() => (kept = !kept)}>toggle kept</button>
<button onclick={() => getTodos().set(["set while kept"])}>set todos</button>
{#if plain}
  <Reader atom={todosAtom} name="todos" />
{/if}
{#if kept}
  <Reader atom={keptTodosAtom} name="kept" />
{/if}
