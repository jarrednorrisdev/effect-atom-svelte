import { DemoApi, Todo } from "@demo/domain";
import { Effect, Layer } from "effect";
import type { Schema } from "effect";
import { HttpApiClient } from "effect/http-api";
import { AtomRegistry } from "effect/reactivity";
import { describe, expect, test } from "vitest";

import { TodosHttp } from "#lib/clients.ts";

import { respondWith } from "./http-fake.ts";

// The real client class, built from DemoApi over the fake HttpClient.
const TodosHttpTest = (body: Schema.Json, status?: number) =>
  Layer.effect(TodosHttp)(
    HttpApiClient.make(DemoApi, { baseUrl: "https://test.invalid" })
  ).pipe(Layer.provide(respondWith(body, status)));

describe(TodosHttp, () => {
  test("a query decodes the response", async () => {
    const registry = AtomRegistry.make({
      initialValues: [
        [
          TodosHttp.runtime.layer,
          TodosHttpTest([{ done: true, id: 1, title: "Write tests" }]),
        ],
      ],
    });

    const todos = await Effect.runPromise(
      AtomRegistry.getResult(
        registry,
        TodosHttp.query("todos", "list", { query: {} })
      )
    );
    expect(todos).toStrictEqual([
      new Todo({ done: true, id: 1, title: "Write tests" }),
    ]);
  });

  test("an error response fails with the endpoint's typed error", async () => {
    const registry = AtomRegistry.make({
      initialValues: [
        [
          TodosHttp.runtime.layer,
          TodosHttpTest({ _tag: "TodoNotFound", id: 99 }, 404),
        ],
      ],
    });

    const error = await Effect.runPromise(
      AtomRegistry.getResult(
        registry,
        TodosHttp.query("todos", "get", { params: { id: 99 } })
      ).pipe(Effect.flip)
    );
    expect(error._tag).toBe("TodoNotFound");
  });
});
