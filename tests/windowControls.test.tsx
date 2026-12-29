import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { WindowControls } from "../src/components/Layout/WindowControls";

test("macOS window controls render on the left in close, minimize, maximize order", () => {
  const html = renderToStaticMarkup(<WindowControls side="left" />);
  expect(html).toContain('data-side="left"');
  expect(html).toContain("win-btn-mac-close");
  expect(html).toContain("win-btn-mac-min");
  expect(html).toContain("win-btn-mac-max");

  const closeIdx = html.indexOf('aria-label="Close window"');
  const minIdx = html.indexOf('aria-label="Minimize window"');
  const maxIdx = html.indexOf('aria-label="Maximize window"');
  expect(closeIdx).toBeGreaterThan(-1);
  expect(closeIdx).toBeLessThan(minIdx);
  expect(minIdx).toBeLessThan(maxIdx);
});

test("Windows window controls render on the right in minimize, maximize, close order", () => {
  const html = renderToStaticMarkup(<WindowControls side="right" />);
  expect(html).toContain('data-side="right"');
  expect(html).toContain("win-btn-close");
  expect(html).not.toContain("win-btn-mac");

  const minIdx = html.indexOf('aria-label="Minimize window"');
  const maxIdx = html.indexOf('aria-label="Maximize window"');
  const closeIdx = html.indexOf('aria-label="Close window"');
  expect(minIdx).toBeGreaterThan(-1);
  expect(minIdx).toBeLessThan(maxIdx);
  expect(maxIdx).toBeLessThan(closeIdx);
});

test("close-only mode omits minimize and maximize buttons and supports custom labels", () => {
  const html = renderToStaticMarkup(
    <WindowControls
      side="left"
      showMinimize={false}
      showMaximize={false}
      closeLabel="Hide scratchpad"
      closeTitle="Hide (Esc)"
    />,
  );
  expect(html).toContain('aria-label="Hide scratchpad"');
  expect(html).toContain('title="Hide (Esc)"');
  expect(html).not.toContain("Minimize window");
  expect(html).not.toContain("Maximize window");
});
