import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PillAppsGrid,
  PillBookmarksGrid,
  PillNotesGrid,
  PillTerminalGrid,
  PillToolsGrid,
} from "../src/components/Pill/PillPinnedGrid";

function renderWithStorage(values: Record<string, string>, element: React.ReactElement) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values[key] ?? null,
    },
  });
  try {
    return renderToStaticMarkup(element);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
}

function renderPins(value: string, isPreview = false, tools = false) {
  return renderWithStorage(
    { [tools ? "rbox.tools.pinned" : "rbox.apps"]: value },
    tools ? (
      <PillToolsGrid isPreview={isPreview} onOpen={() => {}} />
    ) : (
      <PillAppsGrid isPreview={isPreview} />
    ),
  );
}

test("Terminal tiles include pinned profiles and pinned folders only", () => {
  const html = renderWithStorage(
    {
      "rbox.profiles": JSON.stringify([
        { id: "1", name: "Build", pinned: true },
        { id: "2", name: "Unpinned" },
      ]),
      "rbox.terminalRoots": JSON.stringify(["/work/project", "/work/private"]),
      "rbox.terminalPinnedRoots": JSON.stringify(["/work/project"]),
    },
    <PillTerminalGrid isPreview={false} onOpen={() => {}} />,
  );
  expect(html).toContain("Build");
  expect(html).toContain("project");
  expect(html).not.toContain("Unpinned");
  expect(html).not.toContain("private");
});

test("note tiles show the short name and retain the path for duplicate titles", () => {
  const html = renderToStaticMarkup(
    <PillNotesGrid
      paths={["docs/Plan.mdx", "tasks/Plan.md"]}
      isPreview={false}
      onOpen={() => {}}
    />,
  );
  expect(html).toContain('title="docs/Plan.mdx"');
  expect(html).toContain('title="tasks/Plan.md"');
  expect(html.match(/>Plan</g)).toHaveLength(2);
});

test("pill tiles preserve pin order, full names and fallback initials", () => {
  const pins = JSON.stringify([
    { name: "OpenChamber", path: "C:/OpenChamber.exe" },
    { name: "ArtCraft Launcher", path: "C:/ArtCraft.lnk" },
    { name: "Duplicate", path: "C:/ARTCRAFT.lnk" },
  ]);
  const html = renderPins(pins);
  expect(html).toContain('aria-label="Launch OpenChamber"');
  expect(html).toContain('title="ArtCraft Launcher"');
  expect(html.indexOf("OpenChamber")).toBeLessThan(html.indexOf("ArtCraft Launcher"));
  expect(html).toContain(">AL<");
  expect(html).not.toContain("Duplicate");
  expect(html).not.toContain("disabled");
  expect(renderPins(pins, true)).toContain("disabled");
});

test("the pill offers pinning guidance for missing or malformed pins", () => {
  expect(renderPins("[]")).toContain("Pin apps in Applications");
  expect(renderPins("{")).toContain("Pin apps in Applications");
});

test("Tools shows only pinned catalog entries and ignores duplicate or unknown IDs", () => {
  const html = renderPins('["pdf-studio","unknown","pdf-studio"]', false, true);
  expect(html).toContain('aria-label="Open PDF Studio"');
  expect(html.match(/<button/g)).toHaveLength(1);
  expect(renderPins("[]", false, true)).toContain("Pin tools");
});

test("Bookmarks excludes unpinned links and keeps more than five pins", () => {
  const bookmarks = Array.from({ length: 7 }, (_, i) => ({
    id: String(i),
    title: `Site ${i}`,
    host: "example.org",
    url: `https://example.org/${i}`,
    pinned: i > 0,
  }));
  const html = renderToStaticMarkup(<PillBookmarksGrid bookmarks={bookmarks} isPreview={false} />);
  expect(html).not.toContain("Site 0");
  expect(html).toContain("Site 6");
  expect(html.match(/<button/g)).toHaveLength(6);
  expect(
    renderToStaticMarkup(<PillBookmarksGrid bookmarks={bookmarks.slice(0, 1)} isPreview />),
  ).toContain("Pin bookmarks");
});
