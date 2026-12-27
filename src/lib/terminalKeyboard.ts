import type { Terminal } from "@xterm/xterm";
import {
  isTerminalCopyShortcut,
  isTerminalInterruptShortcut,
  isTerminalPasteShortcut,
} from "./workbench";

function copyTextFallback(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    return document.execCommand("copy");
  } finally {
    ta.remove();
  }
}

export function attachTerminalKeyboard(
  term: Terminal,
  sendInput: (data: string) => void,
  onFind?: () => void,
) {
  // A clipboard request can finish after the user switches panes or closes one.
  const focused = () => term.textarea != null && term.textarea === document.activeElement;
  const copySelection = () => {
    const text = term.getSelection();
    if (!text) return;
    const fallback = () => {
      if (!focused()) return;
      copyTextFallback(text);
      term.focus();
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(fallback);
    } else {
      fallback();
    }
  };
  term.attachCustomKeyEventHandler((e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === "`") return false;
    if (isTerminalInterruptShortcut(e)) {
      if (e.type === "keydown") {
        e.preventDefault();
        sendInput("\x03");
      }
      return false;
    }
    if (isTerminalPasteShortcut(e)) {
      // Plain Ctrl+V / Cmd+V uses xterm's native paste event.
      if (e.shiftKey && e.type === "keydown") {
        e.preventDefault();
        if (!e.repeat) {
          void navigator.clipboard
            ?.readText()
            .then((text) => {
              if (text && focused()) term.paste(text);
            })
            .catch(() => undefined);
        }
      }
      return false;
    }
    if (isTerminalCopyShortcut(e)) {
      if (e.type === "keydown") {
        e.preventDefault();
        if (!e.repeat) copySelection();
      }
      return false;
    }
    if (onFind && mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
      if (e.type === "keydown") {
        e.preventDefault();
        onFind();
      }
      return false;
    }
    return true;
  });
}
