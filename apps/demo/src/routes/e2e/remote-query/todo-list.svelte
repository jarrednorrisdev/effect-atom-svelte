<!-- Reads todosAtom (getTodos), and has a button for each way SvelteKit can change the query. -->
<script lang="ts" module>
  // Counts across pages, so the texts added on two pages differ.
  let added = 0;
</script>

<script lang="ts">
  import { refreshAll } from "$app/navigation";
  import {
    useAtomRefresh,
    useAtomResult,
    useAtomSubscribe,
  } from "effect-atom-svelte";

  import { todosAtom } from "./atoms.ts";
  import { describe } from "./describe.ts";
  import {
    addTodo,
    addTodoRequested,
    failNextTodos,
    getTodos,
  } from "./fixtures.remote.ts";

  const todos = await useAtomResult(todosAtom);
  const refresh = useAtomRefresh(todosAtom);
  // Every state the atom takes in the browser, in order, for the tests.
  const history: string[] = [];
  Reflect.set(globalThis, "todosHistory", history);
  useAtomSubscribe(todosAtom, (result) => history.push(describe(result)), {
    immediate: true,
  });
  // What SvelteKit's own reader of the query renders, flush by flush, to compare with the atom.
  const kitTodos = getTodos();
  const kitHistory: string[] = [];
  Reflect.set(globalThis, "kitTodosHistory", kitHistory);
  $effect.pre(() => {
    kitHistory.push(kitTodos.current?.join(", ") ?? "");
  });
  const next = (label: string) => {
    added += 1;
    return `${label} ${added}`;
  };
</script>

<p data-testid="todos">{describe(todos.current)}</p>
<button onclick={refresh}>useAtomRefresh</button>
<button onclick={() => getTodos().refresh()}>getTodos().refresh()</button>
<button onclick={() => getTodos().set(["set by the page"])}
  >getTodos().set()</button
>
<button onclick={() => addTodo(next("single-flight"))}>addTodo</button>
<button onclick={() => addTodoRequested(next("requested")).updates(getTodos())}>
  addTodoRequested
</button>
<button
  onclick={() => {
    const text = next("optimistic");
    void addTodoRequested(text).updates(
      getTodos().withOverride((list) => [...list, `${text} (pending)`])
    );
  }}
>
  optimistic add
</button>
<button
  onclick={async () => {
    await failNextTodos();
    refresh();
  }}
>
  fail the next refresh
</button>
<button onclick={() => refreshAll()}>refreshAll</button>
