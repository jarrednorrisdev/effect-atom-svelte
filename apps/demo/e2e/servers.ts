import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { test as base } from "@playwright/test";

import { watchNetwork } from "./ready.ts";

export const demoDir = fileURLToPath(new URL("..", import.meta.url));
const apiDir = fileURLToPath(new URL("../../demo-api", import.meta.url));
export const viteBin = fileURLToPath(
  new URL("../node_modules/vite/bin/vite.js", import.meta.url)
);

/** One worker's demo API and preview server. */
/** Added to every e2e port, for running the suite in two worktrees at once (`E2E_PORT_OFFSET=50`). */
export const portOffset = Number(process.env.E2E_PORT_OFFSET ?? 0);

/**
 * The address every e2e server listens on and is reached at. Not `localhost`: where it resolves to
 * ::1 first, as in Playwright's Docker image, Vite listens on IPv6 alone while Playwright's worker
 * connects over IPv4.
 */
export const host = "127.0.0.1";

export interface Servers {
  /** Origin of the demo API, e.g. `http://127.0.0.1:3100`. */
  readonly api: string;
  /** Origin of the production build's preview server, e.g. `http://127.0.0.1:5200`. */
  readonly web: string;
}

/** Starts a server process and resolves once `url` answers, or rejects with its output if it exits. */
export const start = async (
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv },
  url: string
): Promise<ChildProcess> => {
  // Spawned directly, not through a shell or package script, so kill() stops the server itself.
  // On Windows a wrapper's child outlives it and holds the port.
  const child = spawn(command, args, { ...options, stdio: "pipe" });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`${command} ${args.join(" ")} exited:\n${output}`);
    }
    try {
      await fetch(url);
      return child;
    } catch {
      await delay(50);
    }
  }
  child.kill();
  throw new Error(`${url} did not answer within 30 s:\n${output}`);
};

/**
 * Each worker runs its own demo API and preview server, so parallel tests never share the API's
 * in-memory store, and the store is reset before every test, so no test depends on another.
 */
export const test = base.extend<
  { resetStore: undefined },
  { servers: Servers }
>({
  baseURL: async ({ servers }, use) => {
    await use(servers.web);
  },
  // Counts the page's requests from the start, for ready().
  page: async ({ page }, use) => {
    watchNetwork(page);
    await use(page);
  },
  resetStore: [
    async ({ servers }, use) => {
      const response = await fetch(`${servers.api}/__reset`, {
        method: "POST",
      });
      if (!response.ok) {
        throw new Error(`resetting the demo store failed: ${response.status}`);
      }
      await use(undefined);
    },
    { auto: true },
  ],
  servers: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright requires a destructuring pattern here.
    async ({}, use, workerInfo) => {
      // Away from the dev servers (3010, 5180) and the default preview port (5181).
      // E2E_PORT_OFFSET moves them, so runs in two worktrees don't share servers.
      const port = portOffset + workerInfo.parallelIndex;
      const api = `http://${host}:${3100 + port}`;
      const web = `http://${host}:${5200 + port}`;
      const apiProcess = await start(
        "bun",
        ["src/main.ts"],
        {
          cwd: apiDir,
          env: {
            ...process.env,
            DEMO_LATENCY_MS: "0",
            PORT: new URL(api).port,
          },
        },
        `${api}/api/todos`
      );
      let webProcess: ChildProcess;
      try {
        webProcess = await start(
          process.execPath,
          [
            viteBin,
            "preview",
            "--host",
            host,
            "--port",
            new URL(web).port,
            "--strictPort",
            // Vite otherwise refuses a second preview of the site, and each worker runs its own.
            "--bypass-lock",
          ],
          {
            cwd: demoDir,
            // E2E_FIXTURES turns on the fixture routes under /e2e (remote-query.test.ts).
            env: { ...process.env, DEMO_API_ORIGIN: api, E2E_FIXTURES: "1" },
          },
          web
        );
      } catch (error) {
        apiProcess.kill();
        throw error;
      }
      await use({ api, web });
      webProcess.kill();
      apiProcess.kill();
    },
    { scope: "worker" },
  ],
});

export { expect } from "@playwright/test";
