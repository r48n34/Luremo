import { expect, test } from "bun:test";
import {
  APP_CATALOG_TTL_MS,
  clearCachedAppCatalog,
  deriveAppName,
  getCachedAppCatalog,
  isAppCatalogStale,
  normalizeAppCatalog,
  normalizeAppPathKey,
  normalizeShortcuts,
  setCachedAppCatalog,
} from "../src/lib/apps";

test("normalizeAppPathKey normalizes slashes, trailing separators, whitespace, and case", () => {
  expect(normalizeAppPathKey("  C:/Program Files/VS Code/Code.EXE\\  ")).toBe(
    "c:\\program files\\vs code\\code.exe",
  );
  expect(normalizeAppPathKey("C:\\")).toBe("c:\\");
  expect(normalizeAppPathKey("\\\\server/share/App.exe")).toBe("\\\\server\\share\\app.exe");
  expect(normalizeAppPathKey("/Applications/Safari.app/")).toBe("/applications/safari.app");
  expect(normalizeAppPathKey("///")).toBe("/");
  expect(normalizeAppPathKey("   ")).toBe("");
});

test("deriveAppName strips extension while preserving dotfiles and handling empty paths", () => {
  expect(deriveAppName("C:\\Program Files\\7-Zip\\7zFM.exe")).toBe("7zFM");
  expect(deriveAppName("/Applications/Visual Studio Code.app/")).toBe("Visual Studio Code");
  expect(deriveAppName("/usr/local/bin/.hidden")).toBe(".hidden");
  expect(deriveAppName("   ")).toBe("Application");
});

test("normalizeShortcuts validates entries, derives missing names, and deduplicates by path key", () => {
  expect(normalizeShortcuts(null)).toEqual([]);
  expect(normalizeShortcuts("bad")).toEqual([]);

  const result = normalizeShortcuts([
    null,
    { id: "x", name: "No Path", path: "   " },
    { id: "1", name: " VS Code ", path: " C:/Apps/Code.exe " },
    { id: "2", name: "Duplicate", path: "c:\\apps\\code.EXE\\" },
    { name: "", path: "D:\\Tools\\Git.lnk" },
  ]);

  expect(result).toHaveLength(2);
  expect(result[0]).toEqual({ id: "1", name: "VS Code", path: "C:/Apps/Code.exe" });
  expect(result[1].name).toBe("Git");
  expect(result[1].path).toBe("D:\\Tools\\Git.lnk");
  expect(result[1].id.length).toBeGreaterThan(0);
});

test("normalizeAppCatalog skips blank entries and deduplicates mixed slash/case paths", () => {
  const catalog = normalizeAppCatalog([
    ["", "C:\\Apps\\EmptyName.exe"],
    ["EmptyPath", "   "],
    ["Code", "C:/Apps/Code.exe"],
    ["Code Dup", "c:\\apps\\code.EXE\\"],
    ["  Alpha  ", "  C:\\Apps\\Alpha.lnk  "],
  ]);

  expect(catalog.map((a) => a.name)).toEqual(["Alpha", "Code"]);
  expect(catalog[0].path).toBe("C:\\Apps\\Alpha.lnk");
});

test("app catalog cache stores, clears, and checks staleness cleanly", () => {
  clearCachedAppCatalog();
  expect(getCachedAppCatalog()).toBeNull();

  const items: [string, string][] = [["Code", "C:\\Apps\\Code.lnk"]];
  setCachedAppCatalog(items, 1000);
  expect(getCachedAppCatalog()).toEqual({ items, updatedAt: 1000 });
  expect(isAppCatalogStale(1000, 1000 + APP_CATALOG_TTL_MS - 1)).toBe(false);
  expect(isAppCatalogStale(1000, 1000 + APP_CATALOG_TTL_MS)).toBe(true);

  clearCachedAppCatalog();
  expect(getCachedAppCatalog()).toBeNull();
});
