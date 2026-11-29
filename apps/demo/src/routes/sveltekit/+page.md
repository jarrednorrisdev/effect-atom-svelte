---
title: SvelteKit
description: Set up a SvelteKit app for atoms, keep typed errors through handleError, read remote queries as atoms, and choose between prerendering and rendering per request.
---

<script>
  import Aside from "#lib/docs/aside.svelte";
  import Example from "#lib/docs/example.svelte";

  import BoundaryErrors from "./boundary-errors.svelte";
  import boundaryErrorsSource from "./boundary-errors.svelte?highlight";
  import RemoteTodos from "./remote-todos-frame.svelte";
  import remoteTodosSource from "./remote-todos.svelte?highlight";
  import todoAtomsSource from "./todo-atoms.ts?highlight";
  import todosRemoteSource from "./todos.remote.ts?highlight";
</script>

This page covers what a SvelteKit app needs beyond [Installation](/installation): error hooks that keep typed errors through `handleError`, remote queries as atoms, starting atoms from request data, sending the visitor's credentials from the server, and choosing between prerendering and rendering per request. effect-atom-svelte itself doesn't depend on SvelteKit: for an app without it, see [Plain Svelte](/installation#plain-svelte-no-sveltekit).

## Setting up an app

A SvelteKit app that renders atoms on the server needs these, each covered in more detail elsewhere:

1. *Svelte's options.* Turn on Svelte's experimental async in `vite.config.ts` if you await atoms with `useAtomResult` or `useAtomSuspense`, as in [Turn on async mode](/installation#turn-on-async-mode). If you use remote functions, add `experimental: { remoteFunctions: true }` beside `compilerOptions`.
2. *A registry at the root.* Put one `RegistryProvider` in `src/routes/+layout.svelte`, and give it values from the request, such as cookies, through `initialValues`. See [Add a registry](/installation#add-a-registry) and [Starting atoms from request data](#starting-atoms-from-request-data).
3. *Error hooks.* To tell typed errors apart in `failed` snippets, export the hooks from `src/hooks.client.ts` and `src/hooks.server.ts`, and declare `tag` on `App.Error` in `src/app.d.ts`. On SvelteKit 2, also turn on `handleRenderingErrors`. See [Errors in boundaries](#errors-in-boundaries).
4. *API clients.* Give the server absolute URLs, and either send the visitor's credentials from the server or leave those queries to the browser. See [On the server](/rpc#on-the-server) and [Sending the visitor's credentials](#sending-the-visitors-credentials).
5. *Prerendering and caching.* Prerender the pages that don't depend on the request, and keep pages rendered for one visitor out of shared caches. See [Prerender or render per request](#prerender-or-render-per-request).

## Errors in boundaries

When an atom fails inside a `<svelte:boundary>`, SvelteKit runs the error through its `handleError` hook before the boundary's `failed` snippet sees it. The default hook replaces any error your code threw with `{ message: "Internal Error" }`, so the snippet can't tell a `TodoNotFound` from a `Timeout`.

The `effect-atom-svelte/sveltekit` entry point has hooks that keep an Effect error's `_tag`:

*Example* (Keeping error tags)

```ts
// src/hooks.client.ts
export { handleClientError as handleError } from "effect-atom-svelte/sveltekit";
```

```ts
// src/hooks.server.ts
export { handleServerError as handleError } from "effect-atom-svelte/sveltekit";
```

```ts
// src/app.d.ts
declare global {
  namespace App {
    interface Error {
      tag?: string;
    }
  }
}

export {};
```

The `failed` snippet then receives the tag as `error.tag`:

```svelte
{#snippet failed(error)}
  {#if (error as App.Error).tag === "TodoNotFound"}
    <p>No such todo.</p>
  {:else}
    <p>{(error as App.Error).message}</p>
  {/if}
{/snippet}
```

The two hooks differ in one way:

- *The client hook* keeps the error's message too.
- *The server hook* keeps SvelteKit's `"Internal Error"` as the message, because a message from the server can reveal details of it. This applies to `failed` snippets rendered on the server.

Both log the error with `console.error`. They leave errors from `error(...)` and SvelteKit's own errors, such as 404s, as they are. To give an `error(...)` a tag, put it in the body yourself, as in `error(404, { message: "No such todo", tag: "TodoNotFound" })`.

<Aside type="note" title="On SvelteKit 2">

SvelteKit 2 runs errors in a boundary through `handleError` only with `kit: { experimental: { handleRenderingErrors: true } }` in `svelte.config.js`. Without it, a boundary's error on the server renders SvelteKit's error page instead of the `failed` snippet, and in the browser the snippet gets the error without its tag.

The hooks tell your errors from SvelteKit's by the `kind` field SvelteKit 3 passes to `handleError`. SvelteKit 2 doesn't pass it, so there the hooks treat every error, SvelteKit's own included, as one your code threw: both keep its tag, and the client hook keeps its message too.

</Aside>

This site uses both hooks. In the example, the `failed` snippet tells the errors apart by their tag, and the panel below it shows the error it received.

<Example files={[{ html: boundaryErrorsSource, name: "boundary-errors.svelte" }]} hint="Click Todo 99, missing, then A slow todo: the failed snippet gets each error's tag and says what went wrong. A broken response is a defect with no tag, so only its message arrives."> <BoundaryErrors /> </Example>

<Aside type="tip" title="Your own handleError">

To report errors to a service or set other fields, write your own hook and call ours from it:

```ts
// src/hooks.client.ts
import type { HandleClientError } from "@sveltejs/kit/hooks";
import { handleClientError } from "effect-atom-svelte/sveltekit";

export const handleError: HandleClientError = (input) => {
  report(input.error);
  return handleClientError(input);
};
```

</Aside>

[Errors](/errors) covers the other ways to handle a failure, such as `includeFailure`, which resolves with the `Failure` instead of reaching the boundary.

### A failure on the server sets the status

When a `failed` snippet renders on the server, SvelteKit responds with the error's status, 500 for an atom's failure, even though the rest of the page renders. On a prerendered page, the 500 stops the build. The example fails only in the browser: its boundary has a `pending` snippet, so the server renders that and never waits for the atom.

To render a failure on the server without the 500, read the atom with `includeFailure`, so the failure is a value the component shows rather than an error.

## Data in components

A component can `await` the atoms it needs, and the server render waits for them, so a page needs no `load` function to render its data. After a change, the same component loads its new data in the browser, with the same code. [What the render waits for](/server-rendering#what-the-render-waits-for) shows it.

To read a remote query as an atom, use [`remoteQueryAtom`](#remote-queries-as-atoms). To hand the results of `load` functions to atoms, use [`HydrationBoundary`](/hydration#hydrationboundary).

## Remote queries as atoms

A *remote query* is SvelteKit's: a function made with `query` in a `.remote.ts` file. It runs on the server, the browser calls it over the network, and SvelteKit keeps its result for every component that calls it with the same argument. `remoteQueryAtom`, from `effect-atom-svelte/sveltekit`, turns one into an atom of an `AsyncResult`, which the hooks and other atoms read like any atom. It needs SvelteKit 3 with `experimental: { remoteFunctions: true }`, and is marked unstable, as remote functions are still experimental in SvelteKit.

Pass it a function that calls the query. Every change SvelteKit makes to the query reaches the atom:

- *A refresh.* `useAtomRefresh` calls the query's `refresh()`. A `refresh()` you call yourself, or SvelteKit's `refreshAll()`, reaches the atom too. The atom is `waiting` until the new result arrives.
- *A command's update.* A command that refreshes or sets the query on the server sends its new result back with its own response, which SvelteKit calls a single-flight update, and the atom takes it without a second request. So does an optimistic `withOverride`, and a `.set()` in the browser.
- *A live query.* For a `query.live`, the atom takes each value the server pushes, and `useAtomRefresh` reconnects it.

In the example, Add runs `addTodo`, a command that refreshes `getTodos` on the server, so the new list comes back with the command's response and the atom never waits. Refresh runs `getTodos` again, and the atom waits for it. `countAtom` is an ordinary atom that reads `todosAtom`.

<Example files={[{ html: remoteTodosSource, name: "remote-todos.svelte" }, { html: todoAtomsSource, name: "todo-atoms.ts" }, { html: todosRemoteSource, name: "todos.remote.ts" }]} hint="Add a todo: the list arrives with the command's response, and the history shows no waiting. Then click Refresh: the atom waits while getTodos runs again."> <RemoteTodos /> </Example>

This page is prerendered, and SvelteKit can't call a query while it prerenders, so the example starts in the browser and fetches the list once. On a page rendered per request, the server's render calls the query and SvelteKit sends its result with the page, so the browser starts from it and fetches nothing. That holds when the render waits for the atom:

- *Read it with `await useAtomResult` or `useAtomSuspense`.* `useAtomValue` doesn't wait, so the server renders `Initial` while the browser starts from SvelteKit's result. The server warns about that in development.
- *A `<svelte:boundary>` with a `pending` snippet* renders that on the server, and the browser then fetches the query.

For a query that takes an argument, make one atom per argument with a family:

```ts
export const todoAtom = Atom.family((id: string) =>
  remoteQueryAtom(() => getTodo(id))
);
```

A failure holds SvelteKit's `App.Error`. In the browser that is what your `handleError` hook returned. In the server's render the library can't run your hook, so it holds SvelteKit's own: an `error(...)`'s body, or `{ status: 500, message: "Internal Error" }`. A field your hook adds, such as the `tag` that `handleServerError` keeps, is therefore only there in the browser, and markup that reads it changes as the page hydrates.

Once nothing reads the atom, it stops following the query. SvelteKit itself keeps the query's result until the browser's garbage collector frees it, as it does for a query a component reads, and a `query.live` keeps its connection open until then.

<Aside type="note" title="Without remoteQueryAtom">

An atom can instead await the query in its effect, as in `Atom.make(Effect.promise(() => getTodos()))`. It starts from the server's result too, even without `Atom.serializable`, with no second request: SvelteKit writes the query's result into the page, and the browser's `getTodos()` reads it from there. As with `remoteQueryAtom`, that happens only when the server's render waits for the atom: with a `pending` snippet, the server renders the pending state and the browser fetches the query.

But the atom keeps the result it got and never hears when SvelteKit's query changes, through `getTodos().refresh()`, `getTodos().set(...)`, a command's update or a `query.live` push. After `addTodo(text).updates(getTodos())`, `getTodos().current` has the new todo, but a component that reads the atom still shows the old list. Refresh the atom with `useAtomRefresh` once the command finishes, so its effect calls `getTodos()` again and reads SvelteKit's new result.

A query can also return a dehydrated registry for a `HydrationBoundary`. When the boundary reads the query in its markup, as in `<HydrationBoundary state={await todosState()}>`, a command that refreshes the query gives it a new `state`. That needs a serializable atom, a schema and a boundary per query, and doesn't follow a `.set()`, an override or a live query.

</Aside>

## Starting atoms from request data

Some atoms start from something only the request has: a cookie, the signed-in user, a token. Read it in the root layout's `load`, and give it to the registry with `initialValues`, as `[atom, value]` pairs:

*Example* (A token from a cookie)

```ts
// src/lib/session.ts
import { Atom } from "effect/reactivity";

// The visitor's token. keepAlive, because the registry disposes of an atom
// nothing reads, initialValues included.
export const tokenAtom = Atom.make<string | undefined>(undefined).pipe(
  Atom.keepAlive
);
```

```ts
// src/routes/+layout.server.ts
export const load = ({ cookies }) => ({ token: cookies.get("token") });
```

```svelte
<!-- src/routes/+layout.svelte -->
<script lang="ts">
  import { RegistryProvider } from "effect-atom-svelte";

  import { tokenAtom } from "#lib/session.ts";

  const { children, data } = $props();
</script>

<RegistryProvider initialValues={[[tokenAtom, data.token]]}>
  {@render children()}
</RegistryProvider>
```

Without `Atom.keepAlive`, an atom given a value this way can be disposed of before a component reads it, and start again from its default. [Preferences in a cookie](/browser#preferences-in-a-cookie) uses the same pattern for a theme.

Data from a server `load` is written into the page, where any script can read it. That suits a token the page's scripts already hold, but not an `HttpOnly` session cookie. For data behind one of those, either fetch it in a server `load` with SvelteKit's `fetch`, which forwards the visitor's cookies to your own domain and its subdomains, and hand it to atoms with [`HydrationBoundary`](/hydration#hydrationboundary); or leave the query to the browser, inside a `<svelte:boundary>` with a `pending` snippet.

### Values that change during the visit

The provider reads `initialValues` once, when it creates the registry. That is all a server render needs, but in the browser the registry lasts the whole visit, so after a sign-in or a sign-out the atom would keep the old token, or the previous user's. Provide the registry from the script with `provideRegistry`, and write each new value with `$effect.pre`:

```svelte
<!-- src/routes/+layout.svelte -->
<script lang="ts">
  import { provideRegistry } from "effect-atom-svelte";

  import { tokenAtom } from "#lib/session.ts";

  const { children, data } = $props();

  // Read once, as the registry is created once.
  // svelte-ignore state_referenced_locally
  const registry = provideRegistry({
    initialValues: [[tokenAtom, data.token]],
  });

  // In the browser, write each new token. Effects don't run on the server.
  $effect.pre(() => registry.set(tokenAtom, data.token));
</script>

{@render children()}
```

The layout's `data` changes when its `load` runs again, so call `refreshAll()` from `$app/navigation` after signing in or out (`invalidateAll()` on a SvelteKit 2 version without it). Other atoms still hold what the previous user saw: to start every atom over, key the provider by the user instead, as in [Reset state when the user changes](/cookbook#reset-state-when-the-user-changes).

### Sending the visitor's credentials

On the server, an API client sends nothing from the visitor's request: no cookies and no `Authorization` header (see [On the server](/rpc#on-the-server)). To send the token, give the client a function instead of a layer. It receives the registry's context, so it can read `tokenAtom`, and the registry builds the client from its value. Each request on the server has its own registry, so each builds its own client:

*Example* (An RPC client that sends the visitor's token)

```ts
// src/lib/clients.ts
import { Layer } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { AtomRpc } from "effect/reactivity";
import { RpcClient, RpcSerialization } from "effect/rpc";

import { TodosRpcs } from "./rpc.ts";
import { tokenAtom } from "./session.ts";

const origin = import.meta.env.SSR ? "http://localhost:3010" : "";

const withToken = (token: string | undefined) =>
  HttpClient.mapRequest((request) =>
    token ? HttpClientRequest.bearerToken(request, token) : request
  );

export class TodosRpc extends AtomRpc.Service<TodosRpc>()("app/TodosRpc", {
  group: TodosRpcs,
  protocol: (get) =>
    RpcClient.layerProtocolHttp({
      url: `${origin}/api/rpc`,
      transformClient: withToken(get(tokenAtom)),
    }).pipe(
      Layer.provide([FetchHttpClient.layer, RpcSerialization.layerNdjson])
    ),
}) {}
```

A new token rebuilds the client, and the queries that use it run again. An `AtomHttpApi` client takes a function as its `httpClient` the same way:

```ts
httpClient: (get) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.map(HttpClient.HttpClient, withToken(get(tokenAtom)))
  ).pipe(Layer.provide(FetchHttpClient.layer)),
```

A page rendered with a visitor's credentials is for that visitor only. See [Prerender or render per request](#prerender-or-render-per-request) for how to keep it out of shared caches.

## Starting values from a component

`useAtomInitialValues` gives atoms their starting values from a component, as `initialValues` on `RegistryProvider` does from the root. Use it when the value comes from a prop or a page's data rather than the root layout:

```svelte
<script lang="ts">
  import { untrack } from "svelte";
  import { useAtomInitialValues, useAtomValue } from "effect-atom-svelte";

  const { start } = $props();
  // Only the first value counts, so untrack says a later change to the prop isn't followed.
  useAtomInitialValues([[countAtom, untrack(() => start)]]);
  const count = useAtomValue(countAtom);
</script>
```

- *Once while the atom is held.* Each atom takes the first value a component gives it. Once `useAtomInitialValues` has set an atom, another call while the atom stays held doesn't set it again, and neither does a new prop; once it has been disposed, the next component to mount sets it again. To follow a prop, write the atom with `useAtomSet`.
- *Held while the component lives.* The hook holds its atoms, so a value set in a layout is still there when a page reads it later. It doesn't compute them: the first component to read an atom does, and the atom keeps the value it was given.
- *Once per render on the server.* Each server render sets its values again, and renders them without running the atom, so an atom that reads `localStorage` or fetches can still be given a value there. Two renders at once on a shared registry share one value: give each request its own registry.
- *Wrapped and derived atoms.* An atom wrapped with `Atom.withRefresh`, `Atom.swr` or `Atom.debounce` passes the value to its source. The atom starts from the value and still reads its sources, so a derived atom computes again when one of them changes.
- *Effect and stream atoms.* In the browser, an atom that runs an effect or a stream still runs it when it is first read, and shows the value until the run finishes. To keep the value instead, give the entry as `Atom.initialValue(atom, value, { skipInitialRun: true })`, which works as [`skipInitialRun`](/hydration#hydrationboundary) does on a serializable atom. `initialValues` on `RegistryProvider` takes the same entries.

## Prerender or render per request

A page with `export const prerender = true` is rendered once, at build time. Every visitor gets the same HTML, with the results its serializable atoms had then, until something in the browser refreshes them, apart from the [exceptions in Running again after hydration](/hydration#running-again-after-hydration), such as a query with a `staleTime`.

Prerender only pages whose atoms can run at build time. They can't depend on the request, such as its cookies, and any API they call has to be reachable from the build. If a prerendered result shouldn't be as old as the build, run it again in the browser with [`revalidateOnHydrate`](/hydration#running-again-after-hydration).

A page rendered from a visitor's cookies or credentials holds that visitor's data, in its markup and in its [serialized results](/hydration#which-atoms-to-serialize). Never prerender it, and don't let a shared cache, such as a CDN, keep it and serve it to someone else. Send `Cache-Control: private` from its `load`, or `private, no-store` if the browser shouldn't keep it either:

*Example* (Keeping a visitor's page out of shared caches)

```ts
// src/routes/account/+page.server.ts
export const load = ({ setHeaders }) => {
  setHeaders({ "cache-control": "private" });
};
```

<Aside type="caution" title="Vary: Cookie is not enough">

`Vary: Cookie` asks a shared cache to keep one copy per `Cookie` header. Some CDNs ignore `Vary` apart from `Accept-Encoding`, so they would serve one visitor's page to the next. Those that honor it key on the whole header, so any other cookie, such as an analytics ID, makes a copy per visitor. Consider it only for a page that varies by a preference cookie with a few values, such as a theme, and check how your CDN treats it. For a page with a visitor's own data, send `Cache-Control: private`.

</Aside>
