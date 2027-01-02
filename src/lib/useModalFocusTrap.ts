import { useLayoutEffect, useRef } from "react";

const stack: HTMLElement[] = [];

export function useModalFocusTrap(open: boolean, onDismiss: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    stack.push(dialog);
    if (!dialog.contains(previous)) dialog.focus();
    const onKey = (event: KeyboardEvent) => {
      if (
        stack.at(-1) !== dialog ||
        event.defaultPrevented ||
        event.isComposing ||
        !dialog.getClientRects().length
      )
        return;
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss.current();
      }
      if (event.key !== "Tab") return;
      const items = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          "button, a[href], input, textarea, select, [tabindex]",
        ),
      ).filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length);
      const first = items[0],
        last = items.at(-1);
      const active = document.activeElement;
      if (
        !first ||
        !dialog.contains(active) ||
        active === dialog ||
        active === (event.shiftKey ? first : last)
      ) {
        event.preventDefault();
        ((event.shiftKey ? last : first) ?? dialog).focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(dialog), 1);
      previous?.focus();
    };
  }, [open]);
  return ref;
}
