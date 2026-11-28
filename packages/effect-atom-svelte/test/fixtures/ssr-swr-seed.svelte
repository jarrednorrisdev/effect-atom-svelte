<!-- Reads two Atom.swr-wrapped serializable queries with useAtomResult. -->
<script lang="ts">
  import { RegistryProvider } from "../../src/index.ts";
  import ResultOf from "./swr-seed-reader.svelte";
  import { freshAtom, staleAtom } from "./swr-seed.ts";
</script>

<RegistryProvider>
  <ResultOf atom={freshAtom} />
  <ResultOf atom={staleAtom} />
</RegistryProvider>
