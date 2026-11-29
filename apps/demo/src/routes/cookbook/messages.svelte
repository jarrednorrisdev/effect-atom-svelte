<script module lang="ts">
  import { Stream } from "effect";
  import { Atom } from "effect/reactivity";

  import { events } from "./events.ts";

  const noMessages: Messages = { count: 0, latest: [] };

  // How many messages arrived, and the last five, each numbered in arrival
  // order. withServerValueInitial keeps the connection off the server.
  const messagesAtom = Atom.make(
    events.pipe(
      Stream.scan(
        () => noMessages,
        ({ count, latest }, text) => ({
          count: count + 1,
          // Capped, so a connection left open doesn't grow the list forever.
          latest: [...latest, { n: count + 1, text }].slice(-5),
        })
      )
    )
  ).pipe(Atom.withServerValueInitial);

  interface Messages {
    readonly count: number;
    readonly latest: readonly { readonly n: number; readonly text: string }[];
  }
</script>

<script lang="ts">
  import { useAtomValue } from "effect-atom-svelte";

  import Cue from "#lib/docs/kit/cue.svelte";
  import FlashValue from "#lib/docs/kit/flash-value.svelte";
  import { enter } from "#lib/docs/kit/motion.ts";

  const messages = useAtomValue(messagesAtom);
  const received = $derived(
    messages.current._tag === "Success" ? messages.current.value : noMessages
  );
</script>

<Cue cue="tick" on={received.count} />
<p>
  <FlashValue data-testid="socket-count" value={received.count} /> messages
</p>
<ol class="flex list-none flex-wrap gap-1.5 p-0" data-testid="socket-messages">
  <!-- Keyed by arrival: the server numbers its messages again after a reconnect. -->
  {#each received.latest as message (message.n)}
    <li class="m-0" {@attach enter()}>
      <output>Message {message.text}</output>
    </li>
  {:else}
    <li aria-busy="true">Waiting for the first message…</li>
  {/each}
</ol>
