import { fileURLToPath } from "node:url";

import adapter from "@sveltejs/adapter-auto";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { atomLabels } from "effect-atom-svelte-devtools/vite";
import { mdsvex } from "mdsvex";
import { defineConfig } from "vite";

import { apiReference } from "./vite/api-reference.ts";
import { highlightImports, highlightMarkdown } from "./vite/highlight.ts";
import { llms } from "./vite/llms.ts";
import { pagefindIndex } from "./vite/pagefind.ts";

// The e2e suite runs a demo API per worker and points each preview server at its own.
const api = process.env.DEMO_API_ORIGIN ?? "http://localhost:3010";

export default defineConfig({
  plugins: [
    tailwindcss(),
    highlightImports(),
    apiReference(),
    llms(),
    // Names atoms after their variables in dev, for the devtools. Before sveltekit(): it labels
    // components' scripts before they are compiled.
    // The docs draw each example's atoms by name, in production too (example-graph.svelte).
    atomLabels({ builds: true }),
    // Compiles each `.md` page to a Svelte component, before sveltekit() compiles that.
    mdsvex({
      // h2s and h3s link to themselves (markdown-heading.svelte).
      components: ["#lib/docs/markdown-elements.ts"],
      extensions: [".md"],
      // Ids for the headings, from their text as GitHub makes them: for the table of contents and
      // links to a section.
      heading_ids: true,
      highlight: highlightMarkdown,
      // Curly quotes, and `---` as an em dash.
      smart_punctuation: true,
      templates: {
        default: fileURLToPath(
          new URL("src/lib/docs/markdown-layout.svelte", import.meta.url)
        ),
      },
    }),
    sveltekit({
      adapter: adapter(),
      compilerOptions: {
        experimental: { async: true },
        // Shiki makes each code block focusable, so a keyboard can scroll it. mdsvex writes the
        // block into the page as markup, where Svelte would flag that tabindex on every block.
        warningFilter: (warning) =>
          !(
            warning.code === "a11y_no_noninteractive_tabindex" &&
            warning.filename?.endsWith(".md") === true
          ),
      },
      experimental: { remoteFunctions: true },
      extensions: [".svelte", ".md"],
      // Components' own stylesheets (Example's, Aside's) are a kilobyte or two: inlining them
      // leaves the app stylesheet as the only one that blocks the first paint.
      inlineStyleThreshold: 4096,
    }),
    // After sveltekit(): it indexes the pages SvelteKit prerenders.
    pagefindIndex(),
  ],
  // The demo API has no CORS; the browser reaches it same-origin through this proxy.
  preview: {
    port: 5181,
    proxy: { "/api": api },
    strictPort: true,
  },
  server: {
    port: 5180,
    proxy: { "/api": api },
    strictPort: true,
  },
});
