// useForm in components: attributes, timing in the DOM, submit, lifetimes and hydration.
import { Cause, Effect, Exit, Schema, SchemaGetter } from "effect";
import { hydrate, unmount } from "svelte";
import type { Component } from "svelte";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { commands, userEvent } from "vitest/browser";

import { Form, useForm } from "../src/index.ts";
import { useUnsavedChangesGuard } from "../src/SvelteKit.ts";
import { Rename, makeSlowSave } from "./fixtures/form-atoms.ts";
import FormBilling from "./fixtures/form-billing.svelte";
import FormDialog from "./fixtures/form-dialog.svelte";
import FormSignIn from "./fixtures/form-sign-in.svelte";
import FormSsr from "./fixtures/form-ssr.svelte";
import FormTupleRow from "./fixtures/form-tuple-row.svelte";
import Toggle from "./fixtures/toggle.svelte";
import { sleep } from "./helpers.ts";
import { recorded } from "./stubs/app-navigation.ts";

describe("a sign-in form", () => {
  test("an error waits for the user to leave the field, and is wired to the input", async () => {
    const screen = await render(FormSignIn);
    const email = screen.getByLabelText("Email");
    await email.fill("ada");
    await expect.element(email).not.toHaveAttribute("aria-invalid");
    await userEvent.tab();
    await expect.element(email).toHaveAttribute("aria-invalid", "true");
    const error = screen.getByText("Enter a valid email");
    await expect.element(error).toBeVisible();
    const describedBy = email.element().getAttribute("aria-describedby");
    expect(describedBy).toBe(error.element().id);
    // It has shown an error, so it rechecks as the user types.
    await email.fill("ada@example.com");
    await expect.element(email).not.toHaveAttribute("aria-invalid");
  });

  test("a failed submit shows every error and focuses the first field", async () => {
    const screen = await render(FormSignIn);
    await screen.getByRole("button", { name: "Sign in" }).click();
    await expect.element(screen.getByText("Enter your password")).toBeVisible();
    await expect.element(screen.getByLabelText("Email")).toHaveFocus();
  });

  test("mapError puts a claimed failure on the form", async () => {
    const screen = await render(FormSignIn);
    await screen.getByLabelText("Email").fill("ada@example.com");
    await screen.getByLabelText("Password").fill("wrong");
    await screen.getByRole("button", { name: "Sign in" }).click();
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Wrong email or password");
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("Initial");
  });
});

describe("constraints", () => {
  test("an input after a tuple's rest takes the rest's constraints once the row grows past it", async () => {
    const screen = await render(FormTupleRow);
    const fourth = screen.getByLabelText("Fourth");
    await expect.element(fourth).toHaveAttribute("maxlength", "10");
    await expect.element(fourth).toHaveAttribute("required");
    await screen.getByRole("button", { name: "Add" }).click();
    await expect.element(fourth).toHaveAttribute("maxlength", "2");
    await expect.element(fourth).not.toHaveAttribute("required");
  });
});

describe("focusing the first error", () => {
  test("a failed submit focuses the first field on the page, not the Schema's first", async () => {
    const screen = await render(FormBilling);
    await screen.getByRole("button", { name: "Pay" }).click();
    await expect.element(screen.getByText("Enter a city")).toBeVisible();
    await expect.element(screen.getByLabelText("Street")).toHaveFocus();
    // form.errors keeps the Schema's order.
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("city street");
  });
});

describe("the unsaved-changes guard", () => {
  // Calls the guard's beforeNavigate listener as SvelteKit would, then reads the retry's goto.
  const retryOptions = async (href: string): Promise<unknown> => {
    recorded.listeners = [];
    recorded.gotos = [];
    useUnsavedChangesGuard({ dirty: true }, { confirm: () => true });
    const [listener] = recorded.listeners;
    listener?.({
      cancel: vi.fn<() => void>(),
      to: { url: new URL(href, location.href) },
      type: "link",
      willUnload: false,
    });
    await expect.poll(() => recorded.gotos.length).toBe(1);
    return recorded.gotos[0]?.options;
  };

  test("a retry to another page passes no replaceState, which SvelteKit 3 warns about", async () => {
    await expect(retryOptions("/elsewhere")).resolves.toStrictEqual({});
  });

  test("a retry to the same page replaces its history entry", async () => {
    await expect(retryOptions(location.href)).resolves.toStrictEqual({
      replaceState: true,
    });
  });
});

describe("lifetimes", () => {
  test("a save still finishes when the form is closed, and reopening shows a fresh form", async () => {
    const log: string[] = [];
    const save = makeSlowSave(log);
    const view = await render(FormDialog, { save });
    const title = view.getByLabelText("Title");
    await title.fill("Feed the dog");
    await view.getByRole("button", { name: "Save" }).click();
    await view.getByRole("button", { name: "Close" }).click();
    await expect.poll(() => log).toStrictEqual(["saved Feed the dog"]);
    await view.getByRole("button", { name: "Open" }).click();
    await expect
      .element(view.getByLabelText("Title"))
      .toHaveValue("Feed the cat");
    await expect
      .element(view.getByRole("status"))
      .toHaveTextContent("clean Initial");
  });

  test("initial values that change replace a clean form's values, not a dirty one's", async () => {
    const view = await render(FormDialog, { save: makeSlowSave([]) });
    const title = view.getByLabelText("Title");
    await view.getByRole("button", { name: "Refetch" }).click();
    await expect.element(title).toHaveValue("Walk the dog");
    await title.fill("Mine");
    await view.getByRole("button", { name: "Close" }).click();
    await view.getByRole("button", { name: "Open" }).click();
    await expect
      .element(view.getByLabelText("Title"))
      .toHaveValue("Walk the dog");
  });

  test("a submitted edit form adopts its values, so it is clean again", async () => {
    const view = await render(FormDialog, { save: makeSlowSave([]) });
    await view.getByLabelText("Title").fill("Feed the dog");
    await expect
      .element(view.getByRole("status"))
      .toHaveTextContent("dirty Initial");
    await view.getByRole("button", { name: "Save" }).click();
    await expect
      .element(view.getByRole("status"))
      .toHaveTextContent("clean Success");
  });
});

describe("a form whose RegistryProvider goes away while it submits", () => {
  // A dialog with its own RegistryProvider, closed while its form submits: the provider disposes
  // of its registry, which ends what the submit was waiting on.

  /** Collects the page's unhandled rejections for the rest of the test; vitest then doesn't fail on them. */
  const collectRejections = (): unknown[] => {
    const reasons: unknown[] = [];
    const onRejection = (event: PromiseRejectionEvent) => {
      event.preventDefault();
      reasons.push(event.reason);
    };
    window.addEventListener("unhandledrejection", onRejection);
    onTestFinished(() => {
      window.removeEventListener("unhandledrejection", onRejection);
    });
    return reasons;
  };

  const timedOut = Symbol("timed out");
  const within = async <A>(promise: Promise<A>) =>
    await Promise.race([
      promise,
      (async () => {
        await sleep("1 second");
        return timedOut;
      })(),
    ]);

  const expectInterrupted = (exit: unknown) => {
    expect(
      Exit.isExit(exit) &&
        Exit.isFailure(exit) &&
        Cause.hasInterruptsOnly(exit.cause)
    ).toBe(true);
  };

  interface Submitting {
    readonly submit: () => Promise<Exit.Exit<unknown, unknown>>;
    readonly validate: () => Promise<boolean>;
    readonly submitting: boolean;
    readonly attrs: { readonly onsubmit: (event: Event) => void };
  }

  /** Mounts the form `create` makes under a provider of its own, which `close` unmounts. */
  const openDialog = async (create: () => Submitting) => {
    let form!: Submitting;
    const screen = await render(Toggle, {
      // No registry: the provider makes its own, and disposes of it on close.
      registry: undefined as never,
      setup: () => {
        form = create();
        return () => "";
      },
      show: true,
    });
    const close = async () => {
      await screen.rerender({ show: false });
    };
    return { close, form };
  };

  const renameForm = (save: ReturnType<typeof makeSlowSave>) => () =>
    useForm(Rename, {
      id: "rename",
      initialValues: { title: "Feed the cat" },
      submit: { atom: save },
    });

  test("a save in flight ends the submit as interrupted", async () => {
    const log: string[] = [];
    const { close, form } = await openDialog(renameForm(makeSlowSave(log)));
    const pending = form.submit();
    await expect.poll(() => form.submitting).toBe(true);
    await close();
    expectInterrupted(await within(pending));
  });

  test("closing while the form's own submit handler saves leaves no unhandled rejection", async () => {
    const rejections = collectRejections();
    const { close, form } = await openDialog(renameForm(makeSlowSave([])));
    form.attrs.onsubmit(new Event("submit"));
    await expect.poll(() => form.submitting).toBe(true);
    await close();
    await sleep("100 millis");
    expect(rejections).toStrictEqual([]);
  });

  test("a submit waiting on an async check ends as interrupted, and the save never runs; validate ends false", async () => {
    const SlowCheck = Form.make(
      Schema.Struct({
        title: Schema.String.pipe(
          Schema.decode({
            decode: SchemaGetter.checkEffect<string>(() =>
              Effect.sleep("200 millis").pipe(Effect.as(undefined))
            ),
            encode: SchemaGetter.passthrough(),
          })
        ),
      })
    );
    const log: string[] = [];
    const { close, form } = await openDialog(() =>
      useForm(SlowCheck, {
        id: "rename",
        initialValues: { title: "Feed the cat" },
        submit: { atom: makeSlowSave(log) },
      })
    );
    const pending = form.submit();
    const validated = form.validate();
    await close();
    expectInterrupted(await within(pending));
    await expect(within(validated)).resolves.toBe(false);
    await sleep("100 millis");
    expect(log).toStrictEqual([]);
  });
});

describe("server rendering", () => {
  test("the server's ids match the browser's, so hydration keeps the inputs", async () => {
    const { body, head } = await commands.renderOnServer(
      "/test/fixtures/form-ssr.svelte"
    );
    // oxlint-disable-next-line github/no-dynamic-script-tag -- stands in for the hydratable script SvelteKit puts in the server's <head>
    const script = document.createElement("script");
    script.textContent =
      new DOMParser().parseFromString(head, "text/html").querySelector("script")
        ?.textContent ?? "";
    document.head.append(script);
    const target = document.createElement("div");
    // oxlint-disable-next-line github/no-inner-html -- the server's own rendered HTML, which hydrate() expects to find in the DOM
    target.innerHTML = body;
    document.body.append(target);
    const serverInput = target.querySelector("input");
    const serverId = serverInput?.id;
    expect(serverId?.length).toBeGreaterThan(0);
    const warnings: unknown[] = [];
    const { warn } = console;
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    const app = hydrate(FormSsr as Component, { props: {}, target });
    onTestFinished(async () => {
      console.warn = warn;
      await unmount(app);
      target.remove();
      script.remove();
      Reflect.deleteProperty(window, "__svelte");
    });
    await sleep("10 millis");
    console.warn = warn;
    expect(target.querySelector("input")).toBe(serverInput);
    expect(target.querySelector("label")?.getAttribute("for")).toBe(serverId);
    expect(warnings).toStrictEqual([]);
  }, 120_000);
});
