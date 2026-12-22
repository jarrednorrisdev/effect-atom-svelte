---
title: Devtools
description: Name your atoms after their variables, and watch your registry live in a panel docked along the bottom of the window.
---

<script>
  import Aside from "#lib/docs/aside.svelte";
  import Example from "#lib/docs/example.svelte";

  import Forecast from "./forecast.svelte";
  import forecastSource from "./forecast.svelte?highlight";
</script>

`effect-atom-svelte-devtools` shows you what your atoms are doing. It has three parts:

- a Vite plugin, `atomLabels()`, that names each atom after the variable that holds it;
- a panel, `<AtomDevtools />`, that shows your registry live: its dependency graph, a sheet per atom, and a timeline of everything the registry does;
- the panel's graph on its own, which this site draws under each example's result.

<Aside type="note" title="This site runs the panel">

On a screen at least 768 px wide, the *Atoms* button at the bottom right of the window, or *Alt+Shift+A*, opens the panel on this site's own registry. Open it while you use the examples on any page.

</Aside>

<Example files={[{ html: forecastSource, name: "forecast.svelte" }]} hint="On a screen at least 768 px wide, open Atoms at the bottom right; or watch the graph under the result. Click Paris: forecastAtom rings green when it loads. Then click Tokyo and Atlantis quickly: the Tokyo load is interrupted, and Atlantis rings red."> <Forecast /> </Example>

## Installing

Add the package as a development dependency:

```bash
bun add -D effect-atom-svelte-devtools
```

It reads the registry through effect-atom-svelte's inspector (`effect-atom-svelte/inspector`), so each devtools release works with particular effect-atom-svelte versions. Its `peerDependencies` say which, and your package manager warns when the two don't match.

## Naming atoms

Most atoms have no label, so a tool can only call them "atom". `atomLabels()` labels each atom with the name of its variable and where it is declared. Add it to your Vite config before `sveltekit()`, so it sees components before they are compiled:

```ts
// vite.config.ts
import { sveltekit } from "@sveltejs/kit/vite";
import { atomLabels } from "effect-atom-svelte-devtools/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [atomLabels(), sveltekit()],
});
```

It names atoms declared at the top level of a module or of a component's script, which is where most atoms live:

- `const todosAtom = Atom.make(...)` is named `todosAtom`.
- A family's members are named after their argument: `todoAtom(3)`.
- A call to a function whose name ends in `Atom` names the atom it returns after the call: `mapDraftAtom({"doc":1})`. Each call's atom gets that name, so a hand-rolled cache that makes a new atom for a key it has seen shows up as two atoms with one name.
- An atom in a top-level object is named by its path: `pair.todosAtom`.
- A label your code sets with `Atom.withLabel` wins.

Each component is named too (`Counter`, from `counter.svelte`), so tools can say which component reads each atom.

The plugin only runs in the dev server. Pass `builds: true` to label production builds too, for a page that shows atoms' names in production, as this site does. It labels Svelte components and JavaScript and TypeScript modules, and leaves anything in `node_modules` alone; pass `include` or `exclude`, as Vite filter patterns, to change which files it labels.

### State across hot reloads

A hot reload runs a module again, which makes new atoms, so the state written to the old ones would be lost. With the plugin, a state atom a module declares takes the value of the atom it replaces, so when you edit a component, its counters keep their counts.

A state atom is `Atom.make` of a value written out in place, such as a number, a string, an object or an array, rather than of a variable or a function. Piped through options that keep what is written to it, such as `Atom.keepAlive`, `Atom.setIdleTTL`, `Atom.withLabel` or `Atom.serializable`, it stays one; piped through `Atom.map`, which writes through to its source, it isn't kept.

Edit the atom's own declaration and it starts from its new value instead: the old one no longer applies. Atoms declared in a component's `<script>` aren't kept: there is one per instance, so there is no telling which old one a new one replaces.

## The panel

Render `<AtomDevtools />` inside your `RegistryProvider`, behind `import.meta.env.DEV`:

```svelte
<!-- src/routes/+layout.svelte -->
<RegistryProvider>
  {@render children()}
  {#if import.meta.env.DEV}
    {#await import("effect-atom-svelte-devtools") then { AtomDevtools }}
      <AtomDevtools />
    {/await}
  {/if}
</RegistryProvider>
```

Vite replaces `import.meta.env.DEV` with `false` in a build, so the import is left out of production. SvelteKit's `dev` would leave the panel's code in the build, unused.

If your app turns on Svelte's experimental async, Svelte 5.62 and later warns that `{#await}` is deprecated. The warning is harmless here: the block still works.

Closed, the panel is an *Atoms* button in the corner with the registry's count of atoms. Open, it docks along the bottom of the window, and the page gets room below it. Drag its top line to resize it, or enlarge it to most of the window. Its bar counts the registry's atoms, readers, updates and interruptions.

*Alt+Shift+A* opens and closes it from anywhere on the page. Pass `shortcut` to give your app another default:

```svelte
<AtomDevtools shortcut="ctrl+shift+f2" />
```

It follows the registry of the nearest `RegistryProvider`, or one you pass as `registry`. With more than one provider mounted, a picker switches between them. It starts watching when it mounts: until then the inspector costs your registry nothing.

### Graph

The atoms and what reads what, sources on the left and components on the right.

- An atom whose value changes rings: green for a `Success`, red for a `Failure`.
- A cross marks an interrupted effect or an atom the registry removed.
- A family's atoms share a row of dots.
- Click an atom to open its sheet.

*Plumbing* shows the atoms that runtimes, mutations and stores make for themselves, which are hidden by default.

### Sheets

A cover sheet with the registry's totals, then one sheet per atom. A sheet shows the atom's value or `AsyncResult` state, what it reads and what reads it, what happened to it lately, and where it is declared: click the place to open it in your editor. Its title block says whether the atom is kept alive, its idle TTL and how many readers it has.

### Timeline

Every computation, update, interruption and finalizer, newest first. A computation says why it ran: its first read, a refresh, a change to an atom it reads, or an invalidation, such as a reactivity key a mutation invalidated or the atom refreshing itself. Click an atom's name to see only its rows.

### Settings

- *Shortcut*: click *Change* and press a new one. It needs Ctrl, Alt or ⌘ (or a function key), so it can't catch typing.
- *Button*: the corner the button sits in. You can also drag the button: it settles in the nearest corner.
- *Opacity* and *Size*: how faint and how big the button is. A faded button is opaque again while you point at it or focus it.

The panel keeps its settings in `localStorage`, with its height and the view you left it on.

### Colors and fonts

The panel takes its colors and fonts from your page's CSS variables, the ones a Tailwind or shadcn app already has: `--background`, `--foreground`, `--muted-foreground`, `--border` and `--brand` for its colors, `--font-mono` for its labels and `--font-serif` for its italic notes. Without them it's zinc and amber, in a monospace and the system serif. To give the panel its own, set them on `[data-atom-devtools]`:

```css
[data-atom-devtools] {
  --brand: oklch(0.6 0.2 300);
  --font-serif: "Iowan Old Style", Georgia, serif;
}
```

`theme` picks light or dark. The default, `"auto"`, follows a `dark` or `light` class on `<html>`, and the system's setting without one; `"light"` or `"dark"` fixes it:

```svelte
<AtomDevtools theme="dark" />
```

The [README](https://github.com/jarrednorrisdev/effect-atom-svelte/tree/main/packages/effect-atom-svelte-devtools#theming) lists every variable it reads.

## In production

The panel renders nothing in a production build. To show it there on purpose, say for a demo whose visitors should see its atoms, render it without the `DEV` check and set `production`:

```svelte
<AtomDevtools production />
```

In production it shows the nearest provider's registry, or the one you pass, with no picker: only development keeps a list of every provider's registry. Declarations aren't links to your editor, which only the dev server can open. Atoms have names only if `atomLabels({ builds: true })` labels the build.

## Drawing a part of your app

The graph under each example's result on this site is the panel's graph, drawn for one part of the page. Two pieces make it:

- `provideInspectorScope()` from `effect-atom-svelte/inspector` makes the component that calls it, and everything below it, a scope. The hooks below it report the atoms they use, and the scope gives you those atoms, everything upstream of them and the components that read them, with events for just those atoms. See [Inspector](/reference/Inspector) for its API.
- `<AtomGraph>` from `effect-atom-svelte-devtools/graph` lays out and draws those atoms. Call its `pulse(id, tone)` when an atom's value changes and `interrupt(id)` when its effect is interrupted.

This component draws the atoms that the components inside it use:

*Example* (A graph of one part of the page)

```svelte
<!-- scoped-graph.svelte -->
<script lang="ts">
  import { provideInspectorScope } from "effect-atom-svelte/inspector";
  import type { ScopeSnapshot } from "effect-atom-svelte/inspector";
  import { AtomGraph, toneOf } from "effect-atom-svelte-devtools/graph";
  import { onMount } from "svelte";
  import type { Snippet } from "svelte";

  const { children }: { children: Snippet } = $props();

  // This component and everything below it are the scope.
  const scope = provideInspectorScope();
  let snapshot = $state.raw<ScopeSnapshot>();
  let graph = $state<AtomGraph>();

  onMount(() => {
    snapshot = scope.snapshot();
    return scope.subscribe((event) => {
      // Events arrive mid-update: read the scope on the next frame.
      requestAnimationFrame(() => {
        snapshot = scope.snapshot();
        if (event._tag === "Updated") {
          const node = snapshot.nodes.find((n) => n.id === event.id);
          graph?.pulse(event.id, toneOf(node?.state, node?.waiting));
        } else if (event._tag === "Interrupted") {
          graph?.interrupt(event.id);
        }
      });
    });
  });
</script>

{#if snapshot}
  <AtomGraph
    bind:this={graph}
    graph={{
      atoms: snapshot.nodes.map((node) => ({ id: node.id, label: node.label })),
      links: snapshot.edges,
      readers: snapshot.readers.map((reader) => ({
        atom: reader.atom,
        instance: reader.instance,
        kind: reader.kind,
        name: reader.component ?? "component",
      })),
    }}
  />
{/if}
{@render children()}
```

`snapshot()` gives the atoms, the edges between them and the components that read them, and the graph takes them nearly as they are. The scope calls its listener while the registry is still updating, so the component waits for the next frame before it reads the scope again. The exception is `ScopeChanged`, which the scope sends once its atoms, edges or readers have changed and the registry has finished: calling `snapshot()` in the listener is safe on that one. `toneOf` turns an atom's state into the pulse's color: green for a `Success`, red for a `Failure`.

The graph has no dependencies beyond Svelte, and inspector scopes work in production, so the graph can go in production pages. It reads your page's design tokens (`--background`, `--foreground`, `--brand`) where it has them.

## Building your own tools

The panel is built on `effect-atom-svelte/inspector`, which you can use too:

- `inspect(registry)` starts watching a registry, and returns an inspector whose `subscribe` reports each event: an atom added or removed, computed and why, given a new value, interrupted or finalized. Watching costs a little on every read and write, so call it from tools, not from the app.
- `registries()` lists the registries the app has provided, in the browser during development, and `watchRegistries(f)` calls `f` with it now and whenever it changes. They are empty on the server and in production.
- `nameComponent(name, file)` names the component being set up, for the scopes its hooks report to. The `atomLabels` plugin calls it for every component; without the plugin, call it yourself.

Events arrive while the registry is still updating, so a listener mustn't read or write atoms, or write Svelte state. Queue them and handle them later:

*Example* (Logging why each atom computed)

```svelte
<script lang="ts">
  import { getRegistry } from "effect-atom-svelte";
  import { inspect } from "effect-atom-svelte/inspector";
  import type { Event } from "effect-atom-svelte/inspector";
  import { onMount } from "svelte";

  const registry = getRegistry();

  // In onMount, so the server's registries aren't watched.
  onMount(() => {
    const inspector = inspect(registry);
    const queued: Event[] = [];
    const stop = inspector.subscribe((event) => queued.push(event));
    const timer = setInterval(() => {
      for (const event of queued.splice(0)) {
        if (event._tag === "Built") {
          console.log(event.node.atom.label?.[0], event.cause._tag);
        }
      }
    }, 1000);
    return () => {
      stop();
      clearInterval(timer);
    };
  });
</script>
```

[Inspector](/reference/Inspector) in the API reference lists every event and what it carries.
