---
title: Cookbook
description: Recipes for common tasks, from route params and infinite scroll to sockets, auth headers and sign-in with Yielded Auth.
---

<script>
  import Aside from "#lib/docs/aside.svelte";
  import Example from "#lib/docs/example.svelte";

  import Auth from "./auth.svelte";
  import authSource from "./auth.svelte?highlight";
  import DraftHistory from "./draft-history.svelte";
  import draftHistorySource from "./draft-history.svelte?highlight";
  import historySource from "./history.ts?highlight";
  import LoadCount from "./load-count.svelte";
  import loadCountSource from "./load-count.svelte?highlight";
  import loadSource from "./+page.server.ts?highlight";
  import eventsSource from "./events.ts?highlight";
  import messagesSource from "./messages.svelte?highlight";
  import Socket from "./socket.svelte";
  import socketSource from "./socket.svelte?highlight";
  import TodoForm from "./todo-form.svelte";
  import todoFormSource from "./todo-form.svelte?highlight";
  import todoFormClassSource from "./todo-form.svelte.ts?highlight";
  import Feed from "./feed.svelte";
  import feedSource from "./feed.svelte?highlight";
  import FirstOpen from "./first-open.svelte";
  import firstOpenSource from "./first-open.svelte?highlight";
  import Polling from "./polling.svelte";
  import pollingSource from "./polling.svelte?highlight";
  import Search from "./search.svelte";
  import searchSource from "./search.svelte?highlight";
  import todosSource from "./todos.ts?highlight";
</script>

The live recipes call the same demo server as the [RPC](/rpc) page, so a todo you add in one shows up in the others.

## Queries

### A route param that picks the query

A page such as `/todos/[id]` shows one item, chosen by the URL. SvelteKit gives every page its route's params as the `params` prop. Read them inside a getter, so the hook follows them:

*Example* (One todo per address)

```svelte
<!-- src/routes/todos/[id]/+page.svelte -->
<script lang="ts">
  import { useAtomSuspense } from "effect-atom-svelte";

  import { TodosRpc } from "#lib/clients.ts";

  const { params } = $props();
  // Read inside the getter, so the hook follows params.id.
  const todo = useAtomSuspense(() =>
    TodosRpc.query("getTodo", { id: Number(params.id) })
  );
</script>

<svelte:boundary>
  <h1>{(await todo.current).title}</h1>
  {#snippet pending()}<p>Loading…</p>{/snippet}
</svelte:boundary>
```

When you navigate from `/todos/1` to `/todos/2`, SvelteKit keeps the page component and changes its `params`. The getter then returns the query for the new id, and the boundary awaits it while the old todo stays on screen. A query called with the same arguments returns the same atom, so going back to `/todos/1` reuses that atom if it is still in the registry. [Following arguments](/rpc#following-arguments) on the RPC page has a live version, with buttons in place of the router.

`params` has the same values as `page.params` from `$app/state`, which any component can read. For atoms of your own, put the param into an [`Atom.family`](/families) the same way: `useAtomSuspense(() => todoAtom(Number(params.id)))`.

### Dependent queries

Sometimes one request needs the result of another, such as fetching a todo's details once the list tells you its id. Write an atom that reads the first atom with `get.result`, which waits for its value, and then makes the second request:

<Example files={[{ html: firstOpenSource, name: "first-open.svelte" }, { html: todosSource, name: "todos.ts" }]} hint="Click Done: the list is fetched again, then firstOpenAtom fetches the next open todo."> <FirstOpen /> </Example>

`get.result` fails the atom if the list fails, so the error reaches the component without any extra code. With `suspendOnWaiting`, it waits for a list that is being fetched again, rather than using the old one. Because the atom read `todosAtom`, it runs again when the list changes.

If the second request only needs a value the component already has, a getter is enough: `useAtomValue(() => TodosRpc.query("getTodo", { id: selected }))`.

### Something to show while the first load runs

When you already have a rough answer, such as the title a list showed for a todo, show it while the full query loads. `Atom.withFallback` reads a second async atom while the first is still `Initial`:

*Example* (The list's title until the details arrive)

```ts
const todoDetailsAtom = Atom.family((id: number) =>
  todoAtom(id).pipe(Atom.withFallback(todoFromListAtom(id)))
);
```

Until `todoAtom(id)` has its first result, `todoDetailsAtom(id)` holds the fallback's result, marked `waiting`. Once the query answers, it holds the query's result instead, so a reader shows the rough answer at once and the full one when it arrives.

### Prefetching on hover

To start a page's query before the visitor clicks, hold its atom while the pointer is over the link. Give the atoms an [idle TTL](/lifetimes#keeping-atoms-alive), so the result outlives the hover until the page reads it:

*Example* (Fetching a todo when its link is hovered)

```ts
// todos.ts
export const todoAtom = Atom.family((id: number) =>
  Atom.make(fetchTodo(id)).pipe(Atom.setIdleTTL("30 seconds"))
);
```

```svelte
<!-- todo-link.svelte -->
<script lang="ts">
  import { onDestroy } from "svelte";
  import { getRegistry } from "effect-atom-svelte";
  import { todoAtom } from "./todos";

  const { id }: { id: number } = $props();
  const registry = getRegistry();
  let release: (() => void) | undefined;
  const letGo = () => {
    release?.();
    release = undefined;
  };
  // A click navigates away without a pointerleave, so let go when the link goes too.
  onDestroy(letGo);
</script>

<a
  href="/todos/{id}"
  onpointerenter={() => (release ??= registry.mount(todoAtom(id)))}
  onpointerleave={letGo}
>
  Todo {id}
</a>
```

`registry.mount` holds the atom, which starts its effect, until you call what it returns. Without the TTL, letting go disposes of the atom, and the page fetches again. SvelteKit's `data-sveltekit-preload-data` doesn't help here: it runs `load` functions, not the components that await atoms.

### Polling

To run an atom again on a timer, refresh it whenever a signal atom changes. `Atom.makeRefreshOnSignal` does that, and the signal can be any atom:

<Example files={[{ html: pollingSource, name: "polling.svelte" }]} hint="Watch the checks: the list is fetched again every three seconds."> <Polling /> </Example>

Polling picks up changes made elsewhere: add a todo with the form in [Share form logic in a class](#share-form-logic-in-a-class), further down, and the count catches up on the next check.

The timer runs only while something reads the polled atom. When the last reader goes, the registry disposes of the signal and its finalizer clears the interval. `Atom.refreshOnWindowFocus` works the same way, with the tab becoming visible as its signal (see [Browser atoms](/browser#refreshing-when-the-tab-comes-back)).

### Debounced search

A search box shouldn't send a request for every key press. `Atom.debounce` follows another atom once it has stopped changing for a while, and an async atom that reads it runs once per pause:

<Example files={[{ html: searchSource, name: "search.svelte" }]} hint="Type a few letters quickly: queryAtom changes on every key, debouncedAtom only once you pause, and only then does a search run."> <Search /> </Example>

When the debounced query changes while a search is still running, the atom runs again and interrupts the old search, so an old result never lands over a new one. To keep the query in the URL, make `queryAtom` with `Atom.searchParam`. In a SvelteKit app, do that only when nothing else reads the parameter, as SvelteKit's router doesn't see its changes: see [The URL's query string](/browser#the-urls-query-string).

### Pages that keep the last one on screen

For numbered pages, keep the page number in an atom, and make the list one atom that reads it:

*Example* (One atom for the current page's rows)

```ts
const pageAtom = Atom.make(1);

const rowsAtom = Atom.make((get) => fetchPage(get(pageAtom)));
```

When the page changes, `rowsAtom` runs its effect again and keeps the last page's rows, marked `waiting`, until the new ones arrive. So the table stays on screen, and `waiting` can dim it:

```svelte
<script lang="ts">
  const rows = useAtomValue(rowsAtom);
  const pageNumber = useAtom(pageAtom);
</script>

<button onclick={() => (pageNumber.current += 1)}>Next</button>
{#if rows.current._tag === "Success"}
  <table aria-busy={rows.current.waiting}>…</table>
{/if}
```

A [family](/families) keyed by page, read through a getter as `useAtomValue(() => pageRowsAtom(pageNumber.current))`, works the other way: each page is an atom of its own, which starts at `Initial`, so the old rows go as soon as the page changes. In exchange, each page keeps its own result, so with an [idle TTL](/lifetimes#keeping-atoms-alive), going back to a page shows it at once.

### Infinite scroll

A [pull atom](/streams#pull-atoms) loads one page each time you write to it. Write to it when an element at the end of the list scrolls into view:

<Example files={[{ html: feedSource, name: "feed.svelte" }]} hint="Scroll to the end of the list: each time the last row comes into view, the next ten entries arrive."> <Feed /> </Example>

The `IntersectionObserver` lives in an [attachment](https://svelte.dev/docs/svelte/@attach), which disconnects it when the element goes away. The `{#key}` block makes a new element after each page. If the end of the list is still in view, the new observer pulls again straight away.

With an API that takes a cursor, build the stream with `Stream.paginate` around the request, as the example does, and return the next cursor with each page.

## Connections

### A WebSocket or server-sent events

A socket pushes messages whenever it likes. `Stream.callback` turns that into a stream: it hands you a queue, and you offer each message to it. An atom made from the stream holds the latest value. This one listens to server-sent events from the demo server with an `EventSource`:

<Example files={[{ html: messagesSource, name: "messages.svelte" }, { html: eventsSource, name: "events.ts" }, { html: socketSource, name: "socket.svelte" }]} hint="Click Connect: a message arrives every 600 milliseconds. Disconnect, then connect again: a new connection counts from 1."> <Socket /> </Example>

The connection opens when something first reads `messagesAtom`. When the last reader goes, the registry stops the stream, which closes the scope, and the release closes the `EventSource`. `Stream.scan` keeps a count and the last five messages rather than only the latest. Keep such a list capped: a connection left open would otherwise grow it forever. `Atom.withServerValueInitial` keeps the connection closed on the server, where it has nothing to show.

A WebSocket works the same way. Its stream can also end, by ending the queue when the socket closes, and fail, by failing the queue on an error:

*Example* (Collecting a WebSocket's messages)

```ts
import { Cause, Data, Effect, Queue, Stream } from "effect";

class SocketError extends Data.TaggedError("SocketError") {}

const messages = Stream.callback<string, SocketError>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const socket = new WebSocket("wss://example.com/feed");
      socket.addEventListener("message", (event) => {
        Queue.offerUnsafe(queue, String(event.data));
      });
      socket.addEventListener("error", () => {
        Queue.failCauseUnsafe(queue, Cause.fail(new SocketError()));
      });
      socket.addEventListener("close", () => Queue.endUnsafe(queue));
      return socket;
    }),
    (socket) => Effect.sync(() => socket.close())
  )
);
```

An atom made from this stream becomes a `Failure` with `SocketError` when the socket fails.

<Aside type="tip" title="Streaming RPC">

If the server speaks Effect RPC, a procedure declared with `stream: true` gives you a stream atom without writing the socket code. See [Streaming procedures](/rpc#streaming-procedures).

</Aside>

### Auth headers

Add the token to each request in the client's `transformClient`, as on [HTTP API](/http#customizing-requests). `mapRequest` runs for each request, so a new token is picked up without rebuilding the client. The demo server's `GET /api/me` answers `401 Unauthorized` unless the request carries `Authorization: Bearer demo-token`:

<Example files={[{ html: authSource, name: "auth.svelte" }]} hint="Send GET /api/me: without the header, the server answers 401. Turn on Signed in and send it again: the same client now adds the header."> <Auth /> </Example>

The example keeps the token in module state, which is safe only in the browser: a module-level client serves every request on the server. To send each visitor's token from the server, see [Sending the visitor's credentials](/sveltekit#sending-the-visitors-credentials).

### Sign in again after a 401

To send the visitor to a sign-in page whenever any request comes back `401 Unauthorized`, look at every response in the same `transformClient`. `HttpClient.tap` sees each response before the client decodes it:

*Example* (Going to sign-in on a 401)

```ts
import { browser } from "$app/env";
import { goto } from "$app/navigation";
import { Effect } from "effect";
import { HttpClient } from "effect/http";

const signInOn401 = HttpClient.tap((response) =>
  Effect.sync(() => {
    if (browser && response.status === 401) {
      void goto("/sign-in");
    }
  })
);
```

Pass it as `transformClient` to `AtomHttpApi.Service`, or to `RpcClient.layerProtocolHttp` for RPC. Combine it with the token's `mapRequest` from [Auth headers](#auth-headers) using `pipe`: with `const addToken = HttpClient.mapRequest(...)`, pass `transformClient: (client) => client.pipe(addToken, signInOn401)`. The query still fails as it would have, so its component shows the failure until the navigation happens. Only the browser navigates: on the server, check the session in the `handle` hook of `hooks.server.ts`, which can redirect before the page renders. To clear what the previous visitor's atoms hold, see [Reset state when the user changes](#reset-state-when-the-user-changes).

Declare the 401 as an error on the endpoint or its middleware, as `GET /api/me` does with `Unauthorized`. An `AtomHttpApi` query turns a response it can't decode into a defect, not a typed error: see [Typed errors](/http#typed-errors).

## Auth libraries

### Yielded Auth

[Yielded Auth](https://yielded.dev/auth/) is an auth library built on Effect: sessions, passwords, passkeys and OAuth, served as an Effect `HttpApi`. Its browser client, `AuthAtom.make`, returns ordinary Effect Atom atoms. `auth.session` holds the visitor's session as an `AsyncResult`, with a `null` value when they're signed out, and `auth.signIn` and `auth.signOut` are mutations. The hooks read them as they read any atom.

This recipe covers the SvelteKit side: serving Yielded Auth's routes, rendering the signed-in page on the server, and signing in and out in the browser. It starts where Yielded Auth's [getting started](https://yielded.dev/auth/guide/getting-started/) ends, with a shared contract (`AuthApi`), the server's `AppAuth` and its `AuthLive` layer.

<Aside type="caution" title="Tested with a beta">

This recipe was tested with `@yielded/auth` 0.1.0-beta.50, `effect` 4.2.0, effect-atom-svelte 0.5.2 and SvelteKit 3.4. Yielded Auth's API can change between betas: if a step here no longer matches, its [client guide](https://yielded.dev/auth/guide/client/) is the reference.

</Aside>

*Serve the routes.* Yielded Auth's routes become a web handler, and the `handle` hook passes them every request under `/auth/`. The same file builds a runtime for reading sessions elsewhere on the server. A shared memo map makes the routes and the runtime build `AuthLive` once, so they read the same session store:

*Example* (Yielded Auth's routes in SvelteKit)

```ts
// src/lib/server/auth.ts
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { dev } from "$app/env";
import { Http } from "@yielded/auth";
import { Layer, ManagedRuntime } from "effect";
import { HttpRouter } from "effect/http";

import { AppAuth, AuthLive } from "./auth-setup.ts";

// Secure cookies need HTTPS, so development turns them off, which also drops
// the cookie name's __Host- prefix.
const secure = !dev;
export const sessionCookie = secure
  ? "__Host-effect-auth-session"
  : "effect-auth-session";

const memoMap = Layer.makeMemoMapUnsafe();

export const runtime = ManagedRuntime.make(AuthLive, { memoMap });

const http = Http.make(AppAuth, {
  origin: dev ? "http://localhost:5173" : "https://app.example.com",
  cookie: { secure },
});

export const authHandler = HttpRouter.toWebHandler(
  http.routes().pipe(
    Layer.provide(AuthLive),
    Layer.provide(NodeHttpServer.layerHttpServices)
  ),
  { memoMap }
);
```

```ts
// src/hooks.server.ts
import type { Handle } from "@sveltejs/kit/hooks";

import { authHandler } from "#lib/server/auth.ts";

export const handle: Handle = ({ event, resolve }) =>
  event.url.pathname.startsWith("/auth/")
    ? authHandler.handler(event.request)
    : resolve(event);
```

*Read the session on the server.* For the first page to render signed in, the server reads the visitor's session from their cookie. Yielded Auth's `getSession` works only inside its own HTTP middleware, which a SvelteKit page doesn't run in, so call `verifySession` with the cookie's value instead. It fails with `SessionInvalid` for a cookie that has expired or been signed out, which the query turns into `null`. A remote query does the reading: SvelteKit writes its result into the page, so the browser doesn't ask for it again.

*Example* (The visitor's session from their cookie)

```ts
// src/lib/session.remote.ts
import { getRequestEvent, query } from "$app/server";
import { Effect, Redacted, Schema } from "effect";

import { AuthApi } from "#lib/auth-contract.ts";
import { AppAuth } from "#lib/server/auth-setup.ts";
import { runtime, sessionCookie } from "#lib/server/auth.ts";

const Session = AuthApi.actions.getSession.route.operation.rpc.successSchema;

export const getInitialSession = query(async () => {
  const credential = getRequestEvent().cookies.get(sessionCookie);
  if (credential === undefined) return null;

  return runtime.runPromise(
    Effect.gen(function* () {
      const auth = yield* AppAuth;
      const session = yield* auth
        .verifySession(Redacted.make(credential))
        .pipe(Effect.catchTag("SessionInvalid", () => Effect.succeed(null)));
      return yield* Schema.encodeEffect(Session)(session);
    })
  );
});
```

The result is written into the page, where any script can read it. It holds only the public session, which Yielded Auth treats as display data, not proof of who the visitor is.

*Make the atoms for each visitor.* `AuthAtom.make` takes the session as its `initialSession`, so on the server each request needs atoms of its own: module-level atoms would serve one visitor's session to the next, as [Module state is shared between visitors](/server-rendering#module-state-is-shared-between-visitors) explains. Make them in a component and pass them down through context. The client needs a full URL, so it takes the page's origin:

*Example* (Auth atoms in context)

```ts
// src/lib/auth.ts
import { Atom as AuthAtom, Client } from "@yielded/auth";
import { createContext } from "svelte";

import { AuthApi } from "./auth-contract.ts";

export const makeAuth = (origin: string, initialSession: unknown) =>
  AuthAtom.make(Client.make(AuthApi, { baseUrl: origin }), { initialSession });

export const [getAuth, setAuth] = createContext<ReturnType<typeof makeAuth>>();
```

```svelte
<!-- src/routes/auth-provider.svelte -->
<script lang="ts">
  import { page } from "$app/state";
  import { useAtomResult } from "effect-atom-svelte";
  import { untrack, type Snippet } from "svelte";

  import { makeAuth, setAuth } from "#lib/auth.ts";

  const { initialSession, children }: { initialSession: unknown; children: Snippet } =
    $props();

  const auth = makeAuth(page.url.origin, untrack(() => initialSession));
  setAuth(auth);
  const ready = useAtomResult(auth.runtime);
</script>

<!-- The children render once the client has started, so they read the session. -->
{#if await ready}
  {@render children()}
{/if}
```

```svelte
<!-- src/routes/+layout.svelte -->
<script lang="ts">
  import { RegistryProvider } from "effect-atom-svelte";

  import { getInitialSession } from "#lib/session.remote.ts";

  import AuthProvider from "./auth-provider.svelte";

  const { children } = $props();
</script>

<RegistryProvider>
  <AuthProvider initialSession={await getInitialSession()}>
    {@render children()}
  </AuthProvider>
</RegistryProvider>
```

Two details matter here:

- *The layout awaits in its markup, not its script.* A context set after an `await` in a component's script doesn't reach its children, which then fail with `missing_context`. Awaiting the session in the markup, and setting the context in a component that has it as a prop, keeps `setAuth` ahead of any `await`.
- *The provider awaits the client in its markup too.* `useAtomResult(auth.runtime)` starts Yielded Auth's client, which reads the session it was given, and `{#if await ready}` renders the children only once it has. A top-level `await useAtomResult(...)` in the script isn't enough. On the server, that `await` holds back only markup that uses what it declared, and `{@render children()}` uses none of it, so a page would read the session before the client had started, and a signed-in visitor would get the sign-in form. See [What the render waits for](/server-rendering#what-the-render-waits-for).

Awaiting in a component needs Svelte's async mode: see [Turn on async mode](/installation#turn-on-async-mode). Remote functions need `experimental: { remoteFunctions: true }`, as in [Setting up an app](/sveltekit#setting-up-an-app).

*Use the session in a page.* `getAuth()` returns the atoms, and the hooks do the rest:

*Example* (Signing in and out)

```svelte
<script lang="ts">
  import { useAtom, useAtomValue } from "effect-atom-svelte";

  import { getAuth } from "#lib/auth.ts";

  const auth = getAuth();
  const session = useAtomValue(auth.session);
  const signIn = useAtom(auth.signIn);
  const signOut = useAtom(auth.signOut);

  // Initial appears only after signing out or a failed sign-in, which both
  // end signed out, so it shows as signed out rather than as loading.
  const user = $derived(
    session.current._tag === "Success" ? session.current.value : null
  );

  let email = $state("");
  let password = $state("");
</script>

{#if session.current._tag === "Failure"}
  <p role="alert">Couldn't check your session.</p>
{:else if user === null}
  <form
    onsubmit={(event) => {
      event.preventDefault();
      signIn.current = { email, password };
    }}
  >
    <input type="email" bind:value={email} />
    <input type="password" bind:value={password} />
    <button disabled={signIn.current.waiting}>Sign in</button>
  </form>
{:else}
  <p>Hello, {user.claims.displayName}</p>
  <button
    disabled={signOut.current.waiting}
    onclick={() => (signOut.current = undefined)}
  >
    Sign out
  </button>
{/if}
```

The session the server rendered stays `waiting` until the browser checks it with Yielded Auth's server, once per page load. Its value is there the whole time, so read `.value` and don't treat `waiting` as loading. After a sign-out or a failed sign-in, Yielded Auth briefly sets the session back to `Initial` while it checks again. That's why the page treats `Initial` as signed out: a loading state there would flash.

Leave the auth atoms out of [`HydrationBoundary`](/hydration#hydrationboundary). The session reaches the browser through `initialSession`, and Yielded Auth's docs warn against hydrating its atoms any other way.

Without async mode, read the session in the root layout's `+layout.server.ts`, with the same code as the remote query, and pass `data.initialSession` to `AuthProvider`. Drop `ready` and its `{#if}`, and render the children directly. The server still renders the session today, because Yielded Auth's client starts at once, but Yielded Auth doesn't promise that. A client that took a moment to start would give a signed-in visitor the sign-in form in the server's HTML, until the browser caught up.

## Structuring an app

### Share form logic in a class

The hooks need a component's context, but not its markup. A class in a `.svelte.ts` file that calls them in its constructor works, as long as a component creates it while it initializes:

<Example files={[{ html: todoFormClassSource, name: "todo-form.svelte.ts" }, { html: todoFormSource, name: "todo-form.svelte" }]} hint="Save a todo: the class's hooks show the save and the new count, and the lists in the recipes above fetch it too."> <TodoForm /> </Example>

Create it at the top level of the script, not in an event handler or after an `await` inside a function. See [can only be used during component initialisation](/troubleshooting#can-only-be-used-during-component-initialisation).

This suits logic around a few hooks. For a form with fields, validation and errors from the server, use [Forms](/forms), whose instances work the same way: create one in a component, and pass it down.

### Write atoms from a plain function

`getRegistry()` returns the registry the hooks use. Call it while the component initializes, and keep the result for later, for example to read or write atoms from code that isn't reactive:

<Example files={[{ html: historySource, name: "history.ts" }, { html: draftHistorySource, name: "draft-history.svelte" }]} hint="Type a draft and save it: save, a plain function, writes both atoms through the registry, and the hooks show the change."> <DraftHistory /> </Example>

It has `get`, `set`, `update`, `refresh`, `subscribe` and `mount`, among others. A value written to an atom that nothing holds is disposed once the current task ends, so `mount` the atom, or keep it alive, if code reads it later. See [Lifetimes](/lifetimes#held-atoms).

For the same from Effect code, such as a service, see [Atoms in Effect code](/effect-code#a-service-that-writes-atoms).

### Read an atom in a load function

A `load` function runs outside any component, so it makes a registry of its own, and disposes of it when it is done. `AtomRegistry.getResult` waits for an async atom's result as an `Effect`. This page's own `+page.server.ts` counts the todos:

<Example files={[{ html: loadSource, name: "+page.server.ts" }, { html: loadCountSource, name: "load-count.svelte" }]} hint="Add a todo with the form in Share form logic in a class: todosAtom's count follows, while load's stays at what it found when the page was rendered."> <LoadCount /> </Example>

What `load` returns is plain data, rendered once: it changes only when the page loads again. To prefetch atoms into the browser's registry instead, see [HydrationBoundary](/hydration#hydrationboundary).

The same `load` written as one effect, with `Effect.provide(AtomRegistry.layer)` in place of the `try`/`finally`, is in [Outside an atom](/effect-code#outside-an-atom-tests-and-load).

### Reset state when the user changes

Atoms that are kept alive, have an idle TTL or are held by the layout survive a sign-out, so the next user could see the last one's data. Give each user a registry of their own: key the `RegistryProvider` in the root layout by the user's id.

*Example* (A new registry for each user)

```svelte
<!-- src/routes/+layout.svelte -->
<script lang="ts">
  import { RegistryProvider } from "effect-atom-svelte";

  let { children, data } = $props();
</script>

{#key data.user?.id}
  <RegistryProvider>{@render children()}</RegistryProvider>
{/key}
```

When the id changes, `{#key}` destroys the old provider, which disposes of its registry and every atom in it, and creates a new one. Everything below it mounts again, so component state starts over too. To reset only some atoms, add the user's id to a [family](/families)'s key instead.

## Elsewhere in these docs

- *Retry with backoff:* pipe the effect through `Effect.retry` with a `Schedule`, as in [Retrying](/errors#retrying). For an `AtomRpc` or `AtomHttpApi` query, call the client in an effect of your own, as in [Calling the client yourself](/rpc#calling-the-client-yourself), and retry that.
- *Cancel a mutation in flight:* write `Atom.Interrupt` to it, for example from a Cancel button. See [Canceling and resetting](/mutations#canceling-and-resetting).
- *An optimistic form with typed errors:* see [Optimistic updates](/mutations#optimistic-updates) and [Mutations: `promise` and `promiseExit`](/errors#mutations-promise-and-promiseexit).
- *Keep a value across reloads:* store it with `Atom.kvs`. See [Persisting to localStorage](/browser#persisting-to-localstorage).
