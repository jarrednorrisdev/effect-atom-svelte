import { Context, Effect, Layer } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";

export interface Toast {
  readonly id: number;
  readonly text: string;
}

export const toastsAtom = Atom.make<readonly Toast[]>([]);

export class Toasts extends Context.Service<
  Toasts,
  {
    readonly show: (text: string) => Effect.Effect<void>;
  }
>()("app/Toasts") {}

let lastId = 0;

export const ToastsLayer = Layer.effect(
  Toasts,
  Effect.gen(function* make() {
    // The registry the runtime runs in: the page's, or the request's on the server.
    const registry = yield* AtomRegistry.AtomRegistry;
    // The layer's scope. A dismissal forked into it outlives the mutation that showed the toast.
    const scope = yield* Effect.scope;

    const dismiss = (id: number) =>
      Atom.update(toastsAtom, (toasts) =>
        toasts.filter((toast) => toast.id !== id)
      );

    return Toasts.of({
      show: Effect.fn("Toasts.show")(
        function* show(text) {
          lastId += 1;
          const id = lastId;
          yield* Atom.update(toastsAtom, (toasts) => [...toasts, { id, text }]);
          yield* Effect.sleep("3 seconds").pipe(
            Effect.andThen(dismiss(id)),
            Effect.forkIn(scope)
          );
        },
        // So show's type is Effect<void>: callers don't need the registry.
        Effect.provideService(AtomRegistry.AtomRegistry, registry)
      ),
    });
  })
);
