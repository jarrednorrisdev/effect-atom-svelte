<!-- Queries that fail during the server render. The demo's handleError adds a tagged error's tag. -->
<script lang="ts">
  import { Cause, Option } from "effect";
  import { useAtomResult } from "effect-atom-svelte";

  import {
    failsNotFoundAtom,
    failsPlainAtom,
    failsTaggedAtom,
  } from "../atoms.ts";
  import { describe } from "../describe.ts";

  const plain = await useAtomResult(failsPlainAtom);
  const notFound = await useAtomResult(failsNotFoundAtom);
  const tagged = await useAtomResult(failsTaggedAtom);
  const tagOf = (result: typeof tagged.current) =>
    result._tag === "Failure"
      ? Option.getOrUndefined(Cause.findErrorOption(result.cause))?.tag
      : undefined;
</script>

<h1>errors</h1>
<p data-testid="plain">{describe(plain.current)}</p>
<p data-testid="not-found">{describe(notFound.current)}</p>
<p data-testid="tagged">{describe(tagged.current)}</p>
<!-- Markup that branches on the tag: the server renders the other branch. -->
{#if tagOf(tagged.current) === "TodoLocked"}
  <p data-testid="locked">locked</p>
{:else}
  <p data-testid="not-locked">not locked</p>
{/if}
