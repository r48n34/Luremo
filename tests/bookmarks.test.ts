import { expect, test } from "bun:test";
import {
  DEFAULT_BOOKMARK_GROUP,
  bookmarkKey,
  deriveBookmarkTitle,
  filterBookmarks,
  getBookmarkGroups,
  getBookmarkHost,
  getBookmarkInitials,
  getBookmarkLetters,
  groupBookmarksByFolder,
  normalizeBookmarkUrl,
  normalizeBookmarks,
  removeBookmark,
  sortBookmarksPinnedFirst,
  toggleBookmarkPinned,
  upsertBookmark,
} from "../src/lib/bookmarks";
import { RIBBON_ITEMS, shouldShowSidebar } from "../src/lib/preferences";

test("bookmarks appear in the left ribbon and hide sidebar by default", () => {
  expect(RIBBON_ITEMS.some((item) => item.id === "bookmarks")).toBe(true);
  expect(shouldShowSidebar("bookmarks", true)).toBe(false);
  expect(shouldShowSidebar("bookmarks", false)).toBe(false);
});

test("normalizeBookmarkUrl validates HTTP(S) URLs and rejects unsafe schemes", () => {
  expect(normalizeBookmarkUrl("github.com/openai")).toBe("https://github.com/openai");
  expect(normalizeBookmarkUrl("  http://localhost:3000/docs  ")).toBe("http://localhost:3000/docs");
  expect(normalizeBookmarkUrl("https://example.com")).toBe("https://example.com/");
  expect(normalizeBookmarkUrl("javascript:alert(1)")).toBeNull();
  expect(normalizeBookmarkUrl("data:text/html,hi")).toBeNull();
  expect(normalizeBookmarkUrl("file:///etc/passwd")).toBeNull();
  expect(normalizeBookmarkUrl("not a url")).toBeNull();
  expect(normalizeBookmarkUrl("foo")).toBeNull();
  expect(normalizeBookmarkUrl("")).toBeNull();
});

test("bookmarkKey deduplicates trailing slashes and case in host", () => {
  expect(bookmarkKey("https://GitHub.com/")).toBe(bookmarkKey("https://github.com"));
  expect(bookmarkKey("https://example.com/docs/")).toBe(bookmarkKey("https://example.com/docs"));
  expect(bookmarkKey("https://example.com/docs?a=1")).not.toBe(
    bookmarkKey("https://example.com/docs?a=2"),
  );
});

test("host, title, and initials helpers derive readable labels", () => {
  expect(getBookmarkHost("https://www.github.com/owner/repo")).toBe("github.com");
  expect(deriveBookmarkTitle("https://www.github.com")).toBe("github.com");
  expect(deriveBookmarkTitle("https://github.com/owner/repo")).toBe("github.com / repo");
  expect(getBookmarkInitials("GitHub Docs", "https://docs.github.com")).toBe("GD");
  expect(getBookmarkInitials("Linear", "https://linear.app")).toBe("LI");
});

test("normalizeBookmarks deduplicates, fills defaults, and drops invalid entries", () => {
  const result = normalizeBookmarks([
    { id: "1", url: "https://github.com", title: "GitHub", pinned: true },
    { id: "1", url: "https://other.com" },
    { id: "2", url: "https://github.com/" },
    { id: "3", url: "javascript:alert(1)" },
    { id: "4", url: "docs.rs/tokio", group: "Rust", note: "Async runtime" },
    null,
  ]);
  expect(result).toHaveLength(2);
  expect(result[0]).toEqual({
    id: "1",
    title: "GitHub",
    url: "https://github.com/",
    group: DEFAULT_BOOKMARK_GROUP,
    pinned: true,
    createdAt: 0,
  });
  expect(result[1]).toEqual({
    id: "4",
    title: "docs.rs / tokio",
    url: "https://docs.rs/tokio",
    group: "Rust",
    note: "Async runtime",
    pinned: false,
    createdAt: 0,
  });
});

test("upsertBookmark adds, updates, prevents duplicates, and preserves pin state", () => {
  const added = upsertBookmark(
    [],
    { url: "linear.app", title: "Linear", group: "Work", pinned: true },
    () => "b1",
    1000,
  );
  expect(added.error).toBeNull();
  expect(added.bookmarks).toHaveLength(1);
  expect(added.saved).toEqual({
    id: "b1",
    title: "Linear",
    url: "https://linear.app/",
    group: "Work",
    pinned: true,
    createdAt: 1000,
  });

  const dup = upsertBookmark(added.bookmarks, { url: "https://linear.app/" }, () => "b2", 2000);
  expect(dup.error).toContain("already saved");
  expect(dup.bookmarks).toHaveLength(1);

  const edited = upsertBookmark(
    added.bookmarks,
    { id: "b1", url: "https://linear.app/inbox", title: "Linear Inbox", note: "Daily triage" },
    () => "b3",
    3000,
  );
  expect(edited.error).toBeNull();
  expect(edited.saved?.pinned).toBe(true);
  expect(edited.saved?.createdAt).toBe(1000);
  expect(edited.saved?.note).toBe("Daily triage");
  expect(edited.saved?.url).toBe("https://linear.app/inbox");
});

test("pinning, removing, sorting, grouping, and filtering work immutably", () => {
  const initial = normalizeBookmarks([
    { id: "1", title: "Zed Docs", url: "https://zed.dev/docs", group: "Dev", pinned: false },
    { id: "2", title: "Alpha", url: "https://alpha.test", group: "General", pinned: false },
    { id: "3", title: "GitHub", url: "https://github.com", group: "Dev", pinned: true },
  ]);

  expect(sortBookmarksPinnedFirst(initial).map((b) => b.id)).toEqual(["3", "1", "2"]);

  const toggled = toggleBookmarkPinned(initial, "2");
  expect(toggled.find((b) => b.id === "2")?.pinned).toBe(true);
  expect(initial.find((b) => b.id === "2")?.pinned).toBe(false);

  expect(getBookmarkGroups(initial).map((g) => g.group)).toEqual(["General", "Dev"]);
  expect(getBookmarkLetters(initial)).toEqual(["A", "G", "Z"]);
  expect(groupBookmarksByFolder(initial).map((g) => g.group)).toEqual(["General", "Dev"]);

  expect(filterBookmarks(initial, "github", null, null).map((b) => b.id)).toEqual(["3"]);
  expect(filterBookmarks(initial, "", "Dev", "Z").map((b) => b.id)).toEqual(["1"]);
  expect(removeBookmark(initial, "1").map((b) => b.id)).toEqual(["2", "3"]);
});
