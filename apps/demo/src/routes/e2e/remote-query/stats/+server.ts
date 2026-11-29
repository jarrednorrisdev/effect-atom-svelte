import { fixturesOnly } from "../guard.server.ts";
import { resetState, state } from "../state.server.ts";

export const GET = () => {
  fixturesOnly();
  const { liveStreams, ...rest } = state;
  return Response.json({ ...rest, liveOpen: liveStreams.size });
};

export const DELETE = () => {
  fixturesOnly();
  resetState();
  return new Response(null, { status: 204 });
};
