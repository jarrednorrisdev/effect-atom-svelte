<!-- Atom.family over a query with an argument: two ids at once, and a reader that switches id. -->
<script lang="ts">
  import { useAtomResult } from "effect-atom-svelte";

  import { todoAtom } from "../atoms.ts";
  import { describe } from "../describe.ts";
  import { getTodo } from "../fixtures.remote.ts";

  const a = await useAtomResult(todoAtom("a"));
  const b = await useAtomResult(todoAtom("b"));
  let id = $state("a");
  const picked = await useAtomResult(() => todoAtom(id));
</script>

<h1>family</h1>
<a href="/e2e/remote-query/start">start</a>
<p data-testid="a">{describe(a.current)}</p>
<p data-testid="b">{describe(b.current)}</p>
<p data-testid="picked">{describe(picked.current)}</p>
<button onclick={() => (id = "a")}>pick a</button>
<button onclick={() => (id = "b")}>pick b</button>
<button onclick={() => (id = "c")}>pick c</button>
<button onclick={() => getTodo("b").set("Todo b, set")}>set b</button>
