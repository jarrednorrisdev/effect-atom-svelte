import { Effect, Layer } from "effect";
import type { Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

// An HttpClient that answers every request itself, without a network.
export const respondWith = (body: Schema.Json, status = 200) =>
  Layer.succeed(HttpClient.HttpClient)(
    HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(request, Response.json(body, { status }))
      )
    )
  );
