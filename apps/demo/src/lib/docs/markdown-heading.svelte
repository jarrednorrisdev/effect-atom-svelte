<script lang="ts">
  import type { Snippet } from "svelte";

  /**
   * A Markdown page's h2 or h3 (`markdown-elements.ts`): a link to itself, so a reader can copy a
   * section's address. The link wraps the heading's text, so the heading's accessible name and the
   * table of contents stay the same; app.css shows a `#` beside it on hover and focus. An h2 also
   * gets the two crosses where its rule meets the docs column's lines; they're empty and hidden
   * from assistive tech. mdsvex gives the heading its id (`heading_ids` in `vite.config.ts`).
   */
  const {
    children,
    id,
    level,
  }: { children: Snippet; id: string; level: 2 | 3 } = $props();
</script>

<!-- No whitespace between the link and the crosses, so the heading holds only its text. -->
{#if level === 2}
  <h2 {id}>
    <a class="heading-link" href="#{id}">{@render children()}</a><i
      aria-hidden="true"
      class="rule-cross rule-start"
    ></i
    ><i aria-hidden="true" class="rule-cross rule-end"></i>
  </h2>
{:else}
  <h3 {id}><a class="heading-link" href="#{id}">{@render children()}</a></h3>
{/if}
