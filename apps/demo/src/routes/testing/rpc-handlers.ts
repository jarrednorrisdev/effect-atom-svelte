import { TitleTooLong, Todo, TodoNotFound, TodosRpcs } from "@demo/domain";
import { Effect, Stream } from "effect";

// Handlers for every procedure in the group, keeping todos in an array.
export const makeHandlers = (todos: Todo[]) =>
  TodosRpcs.toLayer({
    createTodo: ({ title }) => {
      if (title.length > 20) {
        return Effect.fail(new TitleTooLong({ maxLength: 20 }));
      }
      const todo = new Todo({ done: false, id: todos.length + 1, title });
      todos.push(todo);
      return Effect.succeed(todo);
    },
    getTodo: ({ id }) => Effect.fail(new TodoNotFound({ id })),
    listTodos: () => Effect.sync(() => [...todos]),
    removeTodo: ({ id }) => Effect.fail(new TodoNotFound({ id })),
    renameTodo: ({ id }) => Effect.fail(new TodoNotFound({ id })),
    ticks: () => Stream.empty,
    toggleTodo: ({ id }) => Effect.fail(new TodoNotFound({ id })),
  });
