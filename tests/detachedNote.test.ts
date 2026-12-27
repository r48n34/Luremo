import { expect, test } from "bun:test";
import { createNoteCloseHandler } from "../src/lib/noteSaves";
import capability from "../src-tauri/capabilities/note-window.json";

test("detached notes can finish closing after intercepting a close request", () => {
  expect(capability.windows).toEqual(["note-*"]);
  for (const action of ["close", "destroy", "minimize", "toggle-maximize"]) {
    expect(capability.permissions).toContain(`core:window:allow-${action}`);
  }
});

test("repeated close requests wait for the pending save and destroy once", async () => {
  const save = Promise.withResolvers<boolean>();
  let closed = 0;
  const close = createNoteCloseHandler(
    () => save.promise,
    async () => {
      closed++;
    },
    (message) => {
      throw new Error(message);
    },
  );
  const first = close();
  await close();
  expect(closed).toBe(0);
  save.resolve(true);
  await first;
  expect(closed).toBe(1);
});

test("save and native close failures allow a safe retry", async () => {
  let saves = 0;
  let attempts = 0;
  const errors: string[] = [];
  const close = createNoteCloseHandler(
    async () => ++saves > 1,
    async () => {
      if (++attempts === 1) throw new Error("window busy");
    },
    (message) => errors.push(message),
  );
  await close();
  expect(attempts).toBe(0);
  await close();
  await close();
  expect(saves).toBe(3);
  expect(attempts).toBe(2);
  expect(errors).toHaveLength(2);
});
