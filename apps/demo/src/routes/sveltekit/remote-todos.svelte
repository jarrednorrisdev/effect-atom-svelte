<script lang="ts">
  import {
    useAtomRefresh,
    useAtomResult,
    useAtomValue,
  } from "effect-atom-svelte";

  import ResultHistory from "#lib/docs/kit/result-history.svelte";
  import StateBadge from "#lib/docs/kit/state-badge.svelte";

  import { countAtom, todosAtom } from "./todo-atoms.ts";
  import { addTodo } from "./todos.remote.ts";

  // On a page rendered per request, the server waits for the query and the
  // browser starts from its result.
  const todos = await useAtomResult(todosAtom);
  const count = useAtomValue(countAtom);
  // Calls getTodos().refresh().
  const refresh = useAtomRefresh(todosAtom);

  const counted = (n: number) => (n === 1 ? "1 todo" : `${n} todos`);

  let text = $state("");
  const add = async () => {
    try {
      await addTodo(text);
      text = "";
    } catch {
      // The command failed, so the list is unchanged: keep the text to send again.
    }
  };
</script>

<form
  onsubmit={(event) => {
    event.preventDefault();
    void add();
  }}
>
  <input aria-label="New todo" bind:value={text} maxlength="40" required />
  <button>Add</button>
  <button onclick={refresh} type="button">Refresh</button>
</form>
<div class="flex flex-wrap items-baseline gap-4">
  <StateBadge data-testid="remote-todos-state" result={todos.current} />
  {#if count.current._tag === "Success"}
    <output data-testid="remote-todos-count"
      >{counted(count.current.value)}</output
    >
  {/if}
</div>
{#if todos.current._tag === "Success"}
  <ul data-testid="remote-todos">
    {#each todos.current.value as todo, index (index)}
      <li>{todo}</li>
    {/each}
  </ul>
{/if}
<ResultHistory
  data-testid="remote-todos-history"
  format={(list) => counted(list.length)}
  result={todos.current}
/>
