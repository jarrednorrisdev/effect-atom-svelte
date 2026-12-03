---
title: Introduction
description: Community-built Svelte 5 bindings for Effect Atom.
---

<script>
  import Aside from "#lib/docs/aside.svelte";
  import Example from "#lib/docs/example.svelte";

  import Taste from "./taste.svelte";
  import tasteSource from "./taste.svelte?highlight";
</script>

<Aside type="caution" title="Community project at 0.x">

effect-atom-svelte is at 0.x, so a minor release can change its API: see the [changelog](https://github.com/jarrednorrisdev/effect-atom-svelte/blob/main/packages/effect-atom-svelte/CHANGELOG.md). It is a community project by Jarred Norris, not part of Effect, and the Effect team neither makes nor endorses it. Most of its code and these docs were written with the help of AI (Claude Opus 5.5); its behavior is covered by tests in Chromium, Firefox and WebKit.

</Aside>

effect-atom-svelte connects [Effect Atom](https://github.com/Effect-TS/effect/tree/main/packages/effect/src/reactivity) to Svelte 5 components.

Effect Atom (`effect/reactivity`) keeps your application's state in *atoms*: small reactive values that can hold plain data, be derived from other atoms, or run an `Effect` or a `Stream`. This library gives your components hooks to read and write those atoms, and the pieces you need to render them on the server and pick up where the server left off in the browser.

Its API follows the adapters the Effect team maintains, `@effect/atom-react` and `@effect/atom-vue`, but it is a separate project. If you have used atoms in React or Vue, you already know the atoms; only the hooks change. Coming from React, see [Migrating from atom-react](/migrating-from-react).

Deciding whether you need atoms at all? [Why atoms](/why-atoms) sets each one against the code you'd write without it, and says when you don't need them.

effect-atom-svelte was inspired by Thomas Foster's [Svelte Atoms pull request](https://github.com/Effect-TS/effect-smol/pull/2443) to effect-smol. The design of the live examples in these docs is inspired by Kit Langton's [Visual Effect](https://effect.kitlangton.com/).

## A first look

Three atoms: a number you can change, a value derived from it, and an `Effect` that takes two seconds. The component reads all three with hooks. If `Effect` is new to you, [Effect basics](/effect-basics) covers what these docs use.

<Example files={[{ html: tasteSource, name: "taste.svelte" }]} hint="Click Add one: countAtom changes and doubledAtom follows. Click Load again: the old greeting stays until the new one arrives."> <Taste /> </Example>

The greeting is awaited in the markup, inside a `<svelte:boundary>` whose `pending` snippet shows "Loading…" until the effect first finishes. On *Load again*, `useAtomRefresh` runs `greetingAtom` again, and the old greeting stays, dimmed through `result.waiting`, until the new one arrives.

## How it fits together

Three pieces work together:

| Piece | What it is |
| --- | --- |
| *Atom* | A description of a value: a starting value, how to derive it from other atoms, or an `Effect` or `Stream` that produces it. An atom holds no value itself, so it is safe to define once in a module. |
| *Registry* | Where the values live. It computes an atom when something first reads it, computes it again when its inputs change, and disposes of it when nothing holds it any more, unless the atom is [kept alive](/lifetimes). On the server each request gets its own registry; in the browser one lasts for the visit. |
| *Hook* | Connects a component to an atom in the nearest registry, and [holds](/reading-and-writing#reading) it: `useAtomValue`, `useAtom` and `useAtomSuspense` while something reactive, such as markup or `$derived`, reads `current`, and the other hooks for as long as the component lives. |

Because values live in the registry rather than in the atom, the same `countAtom` can hold a different number for each visitor the server renders for at the same time. [Module state is shared between visitors](/server-rendering#module-state-is-shared-between-visitors) explains why that matters.

## What you get

- *Hooks with a reactive `current`*, Svelte's convention for reactive values. Read it in markup, assign to it, or `bind:` to it.
- *Async atoms you can `await`*: [`useAtomSuspense` and `useAtomResult`](/suspense) build on Svelte's experimental async support, so pending and failed states go through `<svelte:boundary>`.
- *[Server rendering](/server-rendering) and [hydration](/hydration)*: each request gets its own registry, and the results of serializable async atoms awaited on the server travel to the browser, which uses them instead of running the effects again.
- *Effect services and remote APIs in components*: atoms run effects with [services](/services) from a `Layer`, and [`AtomRpc`](/rpc) and [`AtomHttpApi`](/http) turn an Effect RPC group or `HttpApi` into atoms for queries and mutations.

## Requirements

- `effect` 4.1.x or 4.2.x. Each new minor release of Effect is added once the library's tests pass on it: see [Install the packages](/installation#install-the-packages). For Effect 4.0, use effect-atom-svelte 0.4 (and effect-atom-svelte-devtools 0.3).
- Svelte 5.57.2 or later, with experimental async turned on for the async hooks
- SvelteKit 3 for the `effect-atom-svelte/sveltekit` error hooks (on SvelteKit 2 they work with less detail: see [Errors in boundaries](/sveltekit#errors-in-boundaries)), and SvelteKit 3 with `experimental.remoteFunctions` for `remoteQueryAtom`

## How these docs work

Most pages have a live example. The code under each example is the file that runs on the page, so what you read is what you see working. Some examples talk to a small demo API that keeps a todo list and serves it over Effect `HttpApi` and Effect RPC. On this site, the demo API runs in your browser tab, so the todos you add last until you reload the page.

Nearly every page is prerendered: the server rendered it once, when the site was built. So where an example says a value was computed on the server, it was computed during the build, against a copy of the demo API that ran there. [SvelteKit](/sveltekit#prerender-or-render-per-request) covers prerendering your own pages.

The docs are also written as Markdown for AI assistants and other tools that read them. [llms.txt](/llms.txt) lists every page, [llms-full.txt](/llms-full.txt) has them all in one file, and any page's address with `.md` added gives that page, such as [/streams.md](/streams.md).
