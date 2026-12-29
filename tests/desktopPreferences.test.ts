import { expect, test } from "bun:test";
import {
  desktopPreferencesRepoPath,
  detectClientOsKind,
  isDesktopPreferencesRepoPath,
  osKindLabel,
  summarizeDesktopPreferences,
} from "../src/lib/settingsSync";
import { defaultPillConfig } from "../src/lib/pill";

test("desktop preference repo paths are separated for Windows, macOS, and Linux", () => {
  expect(desktopPreferencesRepoPath("windows")).toBe("settings/desktop-preferences.windows.json");
  expect(desktopPreferencesRepoPath("macos")).toBe("settings/desktop-preferences.macos.json");
  expect(desktopPreferencesRepoPath("linux")).toBe("settings/desktop-preferences.linux.json");

  expect(isDesktopPreferencesRepoPath("settings/desktop-preferences.windows.json")).toBe(true);
  expect(isDesktopPreferencesRepoPath("settings/desktop-preferences.macos.json")).toBe(true);
  expect(isDesktopPreferencesRepoPath("settings/desktop-preferences.linux.json")).toBe(true);
  expect(isDesktopPreferencesRepoPath("settings/desktop-preferences.json")).toBe(false);
  expect(isDesktopPreferencesRepoPath("settings/app-settings.json")).toBe(false);

  expect(osKindLabel("windows")).toBe("Windows");
  expect(osKindLabel("macos")).toBe("macOS");
  expect(osKindLabel("linux")).toBe("Linux");

  expect(detectClientOsKind("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
  expect(detectClientOsKind("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe("macos");
  expect(detectClientOsKind("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
});

test("summarizeDesktopPreferences formats concise preview badges", () => {
  expect(summarizeDesktopPreferences(null)).toEqual([]);
  const tags = summarizeDesktopPreferences({
    pill: { ...defaultPillConfig(), enabled: true, style: "aurora" },
    opacity: 0.85,
    backdrop: {
      imageEnabled: true,
      imageFit: "cover",
      imageOpacity: 0.45,
      imageBlur: 0,
      animation: "starlight",
      animationSpeed: "normal",
      animationIntensity: 0.65,
    },
    look: {
      font: "Default",
      leading: 1.72,
      width: 74,
      density: "normal",
      radius: "rounded",
    },
    zoom: 1.1,
  });
  expect(tags).toEqual([
    "Pill: aurora",
    "Opacity: 85%",
    "Backdrop: starlight",
    "Radius: rounded",
    "Zoom: 110%",
  ]);
});
