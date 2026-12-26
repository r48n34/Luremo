import { useEffect, useState, type ComponentType } from "react";

// Resolve views independently so a new tool never hides an already mounted
// terminal or editor behind the workspace's Suspense fallback.
export function onDemand<P extends object>(load: () => Promise<ComponentType<P>>) {
  let loaded: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  function preload() {
    return (pending ??= load().then((view) => (loaded = view)));
  }

  function View(props: P) {
    const [Component, setComponent] = useState(() => loaded);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Component) return;
      let active = true;
      void preload().then(
        (view) => {
          if (active) setComponent(() => view);
        },
        () => {
          if (active) setFailed(true);
        },
      );
      return () => {
        active = false;
      };
    }, [Component]);
    if (failed) return <div role="alert">Could not load this tool. Reload Luremo to retry.</div>;
    return Component ? <Component {...props} /> : null;
  }
  View.preload = preload;
  return View;
}
