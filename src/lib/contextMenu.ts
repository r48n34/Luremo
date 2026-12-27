import type { KeyboardEvent } from "react";
import { ClipboardPaste, Copy, Scissors, SquareDashed, type LucideIcon } from "lucide-react";

export interface MenuAction {
  label: string;
  icon: LucideIcon;
  shortcut?: string;
  run: () => void | Promise<unknown>;
}

async function pasteText(field: HTMLElement) {
  const text = await navigator.clipboard.readText();
  if (!text || document.activeElement !== field) return;

  // These editors handle paste themselves, including terminal bracketed paste.
  if (field.closest(".xterm, .cm-editor")) {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    field.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  } else if (!document.execCommand("insertText", false, text)) {
    throw new Error("Paste failed");
  }
}

export function textMenuActions(target: Element): MenuAction[] {
  const actions: MenuAction[] = [];
  const terminal = target.closest(".xterm");
  const field = terminal?.querySelector("textarea") ?? target;
  const input = field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement;
  const textField =
    input &&
    !field.disabled &&
    (field.selectionStart !== null || field.type === "number" || field.type === "email");
  const password = field instanceof HTMLInputElement && field.type === "password";
  const selected =
    !password &&
    (textField && field.selectionStart !== null
      ? field.selectionStart !== field.selectionEnd
      : (!input || textField) && Boolean(window.getSelection()?.toString()));

  if (selected) {
    if (textField && !field.readOnly && !terminal) {
      actions.push({
        label: "Cut",
        icon: Scissors,
        shortcut: "Ctrl+X",
        run: () => {
          if (!document.execCommand("cut")) throw new Error("Cut failed");
        },
      });
    }
    actions.push({
      label: "Copy",
      icon: Copy,
      shortcut: "Ctrl+C",
      run: () => {
        if (!document.execCommand("copy")) throw new Error("Copy failed");
      },
    });
  }
  const editable =
    textField && !field.readOnly ? field : target.closest<HTMLElement>('[contenteditable="true"]');
  if (editable) {
    actions.push({
      label: "Paste",
      icon: ClipboardPaste,
      shortcut: "Ctrl+V",
      run: () => pasteText(editable),
    });
  }
  if (textField && !terminal && field.value.length) {
    actions.push({
      label: "Select all",
      icon: SquareDashed,
      shortcut: "Ctrl+A",
      run: () => field.select(),
    });
  }
  return actions;
}

export function handleMenuKey(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key === "Tab") {
    event.currentTarget.hidePopover();
    return;
  }
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
  );
  const index = items.findIndex((item) => item === document.activeElement);
  const last = items.length - 1;
  let next: number;
  switch (event.key) {
    case "ArrowDown":
      next = index === last ? 0 : index + 1;
      break;
    case "ArrowUp":
      next = index <= 0 ? last : index - 1;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = last;
      break;
    default:
      return;
  }
  event.preventDefault();
  items[next]?.focus();
}
