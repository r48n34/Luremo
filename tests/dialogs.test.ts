import { expect, test } from "bun:test";
import {
  confirmDialog,
  getActiveDialog,
  promptDialog,
  resolveActiveDialog,
  subscribeDialogs,
} from "../src/lib/dialogs";

test("confirmDialog and promptDialog fail closed when no DialogHost is mounted", async () => {
  expect(await confirmDialog({ title: "Delete?", message: "Sure?" })).toBe(false);
  expect(await promptDialog({ title: "Rename", defaultValue: "Old" })).toBeNull();
});

test("dialog queue resolves confirm and prompt requests in FIFO order", async () => {
  let notifications = 0;
  const unsubscribe = subscribeDialogs(() => {
    notifications += 1;
  });
  try {
    const first = confirmDialog({ title: "Delete profile?", message: "Target", tone: "danger" });
    const second = confirmDialog({ title: "Delete job?", message: "Target 2", tone: "danger" });
    const third = promptDialog({ title: "Rename", defaultValue: "Alpha" });

    expect(getActiveDialog()?.kind).toBe("confirm");
    expect(getActiveDialog()?.options.title).toBe("Delete profile?");

    resolveActiveDialog(false);
    expect(await first).toBe(false);

    expect(getActiveDialog()?.options.title).toBe("Delete job?");
    resolveActiveDialog(true);
    expect(await second).toBe(true);

    expect(getActiveDialog()?.kind).toBe("prompt");
    resolveActiveDialog("Beta");
    expect(await third).toBe("Beta");

    expect(getActiveDialog()).toBeNull();
    expect(notifications).toBe(6);
  } finally {
    unsubscribe();
  }
});
