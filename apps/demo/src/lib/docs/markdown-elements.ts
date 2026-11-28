/**
 * The elements mdsvex renders with a component in place of the plain element, by name
 * (`components` in `vite.config.ts`). Only elements written in Markdown are replaced, not those
 * written as HTML in a page.
 */
export { default as h2, default as h3 } from "./markdown-heading.svelte";
