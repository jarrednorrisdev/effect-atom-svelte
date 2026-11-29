// Form instances without Svelte: values, validation timing, submit and arrays.
import {
  Cause,
  Data,
  Effect,
  Exit,
  Layer,
  Option,
  Result,
  Schema,
} from "effect";
import type { SchemaIssue } from "effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { assert, describe, expect, test } from "vitest";

import { Form } from "../src/index.ts";
import { engineOf } from "../src/internal/form/engineOf.ts";
import { sleep } from "./helpers.ts";

const tick = () => sleep(0);

const SignIn = Form.make(
  Schema.Struct({
    email: Schema.String.check(
      Schema.isPattern(/^\S+@\S+$/u, { message: "Enter a valid email" })
    ),
    password: Schema.String.check(
      Schema.isNonEmpty({ message: "Enter your password" })
    ),
  })
);

const signIn = () =>
  Form.instance(SignIn, {
    id: "f",
    initialValues: { email: "", password: "" },
  });

describe("values", () => {
  test("a field reads and writes its value, and knows whether it's dirty", () => {
    const form = signIn();
    const email = form.field("email");
    expect(email.value).toBe("");
    email.value = "ada@example.com";
    expect(form.values).toStrictEqual({
      email: "ada@example.com",
      password: "",
    });
    expect(email.dirty).toBe(true);
    expect(form.field("password").dirty).toBe(false);
    expect(form.dirty).toBe(true);
    form.dispose();
  });

  test("reset brings back the initial values, and the form is clean again", () => {
    const form = signIn();
    form.field("email").value = "ada@example.com";
    form.reset();
    expect(form.values.email).toBe("");
    expect(form.dirty).toBe(false);
    form.dispose();
  });

  test("ids and names come from the instance id and the path", () => {
    const form = signIn();
    const email = form.field("email");
    expect(email.attrs).toMatchObject({ id: "f-email", name: "email" });
    expect(email.errorId).toBe("f-email-error");
    form.dispose();
  });
});

describe("validation timing", () => {
  test("an error waits for blur, then follows input until it passes", async () => {
    const form = signIn();
    const email = form.field("email");
    email.value = "ada";
    await tick();
    expect(email.error).toBeUndefined();
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    email.blur();
    expect(email.error).toBe("Enter a valid email");
    expect(email.touched).toBe(true);
    email.value = "ada@example.com";
    await tick();
    expect(email.error).toBeUndefined();
    // It has shown an error, so input reveals the next one.
    email.value = "ada@";
    await tick();
    expect(email.error).toBe("Enter a valid email");
    form.dispose();
  });

  test("submit reveals every error and reports them", async () => {
    const form = signIn();
    const exit = await form.submit();
    expect(Exit.isFailure(exit)).toBe(true);
    expect(form.errors.map((entry) => entry.path)).toStrictEqual([
      ["email"],
      ["password"],
    ]);
    expect(form.field("password").error).toBe("Enter your password");
    expect(form.submitCount).toBe(1);
    form.dispose();
  });

  test("valid follows the values without showing anything", async () => {
    const form = signIn();
    await tick();
    expect(form.valid).toBe(false);
    form.setValues({ email: "ada@example.com", password: "x" });
    await tick();
    expect(form.valid).toBe(true);
    expect(form.errors).toStrictEqual([]);
    form.dispose();
  });

  test("setValues shows a touched field's error at once, and an untouched one's waits", async () => {
    const form = signIn();
    form.setValues({ email: "ada@example.com", password: "x" });
    await tick();
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    form.field("email").blur();
    form.setValues({ email: "ada", password: "" });
    await tick();
    expect(form.field("email").error).toBe("Enter a valid email");
    expect(form.field("password").error).toBeUndefined();
    form.dispose();
  });

  test("revertToLastSubmit counts as a change made in code", async () => {
    const form = signIn();
    form.setValues({ email: "ada@example.com", password: "x" });
    await tick();
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    form.field("email").blur();
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    form.field("password").blur();
    form.field("password").value = "xy";
    await tick();
    form.revertToLastSubmit();
    await tick();
    expect(form.field("email").error).toBe("Enter a valid email");
    expect(form.field("password").error).toBe("Enter your password");
    form.dispose();
  });

  test("validate(paths) shows only those paths", async () => {
    const form = signIn();
    await expect(form.validate(["email"])).resolves.toBe(false);
    expect(form.field("email").error).toBe("Enter a valid email");
    expect(form.field("password").error).toBeUndefined();
    form.field("email").value = "ada@example.com";
    await expect(form.validate(["email"])).resolves.toBe(true);
    form.dispose();
  });
});

describe("messages", () => {
  const Reset = Schema.Struct({
    confirmPassword: Schema.String,
    password: Schema.String.check(Schema.isMinLength(8)),
  }).check(
    Schema.makeFilter(
      ({ password, confirmPassword }) =>
        password === confirmPassword || {
          issue: "Mismatch",
          path: ["confirmPassword"],
        },
      { message: "Passwords do not match" }
    )
  );

  test("an annotated cross-field message lands on its path and beats a custom hook", async () => {
    const form = Form.instance(
      Form.make(Reset, { checkHook: () => "hooked", leafHook: () => "leaf" }),
      {
        id: "r",
        initialValues: { confirmPassword: "abcdefgy", password: "abcdefgh" },
      }
    );
    await form.submit();
    expect(form.errors).toStrictEqual([
      { message: "Passwords do not match", path: ["confirmPassword"] },
    ]);
    form.field("password").value = "abc";
    await tick();
    // The check on the length is unannotated, so the hook names it.
    expect(form.field("password").error).toBe("hooked");
    form.dispose();
  });

  // A value that's none of a union's members fails as an AnyOf with no inner issues, not a leaf.
  const Size = Schema.Literals(["s", "m"]);
  const sizeHook = (issue: SchemaIssue.Leaf) =>
    issue._tag === "InvalidType" ? "Choose a size" : undefined;

  test.each([
    ["Literals", Size],
    [
      "a Union of Literal",
      Schema.Union([Schema.Literal("s"), Schema.Literal("m")]),
    ],
    ["an optional Literals", Schema.optional(Size)],
    ["an optionalKey Literals", Schema.optionalKey(Size)],
    ["a NullOr Literals", Schema.NullOr(Size)],
  ])("leafHook names a value outside %s", async (_, size) => {
    const form = Form.instance(
      Form.make(Schema.Struct({ size }), { leafHook: sizeHook }),
      { id: "l", initialValues: { size: "xl" } as never }
    );
    await form.submit();
    expect(form.errors).toStrictEqual([
      { message: "Choose a size", path: ["size"] },
    ]);
    form.dispose();
  });

  test.each([
    ["no leafHook", {}],
    [
      "a leafHook that names only a missing key",
      {
        leafHook: (issue: SchemaIssue.Leaf) =>
          issue._tag === "MissingKey" ? "Required" : undefined,
      },
    ],
  ])(
    "a value outside Literals keeps Effect's message with %s",
    async (_, options) => {
      const form = Form.instance(
        Form.make(Schema.Struct({ size: Size }), options),
        { id: "l", initialValues: { size: "xl" } as never }
      );
      await form.submit();
      expect(form.errors).toStrictEqual([
        { message: 'Expected "s" | "m"', path: ["size"] },
      ]);
      form.dispose();
    }
  );

  test("a message annotation on Literals beats leafHook", async () => {
    const form = Form.instance(
      Form.make(
        Schema.Struct({
          size: Size.annotate({ message: "Pick s or m" }),
        }),
        { leafHook: sizeHook }
      ),
      { id: "l", initialValues: { size: "xl" } as never }
    );
    await form.submit();
    expect(form.errors).toStrictEqual([
      { message: "Pick s or m", path: ["size"] },
    ]);
    form.dispose();
  });
});

class Down extends Schema.TaggedError<Down>()("Down", {
  reason: Schema.String,
}) {}
class Taken extends Schema.TaggedError<Taken>()("Taken", {
  email: Schema.String,
}) {}
class Boom extends Schema.TaggedError<Boom>()("Boom", {
  reason: Schema.String,
}) {}

describe("submit", () => {
  test("success adopts the submitted values as initial values", async () => {
    const save = Atom.fn((input: { email: string }) =>
      Effect.succeed(input.email.length)
    );
    const form = Form.instance(SignIn, {
      id: "s",
      initialValues: { email: "", password: "" },
      submit: { atom: save },
    });
    form.setValues({ email: "ada@example.com", password: "x" });
    const exit = await form.submit();
    expect(exit).toStrictEqual(Exit.succeed(15));
    expect(form.dirty).toBe(false);
    expect(Option.getOrThrow(form.lastSubmitted).encoded.email).toBe(
      "ada@example.com"
    );
    expect(form.initialValues.email).toBe("ada@example.com");
    expect(AsyncResult.isSuccess(form.submitResult)).toBe(true);
    form.dispose();
  });

  test("mapError claims a failure onto a field, and an edit clears it", async () => {
    const save = Atom.fn((input: { email: string }) =>
      Effect.fail(new Taken(input))
    );
    const form = Form.instance(SignIn, {
      id: "s",
      initialValues: { email: "ada@example.com", password: "x" },
      mapError: (error) =>
        error._tag === "Taken" ? { fields: { email: "Taken" } } : undefined,
      submit: { atom: save },
    });
    await form.submit();
    expect(form.field("email").error).toBe("Taken");
    expect(AsyncResult.isInitial(form.submitResult)).toBe(true);
    form.field("email").value = "bob@example.com";
    expect(form.field("email").error).toBeUndefined();
    form.dispose();
  });

  test("an unclaimed failure stays in submitResult", async () => {
    const save = Atom.fn((input: { email: string }) =>
      Effect.fail(new Boom({ reason: input.email }))
    );
    const form = Form.instance(SignIn, {
      id: "s",
      initialValues: { email: "ada@example.com", password: "x" },
      mapError: () => {
        // Claims no failure.
      },
      submit: { atom: save },
    });
    await form.submit();
    expect(AsyncResult.isFailure(form.submitResult)).toBe(true);
    form.dispose();
  });

  test("a second submit while one runs gets the same result, and payload gets args", async () => {
    let calls = 0;
    const save = Atom.fn((input: { id: number; email: string }) =>
      Effect.sleep("10 millis").pipe(
        Effect.map(() => {
          calls += 1;
          return input.id;
        })
      )
    );
    const form = Form.instance(SignIn, {
      id: "s",
      initialValues: { email: "ada@example.com", password: "x" },
      submit: {
        atom: save,
        payload: (decoded, id: number) => ({ email: decoded.email, id }),
      },
    });
    const [a, b] = await Promise.all([form.submit(7), form.submit(8)]);
    expect(a).toStrictEqual(Exit.succeed(7));
    expect(b).toBe(a);
    expect(calls).toBe(1);
    form.dispose();
  });

  test("a submit that settles after a reset leaves the fresh form alone", async () => {
    const save = Atom.fn<{ email: string }>()(() =>
      Effect.sleep("10 millis").pipe(Effect.as("saved"))
    );
    const form = Form.instance(SignIn, {
      id: "s",
      initialValues: { email: "ada@example.com", password: "x" },
      submit: { atom: save },
    });
    const pending = form.submit();
    await tick();
    expect(form.submitting).toBe(true);
    form.reset();
    expect(form.submitting).toBe(false);
    await pending;
    expect(AsyncResult.isInitial(form.submitResult)).toBe(true);
    expect(Option.isNone(form.lastSubmitted)).toBe(true);
    form.dispose();
  });
});

describe("a submit whose own code throws", () => {
  // App code the submit runs: a throw there is a defect, which ends the submit as a failed save
  // does, so a button disabled while submitting works again.
  const bug = new TypeError("Cannot read properties of undefined");
  const values = { email: "ada@example.com", password: "x" };

  /** How a submit ended: its defect, whether submitResult holds that failure, and whether it still submits. */
  const ending = (
    form: {
      readonly submitting: boolean;
      readonly submitResult: AsyncResult.AsyncResult<unknown, unknown>;
    },
    exit: Exit.Exit<unknown, unknown>
  ) => ({
    defect: Exit.isFailure(exit)
      ? Result.getOrUndefined(Cause.findDefect(exit.cause))
      : undefined,
    inSubmitResult:
      Exit.isFailure(exit) &&
      AsyncResult.isFailure(form.submitResult) &&
      form.submitResult.cause === exit.cause,
    submitting: form.submitting,
  });
  const endedByBug = { defect: bug, inSubmitResult: true, submitting: false };

  test("a mapError that throws keeps the save's failure, with the throw as a defect", async () => {
    const save = Atom.fn((input: { email: string }) =>
      Effect.fail(new Boom({ reason: input.email }))
    );
    const form = Form.instance(SignIn, {
      id: "s",
      initialValues: values,
      mapError: () => {
        throw bug;
      },
      submit: { atom: save },
    });
    const exit = await form.submit();
    expect(ending(form, exit)).toStrictEqual(endedByBug);
    assert(Exit.isFailure(exit));
    expect(Cause.findErrorOption(exit.cause)).toStrictEqual(
      Option.some(new Boom({ reason: "ada@example.com" }))
    );
    form.dispose();
  });

  test("a payload that throws ends the submit before the save", async () => {
    let calls = 0;
    const save = Atom.fn((input: { email: string }) =>
      Effect.sync(() => {
        calls += 1;
        return input.email;
      })
    );
    const form = Form.instance(SignIn, {
      id: "s",
      initialValues: values,
      submit: {
        atom: save,
        payload: (): { email: string } => {
          throw bug;
        },
      },
    });
    expect(ending(form, await form.submit())).toStrictEqual(endedByBug);
    expect(calls).toBe(0);
    form.dispose();
  });

  test("an Atom.fn that throws before returning its Effect ends the submit", async () => {
    const save = Atom.fn((input: { email: string }) => {
      if (input.email.length > 0) {
        throw bug;
      }
      return Effect.succeed(input.email);
    });
    const form = Form.instance(SignIn, {
      id: "s",
      initialValues: values,
      submit: { atom: save },
    });
    expect(ending(form, await form.submit())).toStrictEqual(endedByBug);
    form.dispose();
  });
});

describe("arrays", () => {
  const Order = Form.make(
    Schema.Struct({
      items: Schema.Array(
        Schema.Struct({
          name: Schema.NonEmptyString,
          qty: Schema.NonEmptyString,
        })
      ),
    })
  );

  const submittedOrder = async () => {
    const form = Form.instance(Order, {
      id: "o",
      initialValues: {
        items: [
          { name: "Paper", qty: "2" },
          { name: "Ink", qty: "" },
          { name: "Stapler", qty: "1" },
        ],
      },
    });
    await form.submit();
    return form;
  };

  test("an item's error and touched state move with it", async () => {
    const form = await submittedOrder();
    const items = form.array("items");
    expect(items.items[1]?.fields.field("qty").error).toBeDefined();
    const key = items.items[1]?.key;
    items.move(1, 0);
    expect(items.items[0]?.key).toBe(key);
    expect(form.field(["items", 0, "qty"]).error).toBeDefined();
    expect(form.field(["items", 1, "qty"]).error).toBeUndefined();
    await tick();
    expect(form.errors.map((entry) => entry.path)).toStrictEqual([
      ["items", 0, "qty"],
    ]);
    form.dispose();
  });

  test("removing an item drops its error", async () => {
    const form = await submittedOrder();
    form.array("items").remove(1);
    await tick();
    expect(form.errors).toStrictEqual([]);
    form.dispose();
  });

  test("append gives a new key, and ids use it", () => {
    const form = Form.instance(Order, {
      id: "o",
      initialValues: { items: [] },
    });
    const items = form.array("items");
    items.append({ name: "", qty: "" });
    const [first] = items.items;
    expect(first?.fields.field("name").id).toBe(`o-items-_${first?.key}-name`);
    form.dispose();
  });
});

describe("dirty follows array items", () => {
  const ListValues = Schema.Struct({
    items: Schema.Array(
      Schema.Struct({ name: Schema.String, tags: Schema.Array(Schema.String) })
    ),
  });
  const List = Form.make(ListValues);
  const abc = () => ({
    items: [
      { name: "a", tags: ["a1", "a2"] },
      { name: "b", tags: ["b1"] },
      { name: "c", tags: [] },
    ],
  });
  // Each item's `name` field's dirty flag, in the items' current order.
  const dirtyNames = (form: Form.Group<typeof ListValues.Encoded>) =>
    form
      .array("items")
      .items.map((item) => [
        item.fields.field("name").value,
        item.fields.field("name").dirty,
      ]);
  const list = () => Form.instance(List, { id: "l", initialValues: abc() });

  test("removing an item leaves the others clean", () => {
    const form = list();
    form.array("items").remove(0);
    expect(dirtyNames(form)).toStrictEqual([
      ["b", false],
      ["c", false],
    ]);
    // The list itself changed.
    expect(form.field("items").dirty).toBe(true);
    expect(form.dirty).toBe(true);
    form.dispose();
  });

  test("moving or swapping items leaves them clean, and an edit stays with its item", () => {
    const form = list();
    const items = form.array("items");
    items.move(0, 2);
    expect(dirtyNames(form)).toStrictEqual([
      ["b", false],
      ["c", false],
      ["a", false],
    ]);
    expect(items.items.map((item) => item.field.dirty)).toStrictEqual([
      false,
      false,
      false,
    ]);
    expect(form.field("items").dirty).toBe(true);
    form.field(["items", 0, "name"]).value = "B";
    // A swap of the first two.
    items.move(1, 0);
    expect(dirtyNames(form)).toStrictEqual([
      ["c", false],
      ["B", true],
      ["a", false],
    ]);
    form.dispose();
  });

  test("an appended item, or one replaced, is dirty: it has no initial value", () => {
    const form = list();
    const items = form.array("items");
    items.append({ name: "d", tags: [] });
    items.replace(1, { name: "e", tags: [] });
    expect(dirtyNames(form)).toStrictEqual([
      ["a", false],
      ["e", true],
      ["c", false],
      ["d", true],
    ]);
    expect(items.items[3]?.field.dirty).toBe(true);
    form.dispose();
  });

  test("nested arrays compare by item too", () => {
    const form = list();
    const items = form.array("items");
    const tags = (index: number) =>
      items.items[index]?.fields
        .array("tags")
        .items.map((tag) => tag.field.dirty);
    items.items[0]?.fields.array("tags").remove(0);
    expect(tags(0)).toStrictEqual([false]);
    items.remove(0);
    expect(tags(0)).toStrictEqual([false]);
    items.items[0]?.fields.array("tags").append("b2");
    expect(tags(0)).toStrictEqual([false, true]);
    form.dispose();
  });

  test("reset with new values compares with those, by item", () => {
    const form = list();
    form.reset({
      items: [
        { name: "x", tags: [] },
        { name: "y", tags: [] },
      ],
    });
    form.array("items").remove(0);
    expect(dirtyNames(form)).toStrictEqual([["y", false]]);
    form.reset();
    expect(dirtyNames(form)).toStrictEqual([
      ["x", false],
      ["y", false],
    ]);
    form.dispose();
  });

  test("after a submit, the submitted items are the initial ones, even if they moved during it", async () => {
    const save = Atom.fn((input: unknown) =>
      Effect.sleep("10 millis").pipe(Effect.as(input))
    );
    const form = Form.instance(List, {
      id: "l",
      initialValues: abc(),
      submit: { atom: save },
    });
    const items = form.array("items");
    items.remove(0);
    await tick();
    const submitting = form.submit();
    await tick();
    expect(form.submitting).toBe(true);
    items.move(0, 1);
    expect(Exit.isSuccess(await submitting)).toBe(true);
    expect(form.initialValues.items.map((item) => item.name)).toStrictEqual([
      "b",
      "c",
    ]);
    expect(dirtyNames(form)).toStrictEqual([
      ["c", false],
      ["b", false],
    ]);
    form.dispose();
  });

  test("a clean form takes new initial values, longer ones too, and stays clean", () => {
    const engine = engineOf(List, {
      id: "l",
      initialValues: abc(),
      registry: AtomRegistry.make(),
      validates: false,
    });
    const form = engine.root;
    const next = abc();
    engine.setInitial({ items: [...next.items, { name: "d", tags: ["d1"] }] });
    const { items } = form.array("items");
    expect(items.map((item) => item.fields.field("name").value)).toStrictEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    expect(items.map((item) => item.field.dirty)).toStrictEqual([
      false,
      false,
      false,
      false,
    ]);
    engine.dispose();
  });

  test("revertToLastSubmit after a remove or move leaves every item clean", () => {
    const form = list();
    const items = form.array("items");
    items.remove(0);
    form.field(["items", 0, "name"]).touched = true;
    form.revertToLastSubmit();
    expect(dirtyNames(form)).toStrictEqual([
      ["a", false],
      ["b", false],
      ["c", false],
    ]);
    // b kept its key, and its touched state with it.
    expect(form.field(["items", 1, "name"]).touched).toBe(true);
    items.move(0, 2);
    form.revertToLastSubmit();
    expect(dirtyNames(form)).toStrictEqual([
      ["a", false],
      ["b", false],
      ["c", false],
    ]);
    form.dispose();
  });

  test.each([false, true])(
    "revertToLastSubmit goes back to the submitted items (resetOnSuccess: %s)",
    async (resetOnSuccess) => {
      const save = Atom.fn((input: unknown) => Effect.succeed(input));
      const form = Form.instance(List, {
        id: "l",
        initialValues: abc(),
        resetOnSuccess,
        submit: { atom: save },
      });
      const items = form.array("items");
      items.remove(0);
      await tick();
      expect(Exit.isSuccess(await form.submit())).toBe(true);
      items.move(0, 1);
      form.revertToLastSubmit();
      expect(form.values.items.map((item) => item.name)).toStrictEqual([
        "b",
        "c",
      ]);
      // Without resetOnSuccess the submitted items are the initial ones; with it, the initial
      // values are a, b and c again, and b and c are new items.
      expect(dirtyNames(form).map(([, dirty]) => dirty)).toStrictEqual(
        resetOnSuccess ? [true, true] : [false, false]
      );
      form.dispose();
    }
  );

  test("revertToLastSubmit to the values already there checks them again with the keys it brings back", async () => {
    const Named = Form.make(
      Schema.Struct({
        items: Schema.Array(Schema.Struct({ name: Schema.NonEmptyString })),
      })
    );
    const initialValues = { items: [{ name: "" }, { name: "b" }] };
    const form = Form.instance(Named, { id: "n", initialValues });
    form.array("items").move(0, 1);
    // The same object: each item takes the key of the one at its index.
    form.setValues(initialValues);
    await tick();
    form.revertToLastSubmit();
    await tick();
    expect(
      form.array("items").items.map((item) => item.fields.field("name").issue)
    ).toStrictEqual([expect.any(String), undefined]);
    form.dispose();
  });

  test("new initial values for a dirty form pair with the old ones by position", () => {
    const engine = engineOf(List, {
      id: "l",
      initialValues: abc(),
      registry: AtomRegistry.make(),
      validates: false,
    });
    const form = engine.root;
    form.array("items").remove(0);
    // Refetched: b's name changed on the server.
    engine.setInitial({
      items: [
        { name: "a", tags: ["a1", "a2"] },
        { name: "b2", tags: ["b1"] },
        { name: "c", tags: [] },
      ],
    });
    expect(form.values).toStrictEqual({
      items: [
        { name: "b", tags: ["b1"] },
        { name: "c", tags: [] },
      ],
    });
    expect(
      form.array("items").items.map((item) => item.fields.field("name").dirty)
    ).toStrictEqual([true, false]);
    engine.dispose();
  });
});

describe("constraints", () => {
  test("tuple positions use their own schema constraints inside arrays", () => {
    const Pairs = Form.make(
      Schema.Struct({
        pairs: Schema.Array(
          Schema.Tuple([
            Schema.String.check(Schema.isMaxLength(2)),
            Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(10)),
          ])
        ),
      })
    );
    const form = Form.instance(Pairs, {
      id: "pairs",
      initialValues: {
        pairs: [
          ["", ""],
          ["", ""],
        ],
      },
    });
    try {
      expect(form.field(["pairs", 1, 1]).constraints).toStrictEqual({
        maxlength: 10,
        minlength: 3,
        required: true,
      });
      expect(form.field(["pairs", 1, 0]).constraints).toStrictEqual({
        maxlength: 2,
      });
    } finally {
      form.dispose();
    }
  });

  test("elements after a tuple's rest are counted from its end", () => {
    const Row = Form.make(
      Schema.Struct({
        row: Schema.TupleWithRest(
          Schema.Tuple([Schema.String.check(Schema.isMaxLength(1))]),
          [
            Schema.String.check(Schema.isMaxLength(2)),
            Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(10)),
          ]
        ),
      })
    );
    const form = Form.instance(Row, {
      id: "row",
      initialValues: { row: ["", "", "", ""] },
    });
    try {
      expect(form.field(["row", 0]).constraints).toStrictEqual({
        maxlength: 1,
      });
      expect(form.field(["row", 2]).constraints).toStrictEqual({
        maxlength: 2,
      });
      expect(form.field(["row", 3]).constraints).toStrictEqual({
        maxlength: 10,
        minlength: 3,
        required: true,
      });
      // One more item makes index 3 a rest element, and the new last one the trailing element.
      form.setValues({ row: ["", "", "", "", ""] });
      expect(form.field(["row", 3]).constraints).toStrictEqual({
        maxlength: 2,
      });
      expect(form.field(["row", 4]).constraints).toStrictEqual({
        maxlength: 10,
        minlength: 3,
        required: true,
      });
    } finally {
      form.dispose();
    }
  });

  test("lengths, ranges and patterns come from the Schema's checks", () => {
    const Preset = Form.make(
      Schema.Struct({
        code: Schema.optional(
          Schema.String.check(Schema.isPattern(/[A-Z]{3}/u))
        ),
        name: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(40)),
        width: Schema.FiniteFromString.check(
          Schema.isBetween({ maximum: 12_000, minimum: 16 })
        ),
      })
    );
    const form = Form.instance(Preset, {
      id: "p",
      initialValues: { name: "", width: "100" },
    });
    expect(form.field("name").constraints).toStrictEqual({
      maxlength: 40,
      minlength: 1,
      required: true,
    });
    expect(form.field("width").constraints).toStrictEqual({
      max: 12_000,
      min: 16,
    });
    expect(form.field("code").constraints).toStrictEqual({});
    form.dispose();
  });
});

describe("unions", () => {
  const Model = Form.make(
    Schema.Struct({
      body: Schema.Union([
        Schema.Struct({
          dressSize: Schema.NonEmptyString,
          gender: Schema.Literal("Female"),
        }),
        Schema.Struct({
          chest: Schema.NonEmptyString,
          gender: Schema.Literal("Male"),
          waist: Schema.NonEmptyString,
        }),
      ]),
      name: Schema.NonEmptyString,
    })
  );

  test("only the active member's fields report errors", async () => {
    const form = Form.instance(Model, {
      id: "m",
      initialValues: { body: { dressSize: "", gender: "Female" }, name: "Ada" },
    });
    await form.submit();
    expect(form.errors.map((entry) => entry.path)).toStrictEqual([
      ["body", "dressSize"],
    ]);
    form.field(["body", "gender"]).value = "Male";
    await tick();
    expect(form.errors.map((entry) => entry.path)).toStrictEqual([
      ["body", "chest"],
      ["body", "waist"],
    ]);
    form.dispose();
  });
});

describe("registry", () => {
  test("an instance can live in a registry the caller passes", () => {
    const registry = AtomRegistry.make();
    const form = Form.instance(SignIn, {
      id: "x",
      initialValues: { email: "", password: "" },
      registry,
    });
    form.field("email").value = "a";
    expect(form.values.email).toBe("a");
    form.dispose();
  });
});

describe("more instance options", () => {
  const Settings = Form.make(Schema.Struct({ name: Schema.NonEmptyString }));

  test("autoSubmit submits each valid change, queuing the latest while one runs", async () => {
    const saved: string[] = [];
    const save = Atom.fn((input: { name: string }) =>
      Effect.sleep("10 millis").pipe(Effect.map(() => saved.push(input.name)))
    );
    const form = Form.instance(Settings, {
      autoSubmit: true,
      id: "a",
      initialValues: { name: "Ada" },
      submit: { atom: save },
    });
    await tick();
    expect(saved).toStrictEqual([]);
    form.field("name").value = "Bo";
    await tick();
    form.field("name").value = "Bob";
    await tick();
    form.field("name").value = "";
    await tick();
    form.field("name").value = "Bobby";
    await sleep("60 millis");
    expect(saved).toStrictEqual(["Bo", "Bobby"]);
    form.dispose();
  });

  test("values can live in an atom the caller owns", () => {
    const draft = Atom.make({ name: "Draft" });
    const registry = AtomRegistry.make();
    const form = Form.instance(Settings, {
      id: "v",
      initialValues: { name: "" },
      registry,
      values: draft,
    });
    expect(form.field("name").value).toBe("Draft");
    form.field("name").value = "Edited";
    expect(registry.get(draft)).toStrictEqual({ name: "Edited" });
    expect(form.dirty).toBe(true);
    form.dispose();
  });

  test("a write straight to the caller's atom counts as a change made in code", async () => {
    const draft = Atom.make({ name: "Ada" });
    const registry = AtomRegistry.make();
    const form = Form.instance(Settings, {
      id: "w",
      initialValues: { name: "Ada" },
      registry,
      values: draft,
    });
    const name = form.field("name");
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    name.blur();
    name.value = "Bo";
    await tick();
    registry.set(draft, { name: "" });
    await tick();
    expect(name.error).toBeDefined();
    form.dispose();
  });

  test("typing through a derived values atom keeps the field's own timing", async () => {
    const source = Atom.make({ name: "Ada" });
    // Each read builds a new object, as a derived atom does.
    const copying = Atom.writable(
      (get) => ({ ...get(source) }),
      (ctx, value: { name: string }) => {
        ctx.set(source, value);
      }
    );
    const form = Form.instance(Settings, {
      id: "d2",
      initialValues: { name: "Ada" },
      registry: AtomRegistry.make(),
      values: copying,
    });
    await tick();
    const name = form.field("name");
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    name.blur();
    name.value = "";
    await tick();
    expect(name.error).toBeUndefined();
    form.dispose();
  });

  test("a server error on a file clears when a different file is picked", () => {
    const Upload = Form.make(
      Schema.Struct({ avatar: Schema.instanceOf(File) })
    );
    const form = Form.instance(Upload, {
      id: "u",
      initialValues: { avatar: new File(["a"], "a.png") },
    });
    const avatar = form.field("avatar");
    expect(avatar.dirty).toBe(false);
    form.setErrors({ fields: { avatar: "Too large" } });
    avatar.value = new File(["bbb"], "b.png");
    expect(avatar.error).toBeUndefined();
    expect(avatar.dirty).toBe(true);
    form.dispose();
  });

  test("an Equal value compares by content, any other class instance by identity", () => {
    class Money extends Data.Class<{ readonly cents: number }> {}
    const Prices = Form.make(
      Schema.Struct({
        price: Schema.instanceOf(Money),
        tip: Schema.Option(Schema.Finite),
      })
    );
    const form = Form.instance(Prices, {
      id: "p",
      initialValues: {
        price: new Money({ cents: 100 }),
        tip: Option.some(5),
      },
    });
    form.field("tip").value = Option.some(5);
    expect(form.field("tip").dirty).toBe(false);
    form.field("price").value = new Money({ cents: 100 });
    expect(form.field("price").dirty).toBe(true);
    form.dispose();
  });

  test("a manual error clears when its field changes, and a form error with it", () => {
    const form = Form.instance(Settings, {
      id: "m",
      initialValues: { name: "Ada" },
    });
    form.setErrors({ fields: { name: "Taken" }, form: "Try again" });
    expect(form.field("name").error).toBe("Taken");
    expect(form.valid).toBe(false);
    form.field("name").value = "Bo";
    expect(form.field("name").error).toBeUndefined();
    expect(form.rootError).toBeUndefined();
    form.dispose();
  });

  test("a manual form error clears on reset", () => {
    const form = Form.instance(Settings, {
      id: "m",
      initialValues: { name: "Ada" },
    });
    form.setErrors({ fields: { name: "Taken" }, form: "Try again" });
    expect(form.rootError).toBe("Try again");
    form.reset();
    expect(form.rootError).toBeUndefined();
    form.dispose();
  });

  test("resetOnSuccess goes back to the initial values but keeps the result", async () => {
    const save = Atom.fn((input: { name: string }) =>
      Effect.succeed(input.name)
    );
    const form = Form.instance(Settings, {
      id: "r",
      initialValues: { name: "" },
      resetOnSuccess: true,
      submit: { atom: save },
    });
    form.field("name").value = "New";
    await form.submit();
    expect(form.values.name).toBe("");
    expect(AsyncResult.isSuccess(form.submitResult)).toBe(true);
    expect(form.submitCount).toBe(0);
    form.dispose();
  });

  test("revertToLastSubmit and dirtySinceSubmit follow the last success", async () => {
    const save = Atom.fn((input: { name: string }) =>
      Effect.succeed(input.name)
    );
    const form = Form.instance(Settings, {
      id: "l",
      initialValues: { name: "Ada" },
      submit: { atom: save },
    });
    form.field("name").value = "Bo";
    await form.submit();
    form.field("name").value = "Cy";
    expect(form.dirtySinceSubmit).toBe(true);
    form.revertToLastSubmit();
    expect(form.values.name).toBe("Bo");
    expect(form.dirtySinceSubmit).toBe(false);
    form.dispose();
  });

  test("a group addresses the fields under a path", () => {
    const Address = Schema.Struct({
      city: Schema.String,
      street: Schema.String,
    });
    const Person = Form.make(
      Schema.Struct({ address: Address, name: Schema.String })
    );
    const form = Form.instance(Person, {
      id: "g",
      initialValues: { address: { city: "Paris", street: "" }, name: "" },
    });
    const address: Form.Group<{
      readonly street: string;
      readonly city: string;
    }> = form.at("address");
    expect(address.field("city").value).toBe("Paris");
    expect(address.field("city").id).toBe("g-address-city");
    form.dispose();
  });
});

describe("types", () => {
  test("paths are checked against the Schema, and autoSubmit needs a submit without args", () => {
    const form = signIn();
    // @ts-expect-error: no such field
    expect(() => form.field("emial")).not.toThrow();
    // @ts-expect-error: password is a string, not an object
    expect(() => form.field(["password", "length"])).not.toThrow();
    const save = Atom.fn((input: { id: number; email: string }) =>
      Effect.succeed(input.id)
    );
    // @ts-expect-error: autoSubmit can't supply submit's args
    const withArgs = Form.instance(SignIn, {
      autoSubmit: true,
      id: "t",
      initialValues: { email: "", password: "" },
      submit: {
        atom: save,
        payload: (decoded, id: number) => ({ email: decoded.email, id }),
      },
    });
    withArgs.dispose();
    form.dispose();
  });
});

/** A promise, or "timed out" if it hasn't settled after 200 milliseconds. */
const settled = <A>(promise: Promise<A>) =>
  Promise.race([
    promise,
    (async () => {
      await sleep("200 millis");
      return "timed out" as const;
    })(),
  ]);

describe("found in review", () => {
  const Settings = Form.make(Schema.Struct({ name: Schema.NonEmptyString }));

  test("a submit within the debounce settles", async () => {
    const Debounced = Form.make(
      Schema.Struct({ name: Schema.NonEmptyString }),
      {
        debounce: "50 millis",
      }
    );
    const form = Form.instance(Debounced, {
      id: "a",
      initialValues: { name: "Ada" },
    });
    await sleep("80 millis");
    form.field("name").value = "Bo";
    await expect(settled(form.submit())).resolves.toStrictEqual(
      Exit.succeed({ name: "Bo" })
    );
    form.field("name").value = "Cy";
    await expect(settled(form.validate())).resolves.toBe(true);
    form.dispose();
  });

  test("a validation that can't run ends the submit with its cause", async () => {
    const Throws = Form.make(
      Schema.Struct({
        name: Schema.String.check(
          Schema.makeFilter((name: string) => {
            if (name === "boom") {
              throw new Error("boom");
            }
            return true;
          })
        ),
      })
    );
    const form = Form.instance(Throws, {
      id: "c",
      initialValues: { name: "boom" },
    });
    const errors: unknown[] = [];
    const { error } = console;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      await tick();
      const exit = await settled(form.submit());
      expect(exit !== "timed out" && Exit.isFailure(exit)).toBe(true);
      expect(form.valid).toBe(false);
    } finally {
      console.error = error;
    }
    // The first run, and the run submit tries again.
    expect(errors).toHaveLength(2);
    form.dispose();
  });

  test("a write during a submit isn't recorded as submitted", async () => {
    const sent: string[] = [];
    const save = Atom.fn((input: { name: string }) =>
      Effect.sync(() => sent.push(input.name))
    );
    const form = Form.instance(Settings, {
      id: "b",
      initialValues: { name: "Ada" },
      submit: { atom: save },
    });
    form.field("name").value = "Bo";
    await tick();
    const pending = form.submit();
    form.setValues({ name: "" });
    await pending;
    expect(sent).toStrictEqual(["Bo"]);
    expect(Option.getOrThrow(form.lastSubmitted).encoded.name).toBe("Bo");
    expect(form.dirty).toBe(true);
    form.dispose();
  });

  test("resetOnSuccess goes back to the latest initial values", async () => {
    const save = Atom.fn((input: { name: string }) =>
      Effect.succeed(input.name)
    );
    const form = Form.instance(Settings, {
      id: "d",
      initialValues: { name: "Loading" },
      resetOnSuccess: true,
      submit: { atom: save },
    });
    form.reset({ name: "Loaded" });
    form.field("name").value = "Edited";
    await form.submit();
    expect(form.values.name).toBe("Loaded");
    form.dispose();
  });

  test("autoSubmit with resetOnSuccess doesn't submit the reset values", async () => {
    const sent: string[] = [];
    const save = Atom.fn((input: { name: string }) =>
      Effect.sync(() => sent.push(input.name))
    );
    const form = Form.instance(Settings, {
      autoSubmit: true,
      id: "e",
      initialValues: { name: "Ada" },
      resetOnSuccess: true,
      submit: { atom: save },
    });
    await tick();
    form.field("name").value = "Bo";
    await sleep("30 millis");
    expect(sent).toStrictEqual(["Bo"]);
    form.dispose();
  });

  test("ids differ for keys that look alike", () => {
    const Keys = Form.make(
      Schema.Struct({
        a: Schema.Struct({ b: Schema.String }),
        "a-b": Schema.String,
        "a.b": Schema.String,
        a_b: Schema.String,
      })
    );
    const form = Form.instance(Keys, {
      id: "g",
      initialValues: { a: { b: "" }, "a-b": "", "a.b": "", a_b: "" },
    });
    const ids = [
      form.field(["a", "b"]).id,
      form.field("a-b").id,
      form.field("a.b").id,
      form.field("a_b").id,
    ];
    expect(new Set(ids).size).toBe(4);
    expect(ids[0]).toBe("g-a-b");
    form.dispose();
  });

  test("submit and validate after dispose don't hang", async () => {
    const form = Form.instance(Settings, {
      id: "h",
      initialValues: { name: "" },
    });
    form.dispose();
    await expect(settled(form.validate())).resolves.not.toBe("timed out");
    await expect(settled(form.submit())).resolves.not.toBe("timed out");
  });

  test("a field under an optional parent may be undefined", () => {
    const WithOptional = Form.make(
      Schema.Struct({
        address: Schema.optional(Schema.Struct({ city: Schema.String })),
      })
    );
    const form = Form.instance(WithOptional, { id: "o", initialValues: {} });
    const city: string | undefined = form.field(["address", "city"]).value;
    // @ts-expect-error: undefined while there is no address
    const notString: string = form.field(["address", "city"]).value;
    expect([city, notString]).toStrictEqual([undefined, undefined]);
    form.dispose();
  });
});

/** A form whose check throws the first time it runs, and counts its runs. */
const throwsOnce = () => {
  let calls = 0;
  const form = Form.make(
    Schema.Struct({
      name: Schema.String.check(
        Schema.makeFilter(() => {
          calls += 1;
          if (calls === 1) {
            throw new Error("blip");
          }
          return true;
        })
      ),
    })
  );
  return { calls: () => calls, form };
};
const quiet = async <A>(f: () => Promise<A>): Promise<A> => {
  const { error } = console;
  console.error = () => {
    // Silenced while `f` runs.
  };
  try {
    return await f();
  } finally {
    console.error = error;
  }
};

describe("found in review, round 1", () => {
  test("a validation that couldn't run is run again by submit, and its cause is in submitResult", async () => {
    const blip = throwsOnce();
    const save = Atom.fn((input: { name: string }) =>
      Effect.succeed(input.name)
    );
    const form = Form.instance(blip.form, {
      id: "r1",
      initialValues: { name: "Ada" },
      submit: { atom: save },
    });
    await quiet(tick);
    expect(form.valid).toBe(false);
    const exit = await settled(form.submit());
    expect(exit).toStrictEqual(Exit.succeed("Ada"));
    expect(blip.calls()).toBe(2);
    form.dispose();
  });

  test("a submit whose validation fails again reports the cause in submitResult", async () => {
    const Always = Form.make(
      Schema.Struct({
        name: Schema.String.check(
          Schema.makeFilter(() => {
            throw new Error("down");
          })
        ),
      })
    );
    const form = Form.instance(Always, {
      id: "r2",
      initialValues: { name: "Ada" },
    });
    const exit = await quiet(() => settled(form.submit()));
    expect(exit !== "timed out" && Exit.isFailure(exit)).toBe(true);
    expect(AsyncResult.isFailure(form.submitResult)).toBe(true);
    // A defect: the runtime's error isn't in the submit's error type.
    expect(
      AsyncResult.isFailure(form.submitResult) &&
        Cause.hasDies(form.submitResult.cause)
    ).toBe(true);
    form.dispose();
  });

  test("a runtime that fails with a typed error ends the submit as a defect, outside the submit's error type", async () => {
    // The layer fails with Down, an error the form's types know nothing about.
    const broken = Atom.runtime(
      new Down({ reason: "no database" }).pipe(Effect.fail, Layer.effectDiscard)
    );
    const WithRuntime = Form.make(Schema.Struct({ name: Schema.String }), {
      runtime: broken,
    });
    const form = Form.instance(WithRuntime, {
      id: "r6",
      initialValues: { name: "Ada" },
    });
    const exit = await quiet(() => settled(form.submit()));
    expect(exit !== "timed out" && Exit.isFailure(exit)).toBe(true);
    const result = form.submitResult;
    assert(AsyncResult.isFailure(result));
    expect(Cause.hasDies(result.cause)).toBe(true);
    expect(Cause.hasFails(result.cause)).toBe(false);
    expect(Cause.squash(result.cause)).toBeInstanceOf(Down);
    form.dispose();
  });

  test("validate is false while the decode can't run", async () => {
    const Always = Form.make(
      Schema.Struct({
        name: Schema.String.check(
          Schema.makeFilter(() => {
            throw new Error("down");
          })
        ),
      })
    );
    const form = Form.instance(Always, {
      id: "r3",
      initialValues: { name: "Ada" },
    });
    await expect(quiet(() => form.validate())).resolves.toBe(false);
    await expect(quiet(() => form.validate(["name"]))).resolves.toBe(false);
    form.dispose();
  });

  test("a form error from setErrors clears at the next submit", async () => {
    const form = Form.instance(
      Form.make(Schema.Struct({ name: Schema.String })),
      {
        id: "r4",
        initialValues: { name: "Ada" },
      }
    );
    form.setErrors({ form: "Server is down" });
    expect(form.rootError).toBe("Server is down");
    await form.submit();
    expect(form.rootError).toBeUndefined();
    expect(form.valid).toBe(true);
    form.dispose();
  });

  test("only an anchored pattern becomes an HTML pattern, and isBetweenLength sets both lengths", () => {
    const Codes = Form.make(
      Schema.Struct({
        anchored: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
        anywhere: Schema.String.check(Schema.isPattern(/\d/u)),
        either: Schema.String.check(Schema.isPattern(/^a|b$/u)),
        title: Schema.String.check(Schema.isBetweenLength(1, 80)),
      })
    );
    const form = Form.instance(Codes, {
      id: "r5",
      initialValues: { anchored: "", anywhere: "", either: "", title: "" },
    });
    expect(form.field("anchored").constraints).toStrictEqual({
      pattern: "^[A-Z]{3}$",
    });
    expect(form.field("anywhere").constraints).toStrictEqual({});
    expect(form.field("either").constraints).toStrictEqual({});
    expect(form.field("title").constraints).toStrictEqual({
      maxlength: 80,
      minlength: 1,
      required: true,
    });
    form.dispose();
  });
});

describe("names and issues", () => {
  test("an instance's atoms are labelled with the form's name", async () => {
    const Named = Form.make(Schema.Struct({ email: Schema.String }), {
      name: "SignUp",
    });
    const registry = AtomRegistry.make();
    const form = Form.instance(Named, {
      id: "n",
      initialValues: { email: "" },
      registry,
    });
    await tick();
    const labels = [...registry.getNodes().keys()].flatMap((atom) =>
      typeof atom === "string" || atom.label === undefined
        ? []
        : [atom.label[0]]
    );
    expect(new Set(labels)).toStrictEqual(
      new Set(["SignUp.check", "SignUp.state", "SignUp.values"])
    );
    form.dispose();
  });

  test("field.issue is the latest check's message, before the timing shows it", async () => {
    const form = signIn();
    const email = form.field("email");
    email.value = "ada";
    await tick();
    expect(email.issue).toBe("Enter a valid email");
    expect(email.error).toBeUndefined();
    email.value = "ada@example.com";
    await tick();
    expect(email.issue).toBeUndefined();
    form.dispose();
  });
});

describe("errors brought on by another field", () => {
  const SignUpLike = Form.make(
    Schema.Struct({
      confirmPassword: Schema.String,
      password: Schema.String.check(
        Schema.isMinLength(8, { message: "At least 8 characters" })
      ),
    }).check(
      Schema.makeFilter(
        ({ confirmPassword, password }) =>
          confirmPassword === password || {
            issue: "Passwords do not match",
            path: ["confirmPassword"],
          }
      )
    )
  );

  test("a touched field shows an error a change to another field brought on", async () => {
    const form = Form.instance(SignUpLike, {
      id: "x",
      initialValues: { confirmPassword: "", password: "" },
    });
    const password = form.field("password");
    const confirm = form.field("confirmPassword");
    password.value = "short";
    await tick();
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    password.blur();
    confirm.value = "different";
    await tick();
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    confirm.blur();
    // The password fails its own check, so Effect skips the struct's check.
    expect(confirm.issue).toBeUndefined();
    password.value = "longpassword";
    await tick();
    // The mismatch appears now, on confirm, which the user has left: it shows.
    expect(confirm.issue).toBe("Passwords do not match");
    expect(confirm.error).toBe("Passwords do not match");
    form.dispose();
  });

  test("the field being typed into still waits for its own timing", async () => {
    const form = Form.instance(SignUpLike, {
      id: "y",
      initialValues: { confirmPassword: "", password: "" },
    });
    const password = form.field("password");
    password.value = "longpassword";
    await tick();
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    password.blur();
    password.value = "short";
    await tick();
    // Touched, but its own edit: validateOn "blur" holds the error until it's left.
    expect(password.issue).toBe("At least 8 characters");
    expect(password.error).toBeUndefined();
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    password.blur();
    expect(password.error).toBe("At least 8 characters");
    form.dispose();
  });
});

describe("form-level errors", () => {
  const Profile = Form.make(
    Schema.Struct({
      name: Schema.NonEmptyString,
      tags: Schema.Array(Schema.String),
    })
  );
  const profile = () =>
    Form.instance(Profile, {
      id: "p",
      initialValues: { name: "Ada", tags: [] },
    });

  test("a change to any value clears a form error from setErrors, and the form is valid again", async () => {
    const form = profile();
    await tick();
    form.setErrors({ form: "Server is down" });
    expect(form.valid).toBe(false);
    form.field("name").value = "Ada L";
    await tick();
    expect(form.rootError).toBeUndefined();
    expect(form.valid).toBe(true);
    form.setErrors({ form: "Server is down" });
    form.setValues((previous) => ({ ...previous, name: "Ada" }));
    expect(form.rootError).toBeUndefined();
    form.setErrors({ form: "Server is down" });
    form.array("tags").append("math");
    expect(form.rootError).toBeUndefined();
    form.dispose();
  });

  test("blur, validate and writing the same values keep a form error", async () => {
    const form = profile();
    form.setErrors({ form: "Server is down" });
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    form.field("name").blur();
    await form.validate();
    form.setValues({ name: "Ada", tags: [] });
    form.field("name").value = "Ada";
    await tick();
    expect(form.rootError).toBe("Server is down");
    expect(form.valid).toBe(false);
    form.dispose();
  });

  test("a form error from mapError clears on an edit, so a submit button gated on valid works again", async () => {
    const save = Atom.fn((_input: { name: string }) =>
      Effect.fail(new Boom({ reason: "down" }))
    );
    const form = Form.instance(Profile, {
      id: "p",
      initialValues: { name: "Ada", tags: [] },
      mapError: () => ({ form: "Try again later" }),
      submit: { atom: save },
    });
    await form.submit();
    expect(form.rootError).toBe("Try again later");
    expect(form.valid).toBe(false);
    form.field("name").value = "Ada L";
    await tick();
    expect(form.rootError).toBeUndefined();
    expect(form.valid).toBe(true);
    form.dispose();
  });

  test("a field's error from setErrors stays when another field changes", () => {
    const form = profile();
    form.setErrors({ fields: { name: "Taken" } });
    form.array("tags").append("math");
    expect(form.field("name").error).toBe("Taken");
    form.dispose();
  });
});

describe("validate and errors from outside the Schema", () => {
  const Profile = Form.make(
    Schema.Struct({ email: Schema.String, name: Schema.String })
  );

  test("validate(paths) fails where a setErrors or server error is set", async () => {
    const form = Form.instance(Profile, {
      id: "v",
      initialValues: { email: "", name: "Ada" },
    });
    form.setErrors({ fields: { name: "Taken" } });
    await expect(form.validate(["name"])).resolves.toBe(false);
    await expect(form.validate(["email"])).resolves.toBe(true);
    await expect(form.validate()).resolves.toBe(false);
    expect(form.field("name").error).toBe("Taken");
    form.dispose();
  });

  test("validate() fails while a form error is set, and validate(paths) doesn't count it", async () => {
    const form = Form.instance(Profile, {
      id: "v",
      initialValues: { email: "", name: "Ada" },
    });
    form.setErrors({ form: "Server is down" });
    await expect(form.validate()).resolves.toBe(false);
    await expect(form.validate(["name"])).resolves.toBe(true);
    form.dispose();
  });

  test("an error on a nested path fails validate of its parent", async () => {
    const Address = Form.make(
      Schema.Struct({
        address: Schema.Struct({ city: Schema.String, street: Schema.String }),
      })
    );
    const form = Form.instance(Address, {
      id: "n",
      initialValues: { address: { city: "", street: "" } },
    });
    form.setErrors({ paths: [[["address", "city"], "Not delivered there"]] });
    await expect(form.validate(["address"])).resolves.toBe(false);
    await expect(form.validate([["address", "street"]])).resolves.toBe(true);
    form.dispose();
  });
});

describe("validateOn submit", () => {
  const Passwords = Form.make(
    Schema.Struct({
      confirmPassword: Schema.String,
      password: Schema.String,
    }).check(
      Schema.makeFilter(
        ({ confirmPassword, password }) =>
          confirmPassword === password || {
            issue: "Passwords do not match",
            path: ["confirmPassword"],
          }
      )
    ),
    { validateOn: "submit" }
  );

  test("an error another field brings on waits for the first submit, then follows input", async () => {
    const form = Form.instance(Passwords, {
      id: "q",
      initialValues: { confirmPassword: "", password: "" },
    });
    const password = form.field("password");
    const confirm = form.field("confirmPassword");
    confirm.value = "secret";
    // oxlint-disable-next-line github/no-blur -- a form field's blur, which marks it touched, not HTMLElement.blur
    confirm.blur();
    password.value = "other";
    await tick();
    expect(confirm.issue).toBe("Passwords do not match");
    expect(confirm.error).toBeUndefined();
    await form.submit();
    expect(confirm.error).toBe("Passwords do not match");
    password.value = "secret";
    await tick();
    expect(confirm.error).toBeUndefined();
    password.value = "secret2";
    await tick();
    expect(confirm.error).toBe("Passwords do not match");
    form.dispose();
  });
});
