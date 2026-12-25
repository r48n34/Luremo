import { afterEach, beforeEach, expect, test } from "bun:test";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { Channel } from "@tauri-apps/api/core";
import type { Terminal } from "@xterm/xterm";
import { connectTerminal } from "../src/lib/terminalSession";
import { normalizeSnippets, snippetInput, snippetsForRoot } from "../src/lib/terminalSnippets";
import { blankPane } from "../src/lib/workbench";

const originalWindow = globalThis.window;
const originalObserver = globalThis.ResizeObserver;

beforeEach(() => {
  Object.assign(globalThis, {
    window: { setTimeout, clearTimeout, crypto },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  });
});

afterEach(() => {
  if (originalWindow) globalThis.window = originalWindow;
  else Reflect.deleteProperty(globalThis, "window");
  if (originalObserver) globalThis.ResizeObserver = originalObserver;
  else Reflect.deleteProperty(globalThis, "ResizeObserver");
});

function mountPane(onResize?: () => Promise<void>) {
  const start = Promise.withResolvers<string>();
  const started = Promise.withResolvers<Channel<number>>();
  const calls: unknown[] = [];
  const exits: number[] = [];
  let send: (data: string) => void;
  let resize: () => void;
  mockIPC((cmd, args) => {
    if (cmd === "start_terminal") {
      started.resolve(args.exit as Channel<number>);
      return start.promise;
    }
    calls.push([cmd, args]);
    if (cmd === "resize_terminal") return onResize?.();
  });
  const term = {
    cols: 80,
    rows: 24,
    options: { disableStdin: false },
    onData(fn: typeof send) {
      send = fn;
    },
    onResize(fn: typeof resize) {
      resize = fn;
    },
    writeln(line: string) {
      calls.push(line);
    },
    open() {},
    loadAddon() {},
    dispose() {},
  };
  const session = connectTerminal(
    term as unknown as Terminal,
    {} as HTMLElement,
    blankPane("/repo"),
    false,
    (code) => exits.push(code),
  );
  return {
    start,
    started: started.promise,
    calls,
    exits,
    term,
    send: send!,
    ...session,
    resize: resize!,
  };
}

test("input and resize during startup reach the right shell in order", async () => {
  const pane = mountPane();
  pane.send("ab");
  await pane.started;
  pane.term.cols = 120;
  pane.resize();
  pane.send("c");
  expect(pane.calls).toEqual([]);
  pane.start.resolve("pty");
  await Bun.sleep(0);
  pane.send("d");
  pane.send("e");
  pane.send("f");
  await Bun.sleep(0);
  pane.dispose();
  expect(pane.calls).toEqual([
    ["resize_terminal", { id: "pty", cols: 120, rows: 24 }],
    ["terminal_input", { id: "pty", data: "abc" }],
    ["terminal_input", { id: "pty", data: "d" }],
    ["terminal_input", { id: "pty", data: "ef" }],
    ["close_terminal", { id: "pty" }],
  ]);
});

test("rapid resizes send the latest size and stop on disposal", async () => {
  const pending = Promise.withResolvers<void>();
  const pane = mountPane(() => pending.promise);
  await pane.started;
  pane.start.resolve("pty");
  await Bun.sleep(0);
  for (const cols of [90, 100, 110]) {
    pane.term.cols = cols;
    pane.resize();
  }
  await Bun.sleep(0);
  expect(pane.calls).toHaveLength(1);
  pending.resolve();
  await Bun.sleep(0);
  expect(pane.calls).toEqual([
    ["resize_terminal", { id: "pty", cols: 90, rows: 24 }],
    ["resize_terminal", { id: "pty", cols: 110, rows: 24 }],
  ]);
  pane.term.cols = 120;
  pane.resize();
  pane.term.cols = 130;
  pane.resize();
  pane.dispose();
  await Bun.sleep(0);
  expect(pane.calls).toHaveLength(4);
  expect(pane.calls.at(-1)).toEqual(["close_terminal", { id: "pty" }]);
});

test("an early exit cannot revive a dead terminal or replay buffered input", async () => {
  const pane = mountPane();
  const exit = await pane.started;
  pane.send("test");
  exit.onmessage(7);
  pane.start.resolve("dead");
  await Bun.sleep(0);
  exit.onmessage(0);
  pane.send("more");
  pane.dispose();
  expect(pane.term.options.disableStdin).toBe(true);
  expect(pane.exits).toEqual([7]);
  expect(pane.calls).toEqual([]);
});

test("closing a starting terminal closes the late process exactly once", async () => {
  const pane = mountPane();
  const exit = await pane.started;
  pane.dispose();
  pane.start.resolve("late");
  await Bun.sleep(0);
  exit.onmessage(1);
  expect(pane.calls).toEqual([["close_terminal", { id: "late" }]]);
  expect(pane.exits).toEqual([]);
});

test("startup failures disable input and finish the pane", async () => {
  const pane = mountPane();
  await pane.started;
  pane.start.reject("shell unavailable");
  await Bun.sleep(0);
  expect(pane.exits).toEqual([1]);
  expect(pane.calls).toEqual(["shell unavailable"]);
  expect(pane.term.options.disableStdin).toBe(true);
  pane.dispose();
});

test("project snippets respect root and paste never submits a multiline command", () => {
  const snippets = normalizeSnippets([
    { id: "1", label: "Check", scopeRootKey: "d:\\repo", command: "echo a\r\necho b" },
    { id: "2", label: "All", command: "git status" },
  ]);
  expect(snippetsForRoot(snippets, "D:/repo")).toHaveLength(2);
  expect(snippetsForRoot(snippets, "D:/other")).toEqual([snippets[1]]);
  expect(snippetInput(snippets[0].command, false)).toBe("echo aecho b");
  expect(snippetInput(snippets[1].command, true)).toBe("git status\r");
});
