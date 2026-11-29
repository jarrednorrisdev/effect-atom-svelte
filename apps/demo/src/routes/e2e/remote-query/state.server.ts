// The e2e fixtures' server state: module state of one preview server, so each Playwright worker
// has its own. Tests read and reset it through /e2e/remote-query/stats.
interface State {
  failNext: boolean;
  /**
   * The query.live streams the browser has open, by id. A set rather than a count: a stream from
   * before a reset that ends after it removes only its own id.
   */
  liveStreams: Set<number>;
  /** query.live streams the browser opened since the reset. */
  liveOpened: number;
  /** Runs per function and kind, as `name:render` or `name:remote`. */
  runs: Record<string, number>;
  todos: readonly string[];
}

export const state: State = {
  failNext: false,
  liveOpened: 0,
  liveStreams: new Set(),
  runs: {},
  todos: ["first", "second"],
};

let nextStream = 0;

/** Records a stream the browser opened; returns the id to close it with. */
export const openStream = (): number => {
  nextStream += 1;
  state.liveStreams.add(nextStream);
  state.liveOpened += 1;
  return nextStream;
};

export const resetState = (): void => {
  state.failNext = false;
  state.liveOpened = 0;
  state.liveStreams = new Set();
  state.runs = {};
  state.todos = ["first", "second"];
};
