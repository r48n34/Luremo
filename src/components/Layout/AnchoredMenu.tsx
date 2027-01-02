import { useLayoutEffect, type ComponentPropsWithoutRef, type RefObject } from "react";
import { createPortal } from "react-dom";

type MenuProps = ComponentPropsWithoutRef<"div"> & {
  ref: RefObject<HTMLDivElement | null>;
  anchor: { top: number; left: number };
};

export function AnchoredMenu({ ref, anchor, ...props }: MenuProps) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    function position() {
      if (!el) return;
      const { width, height } = el.getBoundingClientRect();
      el.style.left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)) + "px";
      el.style.top = Math.max(8, Math.min(anchor.top, window.innerHeight - height - 8)) + "px";
    }
    position();
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [anchor, ref]);
  return createPortal(<div role="menu" {...props} ref={ref} />, document.body);
}
