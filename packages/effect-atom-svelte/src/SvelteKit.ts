/**
 * SvelteKit helpers. Import them from `effect-atom-svelte/sveltekit`.
 *
 * `handleClientError` and `handleServerError` are `handleError` hooks that keep an Effect error's
 * `_tag`, so a `<svelte:boundary>` `failed` snippet can tell typed errors apart.
 *
 * `useUnsavedChangesGuard` asks before leaving a page with a dirty form.
 *
 * `remoteQueryAtom` turns a SvelteKit remote `query` or `query.live` into an atom that follows it.
 *
 * @since 0.1.0
 */
import { beforeNavigate, goto } from "$app/navigation";
import { isHttpError, VERSION } from "@sveltejs/kit";
import { Cause, Effect, Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { BROWSER } from "esm-env";
import { untrack } from "svelte";

import { follow } from "./internal/follow.svelte.ts";
import { assertSupportedKit } from "./internal/kitVersion.ts";
import { markRemoteQueryAtom } from "./internal/remoteQueries.ts";
import { troubleshooting } from "./internal/troubleshooting.ts";

/**
 * The part of SvelteKit's `handleError` input that the hooks read. In SvelteKit 3, `kind` is
 * `"unknown"` for errors thrown by your code, `"app"` for `error(...)`, `"framework"` for
 * SvelteKit's own errors (such as 404s) and, on the server, `"validation"` for invalid remote
 * function arguments. SvelteKit 2 passes no `kind`, so the hooks treat every error as `"unknown"`,
 * and use the `message` it passes instead when they set none.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface CaughtError {
  readonly kind?: string | undefined;
  readonly error: unknown;
  readonly issues?: unknown;
  /** SvelteKit 2's message for the error, read only when there is no `kind`. */
  readonly message?: string | undefined;
}

/**
 * The `App.Error` fields the hooks set. SvelteKit keeps its own `status` and `message` for any
 * field left out.
 *
 * @stability unstable
 * @since 0.1.0
 * @category models
 */
export interface EffectErrorBody {
  readonly message?: string;
  readonly tag?: string;
}

/**
 * SvelteKit 2's `handleError` input: no `kind`, and always a message, which the hooks fall back on.
 *
 * The hooks take the fields of SvelteKit's input they read and return the fields they set, so they
 * type-check against `HandleClientError` and `HandleServerError` once `App.Error` declares
 * `tag?: string`. In SvelteKit 2, whose `App.Error` requires a message, they are typed to return
 * one for this input, as they then always set one.
 *
 * @stability unstable
 * @since 0.2.1
 * @category models
 */
export interface CaughtErrorWithoutKind extends CaughtError {
  readonly kind?: undefined;
  readonly message: string;
}

/**
 * What the hooks return for SvelteKit 2's input: always a message, as its `App.Error` requires one.
 *
 * @stability unstable
 * @since 0.2.1
 * @category models
 */
export interface EffectErrorBodyWithMessage extends EffectErrorBody {
  readonly message: string;
}

const tagOf = (error: unknown): string | undefined => {
  if (typeof error !== "object" || error === null || !("_tag" in error)) {
    return undefined;
  }
  return typeof error._tag === "string" ? error._tag : undefined;
};

const messageOf = (error: unknown): string | undefined => {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" ? error : undefined;
};

// SvelteKit 2 expects a message from the hook, and passes the one it would show. SvelteKit 3 fills
// in its own, and warns in development when the hook reads `message`, so it is read only without a
// `kind`.
const fallbackMessage = (input: CaughtError): string | undefined =>
  input.kind === undefined ? input.message : undefined;

// Leaves out empty fields, so SvelteKit's defaults apply, and returns nothing when both are empty.
const body = (
  message: string | undefined,
  tag: string | undefined
): EffectErrorBody | undefined => {
  const fields: { message?: string; tag?: string } = {};
  if (message !== undefined && message !== "") {
    fields.message = message;
  }
  if (tag !== undefined && tag !== "") {
    fields.tag = tag;
  }
  return fields.message === undefined && fields.tag === undefined
    ? undefined
    : fields;
};

/**
 * A client `handleError` hook (`src/hooks.client.ts`) that keeps the message and `_tag` of errors
 * thrown by your code, so a boundary's `failed` snippet shows them instead of
 * `{ status: 500, message: "Internal Error" }`. It logs those errors like SvelteKit's default
 * hook, and leaves `error(...)` and SvelteKit's own errors as they are. Made for SvelteKit 3:
 * SvelteKit 2 doesn't say which errors are its own, so there every error is kept and logged.
 *
 * **Example** (Using it as the client hook)
 *
 * ```ts
 * // src/hooks.client.ts
 * export { handleClientError as handleError } from "effect-atom-svelte/sveltekit";
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export function handleClientError(
  input: CaughtErrorWithoutKind
): EffectErrorBodyWithMessage;
export function handleClientError(
  input: CaughtError
): EffectErrorBody | undefined;
export function handleClientError(
  input: CaughtError
): EffectErrorBody | undefined {
  // Destructured here, not in the parameter list, so the API reference shows a named parameter.
  const { error, kind = "unknown" } = input;
  if (kind !== "unknown") {
    return undefined;
  }
  console.error(error);
  // An error with an empty message gets SvelteKit 2's instead.
  const message = messageOf(error);
  return body(
    message === undefined || message === "" ? fallbackMessage(input) : message,
    tagOf(error)
  );
}

/**
 * A server `handleError` hook (`src/hooks.server.ts`) that keeps the `_tag` of errors thrown by
 * your code but not their message, which could expose details of the server to users: the
 * message stays SvelteKit's `"Internal Error"`. It logs each error with `console.error`, and the
 * error reaches a boundary's `failed` snippet when that boundary renders on the server. Made for
 * SvelteKit 3: SvelteKit 2 doesn't say which errors are its own, so there every error is logged.
 *
 * **Example** (Using it as the server hook)
 *
 * ```ts
 * // src/hooks.server.ts
 * export { handleServerError as handleError } from "effect-atom-svelte/sveltekit";
 * ```
 *
 * @stability unstable
 * @since 0.1.0
 * @category hooks
 */
export function handleServerError(
  input: CaughtErrorWithoutKind
): EffectErrorBodyWithMessage;
export function handleServerError(
  input: CaughtError
): EffectErrorBody | undefined;
export function handleServerError(
  input: CaughtError
): EffectErrorBody | undefined {
  const { error, issues, kind = "unknown" } = input;
  if (kind === "validation") {
    console.error("Remote function schema validation failed:", issues);
    return undefined;
  }
  if (kind !== "unknown") {
    return undefined;
  }
  console.error(error);
  return body(fallbackMessage(input), tagOf(error));
}

/**
 * Options for `useUnsavedChangesGuard`.
 *
 * @stability unstable
 * @since 0.4.0
 * @category models
 */
export interface UnsavedChangesGuardOptions {
  /**
   * Asks whether to leave and lose the changes, resolving `true` to leave. Called for links,
   * `goto`, form navigations and the back and forward buttons. Closing the tab, reloading and
   * typing a URL show the browser's own dialog instead, as a page can't show its own then.
   */
  readonly confirm: () => boolean | Promise<boolean>;
}

// Waits for the next popstate, or a second, should none come.
const nextPopState = (): Promise<unknown> =>
  Effect.runPromise(
    Effect.callback<undefined>((resume) => {
      const done = () => {
        resume(Effect.undefined);
      };
      addEventListener("popstate", done, { once: true });
      return Effect.sync(() => {
        removeEventListener("popstate", done);
      });
    }).pipe(Effect.timeoutOption("1 second"))
  );

// How long a "yes" lets the retried navigation through. The retry reaches beforeNavigate at once;
// a navigation that never does, such as a link to a download, doesn't leave a bypass behind.
const bypassFor = 2000;

/**
 * Asks before the user navigates away from a page whose form is dirty, using SvelteKit's
 * `beforeNavigate`. Call it while a component initializes, with any object that has `dirty`, such
 * as a form instance from `useForm`.
 *
 * While the form is dirty, a navigation is cancelled and `confirm` asked; on yes it is retried, and
 * the retry goes through. Closing the tab, reloading or typing a URL show the browser's own dialog
 * instead. SvelteKit doesn't call `beforeNavigate` for back and forward over shallow history entries
 * (from `pushState` or a hash change) or for links to a hash on the same page, so those aren't
 * guarded.
 *
 * **Example** (Asking before leaving an edit page)
 *
 * ```ts
 * import { useForm } from "effect-atom-svelte";
 * import { useUnsavedChangesGuard } from "effect-atom-svelte/sveltekit";
 *
 * const form = useForm(EditProject, { id, initialValues, submit });
 * useUnsavedChangesGuard(form, {
 *   confirm: () => window.confirm("Leave without saving your changes?"),
 * });
 * ```
 *
 * @see {@link https://atom.jarrednorris.dev/forms | Forms}
 * @stability unstable
 * @since 0.4.0
 * @category forms
 */
export const useUnsavedChangesGuard = (
  form: { readonly dirty: boolean },
  options: UnsavedChangesGuardOptions
): void => {
  // The retry of a navigation the user agreed to: where it goes, whether it unloads the page, and
  // until when to expect it.
  let retry:
    | {
        readonly href: string;
        readonly unloads: boolean;
        readonly until: number;
      }
    | undefined;
  beforeNavigate((navigation) => {
    // Let the retry through, once. Any other navigation is asked about as usual.
    if (
      retry !== undefined &&
      // oxlint-disable-next-line effecttsgo/global-date -- SvelteKit calls beforeNavigate synchronously, outside any Effect program
      retry.until > Date.now() &&
      (navigation.type === "leave"
        ? retry.unloads
        : navigation.to?.url.href === retry.href)
    ) {
      retry = undefined;
      return;
    }
    if (!form.dirty) {
      return;
    }
    // Closing the tab, reloading or typing a URL: cancelling shows the browser's dialog, and no
    // code of ours can run before the page goes.
    navigation.cancel();
    const { to } = navigation;
    if (navigation.type === "leave" || to === null) {
      return;
    }
    // Cancelling back or forward makes SvelteKit undo the move with history.go, which finishes with
    // a popstate. A retry before then would be lost to it, so the retry waits for it.
    const undone = navigation.type === "popstate" ? nextPopState() : undefined;
    // oxlint-disable-next-line effecttsgo/async-function -- awaits the app's confirm, which may return a Promise, from SvelteKit's beforeNavigate, outside any Effect program
    void (async () => {
      if (!(await options.confirm())) {
        return;
      }
      retry = {
        href: to.url.href,
        unloads: navigation.type !== "popstate" && navigation.willUnload,
        // oxlint-disable-next-line effecttsgo/global-date -- compared with Date.now in beforeNavigate, outside any Effect program
        until: Date.now() + bypassFor,
      };
      if (navigation.type === "popstate") {
        await undone;
        history.go(navigation.delta);
      } else if (navigation.willUnload) {
        // An external link, or one SvelteKit hands to the browser: goto can't follow it. The page
        // unloading fires a "leave", which the bypass lets through.
        location.href = to.url.href;
      } else {
        // SvelteKit 3 warns in dev whenever the `replaceState` key is there, even false, so it is
        // passed only when true.
        await goto(
          to.url,
          to.url.href === location.href
            ? // oxlint-disable-next-line typescript/no-deprecated -- the peer range includes SvelteKit 2, whose goto has no `replace`, only `replaceState`
              { replaceState: true }
            : {}
        );
      }
    })();
  });
};

/**
 * The state SvelteKit keeps for a remote query in the browser: `current` holds the value once
 * `ready` is `true`, `loading` is `true` while a fetch is in flight, and `error` is what the last
 * fetch failed with.
 *
 * @stability unstable
 * @since 0.5.0
 * @category models
 */
export type RemoteQueryState<A> = {
  readonly error: App.Error | undefined;
  readonly loading: boolean;
} & (
  | { readonly current: undefined; readonly ready: false }
  | { readonly current: A; readonly ready: true }
);

/**
 * What `remoteQueryAtom` reads from a remote `query`: SvelteKit's `RemoteQuery` from `$app/server`
 * has these, and more.
 *
 * @stability unstable
 * @since 0.5.0
 * @category models
 */
export type RemoteQueryLike<A> = PromiseLike<A> &
  RemoteQueryState<A> & { readonly refresh: () => Promise<void> };

/**
 * What `remoteQueryAtom` reads from a remote `query.live`: SvelteKit's `RemoteLiveQuery` from
 * `$app/server` has these, and more.
 *
 * @stability unstable
 * @since 0.5.0
 * @category models
 */
export type RemoteLiveQueryLike<A> = PromiseLike<A> &
  RemoteQueryState<A> & { readonly reconnect: () => Promise<void> };

type RemoteResource<A> = RemoteQueryLike<A> | RemoteLiveQueryLike<A>;

const notAQuery = (value: unknown): Error => {
  const returned =
    typeof value === "object" && value !== null && "ready" in value
      ? "a resource without refresh or reconnect, as from a prerender function"
      : Object.prototype.toString.call(value);
  return new Error(
    `remoteQueryAtom's function must return a remote query or query.live, as in remoteQueryAtom(() => getTodos()), and it returned ${returned}. ${troubleshooting("remotequeryatoms-function-must-return-a-remote-query")}`
  );
};

// A remote query or query.live has its state fields and a way to fetch again; a prerender
// function's result has no refresh.
const isRemoteResource = (value: unknown): boolean => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return "ready" in value && ("refresh" in value || "reconnect" in value);
};

const checked = <A>(value: RemoteResource<A>): RemoteResource<A> => {
  if (!isRemoteResource(value)) {
    throw notAQuery(value);
  }
  return value;
};

// SvelteKit's own body for an error, when its `handleError` hook adds nothing: an `error(...)`'s
// body, or a 500. The hook can't be run from here, so this is what the server render holds.
const defaultBody = (error: unknown): App.Error =>
  isHttpError(error) ? error.body : { message: "Internal Error", status: 500 };

// The query's state, as a result. An error wins over a value: SvelteKit keeps the last value when a
// refresh fails, and that value becomes the failure's previous success.
const toResult = <A>(
  resource: RemoteResource<A>
): AsyncResult.AsyncResult<A, App.Error> => {
  const { error, loading } = resource;
  if (error !== undefined) {
    return AsyncResult.fail(error, {
      previousSuccess: resource.ready
        ? Option.some(AsyncResult.success(resource.current))
        : Option.none(),
      waiting: loading,
    });
  }
  if (!resource.ready) {
    return AsyncResult.initial(loading);
  }
  return AsyncResult.success(resource.current, { waiting: loading });
};

// Whether two results show the same state, so a run of the effect that changed nothing the atom
// holds doesn't notify its readers.
const sameResult = <A>(
  a: AsyncResult.AsyncResult<A, App.Error>,
  b: AsyncResult.AsyncResult<A, App.Error>
): boolean => {
  if (a._tag !== b._tag || a.waiting !== b.waiting) {
    return false;
  }
  if (a._tag === "Success" && b._tag === "Success") {
    return a.value === b.value;
  }
  if (a._tag === "Failure" && b._tag === "Failure") {
    return (
      Cause.squash(a.cause) === Cause.squash(b.cause) &&
      Option.getOrUndefined(a.previousSuccess)?.value ===
        Option.getOrUndefined(b.previousSuccess)?.value
    );
  }
  return true;
};

const refreshQuery = (resource: RemoteResource<unknown>): void => {
  if ("refresh" in resource) {
    void resource.refresh();
  } else {
    void resource.reconnect();
  }
};

/**
 * Turns a SvelteKit remote `query` or `query.live` into an atom of its result, which follows every
 * change SvelteKit makes to the query: a refresh, a `.set()`, a command's single-flight update, an
 * optimistic `withOverride` and a live push. Pass a function that calls the query, so the atom calls
 * it in each server render and in the browser. Needs SvelteKit 3 with
 * `experimental.remoteFunctions`.
 *
 * - *Server.* The render calls the query, so SvelteKit sends its result with the page and the
 *   browser starts from it without fetching again. Read the atom with `await useAtomResult` or
 *   `useAtomSuspense`: `useAtomValue` renders `Initial` on the server, and warns in development.
 *   Under a `<svelte:boundary>` with a `pending` snippet, the server renders that, and the browser
 *   fetches the query.
 * - *Refresh.* `useAtomRefresh` and `registry.refresh` call the query's `refresh()`, or
 *   `reconnect()` for a live query, and the atom is `waiting` until the new value arrives.
 * - *Failure.* A failure holds SvelteKit's `App.Error`, as `handleError` returned it in the
 *   browser. On the server it holds SvelteKit's default body, as the library can't run your hook,
 *   so a hook that adds fields to it changes the failure between the server's HTML and the browser.
 * - *Arguments.* For a query that takes one, make a family:
 *   `Atom.family((id: string) => remoteQueryAtom(() => getTodo(id)))`.
 *
 * **Example** (A todo list from a remote query)
 *
 * ```ts
 * // src/routes/todos/atoms.ts
 * import { remoteQueryAtom } from "effect-atom-svelte/sveltekit";
 * import { getTodos } from "./todos.remote.ts";
 *
 * export const todosAtom = remoteQueryAtom(() => getTodos());
 * ```
 *
 * ```svelte
 * <script lang="ts">
 *   import { useAtomRefresh, useAtomResult } from "effect-atom-svelte";
 *   import { todosAtom } from "./atoms.ts";
 *
 *   const todos = await useAtomResult(todosAtom);
 *   const refresh = useAtomRefresh(todosAtom);
 * </script>
 * ```
 *
 * @see {@link https://atom.jarrednorris.dev/sveltekit#remote-queries-as-atoms | Remote queries as atoms}
 * @stability unstable
 * @since 0.5.0
 * @category remote functions
 */
export const remoteQueryAtom = <A>(
  query: () => RemoteQueryLike<A> | RemoteLiveQueryLike<A>
): Atom.Atom<AsyncResult.AsyncResult<A, App.Error>> => {
  assertSupportedKit(VERSION);
  const atom: Atom.Atom<AsyncResult.AsyncResult<A, App.Error>> = BROWSER
    ? Atom.readable(
        (get) => {
          const resource = checked(query());
          // Read untracked, so a reactive context the registry reads this in doesn't follow the query.
          let last = untrack(() => toResult(resource));
          let live = true;
          const sync = () => {
            if (!live) {
              return;
            }
            const next = untrack(() => toResult(resource));
            if (!sameResult(last, next)) {
              last = next;
              get.setSelf(next);
            }
          };
          const stop = follow(() => toResult(resource), sync);
          // A navigation renders the next page in a fork, whose effects wait for it to commit, while
          // the fork waits for this atom: settle a pending first result through the query's promise.
          if (last._tag === "Initial" || last.waiting) {
            // A failed fetch is in the query's state too, so either way sync reads it from there.
            Effect.runFork(
              Effect.promise(() => Promise.resolve(resource)).pipe(
                Effect.exit,
                Effect.andThen(Effect.sync(sync))
              )
            );
          }
          get.addFinalizer(() => {
            live = false;
            stop();
          });
          return last;
        },
        // Asks SvelteKit to fetch again, rather than building the atom again.
        () => {
          refreshQuery(checked(query()));
        }
      )
    : Atom.make(
        // Called as the render reads the atom, so SvelteKit sends the result with the page. A
        // function that returns no query is a defect, not the query's failure.
        Effect.suspend(() => {
          const resource = checked(query());
          return Effect.tryPromise({
            catch: defaultBody,
            try: () => Promise.resolve(resource),
          });
        })
      );
  markRemoteQueryAtom(atom);
  return atom;
};
