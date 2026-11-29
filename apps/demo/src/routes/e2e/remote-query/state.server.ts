// The e2e fixtures' server state: module state of one preview server, so each Playwright worker
// has its own. Tests read and reset it through /e2e/remote-query/stats.
interface State {
  failNext: boolean;
  /** Open query.live streams. */
  liveOpen: number;
  /** query.live streams opened in all. */
  liveOpened: number;
  /** Runs per function and kind, as `name:render` or `name:remote`. */
  runs: Record<string, number>;
  todos: readonly string[];
}

export const state: State = {
  failNext: false,
  liveOpen: 0,
  liveOpened: 0,
  runs: {},
  todos: ["first", "second"],
};

export const resetState = (): void => {
  state.failNext = false;
  state.liveOpen = 0;
  state.liveOpened = 0;
  state.runs = {};
  state.todos = ["first", "second"];
};
