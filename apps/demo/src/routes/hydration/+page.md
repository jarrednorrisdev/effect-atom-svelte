---
title: Hydration
description: Send the server's results to the browser, so it doesn't run the same effects again.
---

<script>
  import Aside from "#lib/docs/aside.svelte";
  import Example from "#lib/docs/example.svelte";

  import HydrationBoundaryExample from "./hydration-boundary.svelte";
  import hydrationBoundarySource from "./hydration-boundary.svelte?highlight";
  import pricesRemoteSource from "./prices.remote.ts?highlight";
  import pricesSource from "./prices.svelte?highlight";
  import pricesAtomsSource from "./prices.ts?highlight";
  import Revalidate from "./revalidate.svelte";
  import revalidateSource from "./revalidate.svelte?highlight";
  import SavedFilter from "./saved-filter.svelte";
  import savedFilterSource from "./saved-filter.svelte?highlight";
  import Travel from "./travel.svelte";
  import travelSource from "./travel.svelte?highlight";
  import Where from "./where.svelte";
  import whereSource from "./where.svelte?highlight";
</script>

When a page rendered on the server starts up in the browser, its atoms start empty. Without help, every async atom would run its effect again, repeating the server's work, and the page would flash a loading state over content it already shows. *Hydration* sends each result the server computed along with the page, and the browser starts from it.

From server to browser, a page load goes like this:

1. A request comes in, and the server creates a registry for it.
2. The server renders the page with that registry, and encodes the results of the serializable atoms read with `useAtomResult` or `useAtomSuspense`.
3. It sends the HTML with those results, then disposes of its registry. The registry itself never leaves the server.
4. The browser creates its own registry, puts the server's results into it, and hydrates the page. Atoms without a result from the server compute again.
5. From then on, atoms run in the browser's registry, including on other pages the visitor opens. Server `load` functions and remote functions still run on the server when SvelteKit calls them.

On a prerendered page, steps 1 to 3 happen once, when the site is built.

The atom below records where it was computed. This page was rendered on the server when the site was built, so the browser shows the server's result without computing it. Click *Compute again* to compute it in the browser.

<Example files={[{ html: whereSource, name: "where.svelte" }]} hint="Opened straight from the server, the history starts at Success, with no loading state. Click Compute again and watch the browser run the effect itself."> <Where /> </Example>

## Serializable atoms

To travel to the browser, a result has to be encoded. `Atom.serializable` gives an atom a key that is unique to it, and a schema that encodes its value:

*Example* (A serializable async atom)

```ts
import { Schema } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";

const todosAtom = Atom.make(fetchTodos).pipe(
  Atom.serializable({
    key: "app/todos",
    schema: AsyncResult.Schema({
      success: Schema.Array(Todo),
      error: TodosError,
    }),
  })
);
```

For `AtomRpc` and `AtomHttpApi` queries, pass a `serializationKey` instead. The client builds the schema from the procedure or endpoint. It ignores the key for a [streaming procedure](/rpc#streaming-procedures), and for an [HTTP API](/http) query with a `responseMode` other than the default:

```ts
const todosAtom = TodosRpc.query("listTodos", undefined, {
  serializationKey: "todos",
});
```

<Aside type="caution" title="One key, one atom">

Two different atoms with the same key make the server render throw, when both are read with `useAtomResult` or `useAtomSuspense`. In a family, put the family's key into the serialization key, such as `` `todo-${id}` ``.

The keys go to Svelte's `hydratable`, which everything on the page shares, other libraries included. Give yours a prefix of your own, such as `app/`. `AtomRpc` and `AtomHttpApi` prefix theirs with a fixed word and the procedure or endpoint: `AtomRpc:${tag}:${serializationKey}` and `AtomHttpApi:${group}:${endpoint}:${serializationKey}`. So `serializationKey: "todos"` on `listTodos` becomes `AtomRpc:listTodos:todos`.

The prefix doesn't name the client. Two RPC clients with a procedure of the same name, or two HTTP API clients with the same group and endpoint, give the same key for the same `serializationKey`. Make the `serializationKey`s differ, for example by starting each with the client's name.

</Aside>

### Scoped atoms

A [scoped atom](/scoped-atoms) makes a new atom for each component that provides it, so if that atom is serializable, every copy with the same input gets the same key. That's an easy way to break the rule above. Say each comment in a thread provides its author with `User.provide(comment.authorId)`, and Alice writes two comments:

1. The first comment's provider makes an atom with the key `app/user-a`, and the server records that atom's value under it.
2. The second comment's provider makes another atom, with the same key.
3. The server has two atoms for one key and can't tell whether they mean the same thing, so the render throws `Two different atoms share the serialization key`.

A user's data belongs to the user, not to the comment showing it, so make it a family, and let the scoped atom provide the family's atom, as in [Using both](/scoped-atoms#using-both):

```ts
export const userAtom = Atom.family((id: string) =>
  Atom.make(fetchUser(id)).pipe(
    Atom.serializable({ key: `app/user-${id}`, schema: UserResult })
  )
);

// A comment calls User.provide(comment.authorId); the parts inside it call User.use().
export const User = ScopedAtom.make((id: string) => userAtom(id), {
  name: "User",
});
```

Both comments now hold the same atom, so the server sends Alice's data once. A scoped atom whose atom has no serialization key isn't sent to the browser at all: the browser computes it again.

## Which atoms to serialize

Make an atom serializable when its value is plain data and the server's result is the one the browser wants: a todo list, a user's profile, the prices on a product page. A schema can encode it, and the browser is spared a second request and a loading state.

Leave it out when the value can't travel or shouldn't:

- *Live resources*, such as a WebSocket, a database connection pool or a stream subscription. There is no way to send them; the browser has to open its own.
- *Values with behavior*, such as functions or class instances with private state. A schema rebuilds data, not closures.
- *Values that depend on where they run*, such as the window's width, something read from `localStorage`, or the current time. The server's answer would be wrong in the browser, so let it compute again, or keep the atom off the server with [server values](/server-rendering#server-values).

Leaving out an atom whose value could travel costs time. A component that awaits it waits for the browser to compute it again before it hydrates, so until the effect finishes, the component shows the server's markup but doesn't respond to clicks.

<Aside type="danger" title="A serialized result is in the page">

The encoded results are plain text in the page's HTML, where anyone who gets the page can read them, whether or not a component shows them. That includes typed errors, with all their fields. Never serialize data the visitor mustn't see. For a page whose serialized results belong to one visitor, see [Prerender or render per request](/sveltekit#prerender-or-render-per-request).

</Aside>

## How the result travels

`useAtomResult` and `useAtomSuspense` do the work. On the server, each one waits for the atom's result and hands it to Svelte's `hydratable`, which writes it into the page. In the browser, the same hook finds the result there and puts it in the registry before the atom computes, so the atom's effect never runs.

What that means in practice:

- *During a render, only those two hooks carry results.* `useAtomValue` takes no part in hydration, so an atom read only with it is computed again in the browser. It can also cost a second fetch when another component reads the same atom with one of the two hooks: the `useAtomValue` read can start the atom in the browser before the server's result arrives. Read server-rendered data with `useAtomResult` or `useAtomSuspense` everywhere it appears, including small parts of the page such as a header's badge. In development, the server warns once per serialization key when `useAtomValue` or `useAtom` reads a serializable async atom that is still running and that the page doesn't send.
- *Only the first page load is hydrated.* After the browser navigates to another page, atoms run their effects as usual.
- *Only hooks called before the script's first `await` get the server's result.* See [Call hooks before the first await](#call-hooks-before-the-first-await).
- *A result arrives only if something still uses it.* If every component that reads the atom is gone before the result lands, it is dropped.
- *The hooks don't send a defect.* For a failure with a defect or an interruption, the hooks send no result, as the defect's message and cause could reveal details of the server. The browser computes the atom itself. Typed errors are part of the atom's schema, so they are sent. Effect's `Hydration.dehydrate` doesn't skip defects: see [HydrationBoundary](#hydrationboundary).
- *A result the schema can't encode isn't sent.* The server renders it, and the browser computes the atom itself, as Effect's `Hydration.dehydrate` skips it too. In development the server warns, with the schema's error.
- *A [stream atom](/streams) still running when the server renders sends its latest item as `waiting`, and the browser runs the stream again.* The stream stops with the server's registry. The browser starts from that item, and until its own first item arrives, the page keeps showing the server's, so it doesn't flash a loading state. A stream that already finished arrives as a settled `Success` and doesn't run again. To keep a stream off the server, see [Server values](/server-rendering#server-values).
- *An atom that reads other atoms doesn't follow them until it runs.* It starts from the server's result without running in the browser, so it hasn't recorded which atoms it read, and changing one of them doesn't run it again. It follows them once something refreshes it. Set [`revalidateOnHydrate`](#running-again-after-hydration) to run it as the page hydrates, or pass the input in instead of reading it: an `Atom.family` keyed by the input, with the key in the serialization key, gives each input its own atom.

The example reads three atoms that record where they ran. All three were in the server's HTML, but only the serializable one read by `useAtomResult` kept the server's result: the atom without a key ran again in the browser, and so did the one read with `useAtomValue`, which the server rendered as `Initial`.

<Example files={[{ html: travelSource, name: "travel.svelte" }]} hint="Compare In the HTML with the result now: only the first row still has the server's result. Open another page from the sidebar and come back: all three run in the browser, as only the first page load is hydrated."> <Travel /> </Example>

## Call hooks before the first await

Svelte reads the results in the page only while it is hydrating, and in a component whose script has a top-level `await`, hydrating stops at that `await`. As of November 2026, this is an open Svelte bug, with a fix proposed in [sveltejs/svelte#18927](https://github.com/sveltejs/svelte/pull/18927). A hook called after it gets nothing from the server: its atom runs again in the browser, and the page keeps the server's HTML until the browser's result arrives.

Call every `useAtomResult` and `useAtomSuspense` before the script's first `await`. To wait for several results, await them together:

```svelte
<script lang="ts">
  import { useAtomResult } from "effect-atom-svelte";

  // Both get the server's result.
  const [todos, user] = await Promise.all([
    useAtomResult(todosAtom),
    useAtomResult(userAtom),
  ]);

  // Not like this: userAtom runs again in the browser.
  // const todos = await useAtomResult(todosAtom);
  // const user = await useAtomResult(userAtom);
</script>
```

`useAtomSuspense` returns its promise without waiting, so a `useAtomSuspense` call is only affected if an `await` comes before it in the script. In development, a hook that misses the server's result warns in the browser's console, naming the atom's serialization key.

## Running again after hydration

A hydrated atom keeps the server's result until something refreshes it, such as a mutation on its reactivity keys, with three exceptions: `revalidateOnHydrate` is set; the server's result was still `waiting`, as a running stream's is; or the atom is a query with a `staleTime` (or another `Atom.swr` atom), which fetches again on its first read in the browser once the server's result is older than `staleTime` by the browser's clock, and straight away if it is a failure with no earlier success. On a page rendered for the request, the result is milliseconds old, so running the effect again would be wasted work. On a prerendered page, it is as old as the build.

To run it again in the browser, set `revalidateOnHydrate`. On `RegistryProvider` it applies to every atom a hook hydrates, and on a hook it applies to that atom and overrides the provider. It doesn't apply to values a [`HydrationBoundary`](#hydrationboundary) brings in:

```svelte
<RegistryProvider revalidateOnHydrate>{@render children()}</RegistryProvider>
```

```ts
const prices = useAtomSuspense(pricesAtom, { revalidateOnHydrate: true });
```

When several components read the same serializable atom, it runs again if any of them asks.

The atom runs again as the page hydrates. By default the hook doesn't wait for it: it resolves with the server's result, marked as waiting, so the page hydrates with what the server rendered (with `suspendOnWaiting: true`, it waits for the browser's result instead). When the browser's result arrives, the component switches to it.

<Example files={[{ html: revalidateSource, name: "revalidate.svelte" }]} hint="Both atoms were in the HTML, computed on the server. The second ran again in the browser: click Reload the page and watch it show the server's result, waiting, until the browser's arrives."> <Revalidate /> </Example>

<Aside type="note" title="Different from @effect/atom-react">

In `@effect/atom-react`, an effect or stream atom runs again straight after hydration: since Effect 4.1, `Hydration.hydrate` keeps the server's result only while the atom runs again, unless its `Atom.serializable` sets `skipInitialRun: true`. Here, an atom a hook hydrates keeps the server's result, apart from the [three exceptions above](#running-again-after-hydration), such as `revalidateOnHydrate`. A [`HydrationBoundary`](#hydrationboundary) uses `Hydration.hydrate`, so its atoms run again as they do in `@effect/atom-react`.

</Aside>

## A getter must pick the same atom

The browser can only use the server's result for the atom the server rendered. When a hook takes a getter, its first choice in the browser must match the server's. If the browser picks a different serializable atom, there is no result for it. Svelte throws `hydratable_missing_but_required` in development. A production build warns, runs the atom in the browser, and the markup can mismatch.

This happens when the choice depends on state only the browser has, such as a filter saved in `localStorage`. Either base the first choice on state the server also has (the URL, a cookie, page data), or keep the server's choice until the component has mounted:

*Example* (Switching to a saved filter after mounting)

```svelte
<script lang="ts">
  import { onMount } from "svelte";
  import { useAtomSuspense, useAtomValue } from "effect-atom-svelte";

  // Atom.kvs over localStorage, and an in-memory store on the server, which reads "all".
  const saved = useAtomValue(savedFilterAtom);

  let mounted = $state(false);
  onMount(() => (mounted = true));

  const todos = useAtomSuspense(() =>
    todosFor(mounted ? saved.current : "all")
  );
</script>
```

The first render uses `"all"` on both sides, and hydrates from the server's result. The switch to the saved filter then runs in the browser, like any later switch.

The example saves its filter with [`Atom.kvs`](/browser#persisting-to-localstorage), whose server store is in memory, so the server reads `"all"` there too.

<Example files={[{ html: savedFilterSource, name: "saved-filter.svelte" }]} hint="Click done, then click Reload the page. In the HTML shows the server rendered all three todos; the list then switches to the saved filter, computed in the browser."> <SavedFilter /> </Example>

## HydrationBoundary

Sometimes the data for a page comes from somewhere other than a component's render, such as a `load` function or a remote function. `Hydration.dehydrate` collects the serializable atoms of a registry, and `<HydrationBoundary>` puts them into the browser's registry:

*Example* (Hydrating from a load function)

```ts
// src/routes/todos/+page.server.ts
import { Effect } from "effect";
import { AtomRegistry, Hydration } from "effect/reactivity";

export const load = async () => {
  const registry = AtomRegistry.make();
  // getResult lets go of the atom once its result arrives. The mount keeps it
  // in the registry until dehydrate has read it.
  const release = registry.mount(todosAtom);
  await Effect.runPromise(AtomRegistry.getResult(registry, todosAtom));
  const state = Hydration.dehydrate(registry);
  release();
  registry.dispose();
  return { state };
};
```

```svelte
<!-- src/routes/todos/+page.svelte -->
<script lang="ts">
  import { HydrationBoundary } from "effect-atom-svelte";

  const { data } = $props();
</script>

<HydrationBoundary state={data.state}>
  <TodoList />
</HydrationBoundary>
```

<Aside type="caution" title="dehydrate sends defects too">

`Hydration.dehydrate` sends every result its atom's schema can encode. The schema encodes a failure's whole cause, so defects and interruptions are sent with their messages, unlike the hooks' results. In the example above, `Effect.runPromise` rejects when `todosAtom` fails, so `load` throws before it dehydrates. Other serializable atoms in the registry, such as one `todosAtom` reads, are sent whatever their result. To send only results that aren't failures, filter the entries:

```ts
const state = Hydration.toValues(Hydration.dehydrate(registry)).filter(
  (entry) => (entry.value as { _tag?: string })._tag !== "Failure"
);
```

</Aside>

When the boundary puts its values into the registry:

- *Atoms the registry doesn't have yet* get their values before the children render. So does an atom that only holds a starting value from `initialValues` or `useAtomInitialValues`, if nothing has read it yet.
- *Atoms it already has* are updated at a time that depends on where the boundary renders:
  - On the server, before the children render.
  - In the browser, while it hydrates the server's markup, also before the children render, so the first render matches the server's. This needs Svelte's `experimental.async`: without it, such an atom, for example one read above the boundary, is updated after the first render.
  - In the browser after that, after the render, so the page doesn't change halfway through one.
- *Atoms nothing reads* keep their value in the registry until something reads them. The value is dropped when the boundary goes away.
- *A new `state`* is put into the registry after the render, for atoms it has and atoms it doesn't, so when a `load` function runs again, the boundary passes its new results to the atoms.

<Aside type="caution" title="An older result is ignored">

Effect 4.1's `Hydration.hydrate` ignores an incoming `Success` older than the one the atom holds, going by when each was computed. That compares the server's clock with the browser's, so after an atom has run again in the browser, a server whose clock is behind can send a new `state` that the atom drops. An atom with `skipInitialRun` holds the server's results until something refreshes it, so each new one is newer. Or refresh the atom in the browser, with `useAtomRefresh`, instead of running the `load` again.

</Aside>

If you render on the server yourself instead of with SvelteKit, and `experimental.async` is on, `await render(...)` so the boundary's `hydratable` entry is written into the page. Without the `await`, a production build of Svelte logs `hydratable_missing_but_expected` once per boundary as the page hydrates.

`HydrationBoundary` uses Effect's `Hydration.hydrate`, so unlike the hooks, an effect or stream atom it hydrates runs again in the browser once something reads it, unless its `Atom.serializable` sets `skipInitialRun: true`. In the browser it shows the server's result until the browser's arrives. For data a `load` function already fetched, set `skipInitialRun: true`, so the atom keeps it. It then runs once it is refreshed, or once an atom its function reads before returning the effect changes:

```ts
export const pricesAtom = Atom.make(fetchPrices).pipe(
  Atom.serializable({ key: "prices", schema, skipInitialRun: true })
);
```

An `AtomRpc` or `AtomHttpApi` query with both a `serializationKey` and a `staleTime` sets `skipInitialRun` itself. It keeps the server's result while that is younger than `staleTime`, and shows it while fetching again once it is older: see `staleTime` under [RPC queries](/rpc#queries).

Remote functions need `experimental: { remoteFunctions: true }` in SvelteKit's options.

The example gets its state from a remote function instead. A `prerender` remote function runs on the server; on this prerendered page that means once, when the site was built, and SvelteKit puts its result in the page. `pricesAtom` sets `skipInitialRun`, so it keeps that result. `pricesRefreshedAtom` doesn't set it, so it runs again in the browser.

<Example files={[{ html: hydrationBoundarySource, name: "hydration-boundary.svelte" }, { html: pricesRemoteSource, name: "prices.remote.ts" }, { html: pricesAtomsSource, name: "prices.ts" }, { html: pricesSource, name: "prices.svelte" }]} hint="Both atoms came from the remote function, computed on the server, as In the HTML shows. pricesRefreshedAtom has no skipInitialRun, so it then ran again in the browser: reload the browser tab and watch it switch."> <HydrationBoundaryExample /> </Example>

<Aside type="caution" title="An atom that calls a remote query goes stale">

An atom can call a SvelteKit remote `query` in its effect, as in `Atom.make(Effect.promise(() => getTodos()))`. Its result reaches the browser even without `Atom.serializable`, with no second request: SvelteKit writes the query's result into the page, and the browser's `getTodos()` reads it from there. That happens only when the server's render waits for the atom, as with `await useAtomResult(todosAtom)`, or `useAtomSuspense` under a `<svelte:boundary>` without a `pending` snippet. With a `pending` snippet, the server renders the pending state and the browser fetches the query.

The atom keeps the result it got and never hears when SvelteKit's query changes, through `getTodos().refresh()`, `getTodos().set(...)`, a command's update or a `query.live` push. After `addTodo(text).updates(getTodos())`, `getTodos().current` has the new todo, but a component that reads the atom still shows the old list. Either refresh the atom with `useAtomRefresh` once the command finishes, so its effect calls `getTodos()` again and reads SvelteKit's new result, or return dehydrated state from the query and pass it to a `HydrationBoundary`, as the example above does with a `prerender` function. When the boundary reads the query in its markup, as in `<HydrationBoundary state={await todosState()}>`, a command that refreshes the query gives it a new `state`. Or make the atom with [`remoteQueryAtom`](/sveltekit#remote-queries-as-atoms), which follows every one of those changes.

</Aside>
