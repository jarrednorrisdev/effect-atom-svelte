import { fixturesOnly } from "../guard.server.ts";
import { resetState, state } from "../state.server.ts";

export const GET = () => {
  fixturesOnly();
  return Response.json(state);
};

export const DELETE = () => {
  fixturesOnly();
  resetState();
  return new Response(null, { status: 204 });
};
