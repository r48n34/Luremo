import { afterEach, beforeEach, expect, test } from "bun:test";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { Channel } from "@tauri-apps/api/core";
import type { Terminal } from "@xterm/xterm";
import { attachTerminalKeyboard } from "../src/lib/terminalKeyboard";
import { connectTerminal } from "../src/lib/terminalSession";
import { normalizeSnippets, snippetInput, snippetsForRoot } from "../src/lib/terminalSnippets";
import {
  blankPane,
  isTerminalInterruptShortcut,
  isTerminalPasteShortcut,
} from "../src/lib/workbench";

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

function mountPane(onResize?: () => Promise<void>, onInput?: () => Promise<void> | undefined) {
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
    if (cmd === "terminal_input") return onInput?.();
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

test("interrupt bypasses a stalled write without releasing later input out of order", async () => {
  const stalled = Promise.withResolvers<void>();
  const interrupt = Promise.withResolvers<void>();
  const writes = [stalled.promise, interrupt.promise];
  const pane = mountPane(undefined, () => writes.shift());
  await pane.started;
  pane.start.resolve("pty");
  await Bun.sleep(0);
  pane.send("h");
  pane.sendInput("\x03");
  pane.send("n");
  stalled.resolve();
  await Bun.sleep(0);
  expect(pane.calls).toEqual([
    ["terminal_input", { id: "pty", data: "h" }],
    ["terminal_input", { id: "pty", data: "\x03" }],
  ]);
  pane.send("ext\r");
  interrupt.resolve();
  await Bun.sleep(0);
  expect(pane.calls.at(-1)).toEqual(["terminal_input", { id: "pty", data: "next\r" }]);
  pane.dispose();
});

test("a failed write reports the error and preserves later keystrokes", async () => {
  const write = Promise.withResolvers<void>();
  const writes = [write.promise];
  const pane = mountPane(undefined, () => writes.shift());
  await pane.started;
  pane.start.resolve("pty");
  await Bun.sleep(0);
  pane.send("first");
  pane.send("next");
  write.reject("busy");
  await Bun.sleep(0);
  expect(pane.calls).toEqual([
    ["terminal_input", { id: "pty", data: "first" }],
    "\r\n[Terminal input failed: busy]",
    ["terminal_input", { id: "pty", data: "next" }],
  ]);
  pane.dispose();
});

test("exit or disposal discards queued typing and ignores late interrupts", async () => {
  for (const close of ["exit", "dispose"]) {
    const stalled = Promise.withResolvers<void>();
    const pane = mountPane(undefined, () => stalled.promise);
    const exit = await pane.started;
    pane.start.resolve("pty");
    await Bun.sleep(0);
    pane.send("first");
    pane.send("queued");
    if (close === "exit") exit.onmessage(0);
    else pane.dispose();
    pane.sendInput("\x03");
    stalled.reject("closed");
    await Bun.sleep(0);
    expect(pane.calls).toHaveLength(close === "exit" ? 1 : 2);
    if (close === "exit") pane.dispose();
  }
});

test("both terminal views send one interrupt per key press and pass shell controls to xterm", () => {
  for (const searchEnabled of [false, true]) {
    const actions: string[] = [];
    let handle!: (event: KeyboardEvent) => boolean;
    const term = {
      attachCustomKeyEventHandler(fn: typeof handle) {
        handle = fn;
      },
      getSelection: () => "",
    };
    attachTerminalKeyboard(
      term as unknown as Terminal,
      (data) => actions.push(data),
      searchEnabled ? () => actions.push("find") : undefined,
    );
    const press = (key: string, options: Partial<KeyboardEvent> = {}) =>
      handle({
        key,
        type: "keydown",
        ctrlKey: true,
        preventDefault() {},
        ...options,
      } as KeyboardEvent);
    expect(press("c")).toBe(false);
    expect(press("c", { type: "keyup" })).toBe(false);
    expect(press("C", { shiftKey: true })).toBe(false);
    expect(press("v")).toBe(false);
    expect(press("c", { ctrlKey: false })).toBe(true);
    for (const key of ["b", "p", "d", "z", "ArrowLeft"]) expect(press(key)).toBe(true);
    expect(press("f")).toBe(!searchEnabled);
    expect(actions).toEqual(searchEnabled ? ["\x03", "find"] : ["\x03"]);
  }
});

test("terminal interrupt and paste shortcuts handle IME and modifiers", () => {
  expect(
    isTerminalInterruptShortcut({
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      key: "c",
      code: "KeyC",
    }),
  ).toBe(true);
  // IME active on Windows can emit key === "Process" with code === "KeyC"
  expect(
    isTerminalInterruptShortcut({
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      key: "Process",
      code: "KeyC",
    }),
  ).toBe(true);
  expect(
    isTerminalInterruptShortcut({
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
      altKey: false,
      key: "C",
      code: "KeyC",
    }),
  ).toBe(false);
  expect(
    isTerminalPasteShortcut({
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      key: "v",
      isComposing: false,
    }),
  ).toBe(true);
  expect(
    isTerminalPasteShortcut({
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
      altKey: false,
      key: "V",
      isComposing: false,
    }),
  ).toBe(true);
});
