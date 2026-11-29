<!-- Which request each query ran for, to check that concurrent renders don't share results. -->
<script lang="ts">
  import { useAtomResult } from "effect-atom-svelte";

  import { whoamiAtom } from "../atoms.ts";

  const one = await useAtomResult(whoamiAtom("one"));
  const two = await useAtomResult(whoamiAtom("two"));
  const show = (result: typeof one.current) =>
    result._tag === "Success"
      ? `${result.value.tag}:${result.value.before}:${result.value.after}`
      : result._tag;
</script>

<p data-testid="one">{show(one.current)}</p>
<p data-testid="two">{show(two.current)}</p>
