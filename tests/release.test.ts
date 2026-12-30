import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

function verify(version: string, tag?: string) {
  const cwd = mkdtempSync(join(tmpdir(), "luremo-version-"));
  const output = join(cwd, "outputs");
  try {
    mkdirSync(join(cwd, "src-tauri"));
    for (const file of ["package.json", "src-tauri/tauri.conf.json"]) {
      writeFileSync(join(cwd, file), JSON.stringify({ version }));
    }
    writeFileSync(join(cwd, "src-tauri/Cargo.toml"), `[package]\nversion = "${version}"\n`);
    writeFileSync(output, "");
    const result = Bun.spawnSync(
      [process.execPath, resolve("scripts/check-version.mjs"), ...(tag ? [tag] : [])],
      { cwd, env: { ...process.env, GITHUB_OUTPUT: output } },
    );
    return { code: result.exitCode, output: readFileSync(output, "utf8") };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test("beta tags and manual beta runs use a numeric MSI version", () => {
  const beta = { code: 0, output: "prerelease=true\nmsi_version=0.2.0\n" };
  expect(verify("0.2.0-beta.1", "v0.2.0-beta.1")).toEqual(beta);
  expect(verify("0.2.0-beta.2")).toEqual(beta);
  expect(verify("0.2.0-rc.1+test-build")).toEqual(beta);
});

test("stable tags stay stable and mismatched tags cannot emit release metadata", () => {
  const stable = { code: 0, output: "prerelease=false\nmsi_version=0.2.0\n" };
  expect(verify("0.2.0", "refs/tags/v0.2.0")).toEqual(stable);
  expect(verify("0.2.0+test-build")).toEqual(stable);
  expect(verify("0.2.0", "v0.2.0-beta.1")).toEqual({ code: 1, output: "" });
});

test("catches version drift in optional website and Cargo.lock manifests", () => {
  const cwd = mkdtempSync(join(tmpdir(), "luremo-version-ext-"));
  try {
    mkdirSync(join(cwd, "src-tauri"));
    mkdirSync(join(cwd, "website"));
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ version: "0.3.0" }));
    writeFileSync(join(cwd, "src-tauri/tauri.conf.json"), JSON.stringify({ version: "0.3.0" }));
    writeFileSync(join(cwd, "src-tauri/Cargo.toml"), `[package]\nversion = "0.3.0"\n`);
    writeFileSync(
      join(cwd, "src-tauri/Cargo.lock"),
      `[[package]]\nname = "luremo"\nversion = "0.3.0"\n`,
    );
    writeFileSync(join(cwd, "website/package.json"), JSON.stringify({ version: "0.2.0" }));

    const mismatch = Bun.spawnSync([process.execPath, resolve("scripts/check-version.mjs")], {
      cwd,
    });
    expect(mismatch.exitCode).toBe(1);

    writeFileSync(join(cwd, "website/package.json"), JSON.stringify({ version: "0.3.0" }));
    const aligned = Bun.spawnSync([process.execPath, resolve("scripts/check-version.mjs")], {
      cwd,
    });
    expect(aligned.exitCode).toBe(0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("Windows installer templates are wired and contain additional task options", () => {
  const conf = JSON.parse(readFileSync(resolve("src-tauri/tauri.conf.json"), "utf8"));
  const wixTemplatePath = conf?.bundle?.windows?.wix?.template;
  const nsisTemplatePath = conf?.bundle?.windows?.nsis?.template;
  expect(wixTemplatePath).toBe("windows/main.wxs");
  expect(nsisTemplatePath).toBe("windows/installer.nsi");

  const wxs = readFileSync(resolve("src-tauri", wixTemplatePath), "utf8");
  expect(wxs).toContain('Id="AdditionalTasksDlg"');
  expect(wxs).toContain('Id="CREATE_DESKTOP_ICON"');
  expect(wxs).toContain('Id="ADD_FILE_CONTEXT_MENU"');
  expect(wxs).toContain('SetProperty Id="ADD_FILE_CONTEXT_MENU" Value="1"');
  expect(wxs).toContain('Id="ADD_DIR_CONTEXT_MENU"');
  expect(wxs).toContain('Id="RemoveFileCtxMenu"');
  expect(wxs).toContain(String.raw`Software\Classes\*\shell\Luremo`);
  expect(wxs).toContain(String.raw`Software\Classes\Directory\shell\Luremo`);
  expect(wxs).toContain(String.raw`Software\Classes\Directory\Background\shell\Luremo`);

  const nsi = readFileSync(resolve("src-tauri", nsisTemplatePath), "utf8");
  expect(nsi).toContain('!include "Win\\RestartManager.nsh"');
  expect(nsi).toContain("PageAdditionalTasks");
  expect(nsi).toContain("StrCpy $TaskDesktopIcon 0");
  expect(nsi).toContain("StrCpy $TaskFileCtxMenu 1");
  expect(nsi).toContain("StrCpy $TaskDirCtxMenu 0");
  expect(nsi).toContain('Delete "$DESKTOP\\${PRODUCTNAME}.lnk"');
  expect(nsi).toContain(String.raw`Software\Classes\*\shell\Luremo`);
  expect(nsi).toContain(String.raw`Software\Classes\Directory\shell\Luremo`);
  expect(nsi).toContain(String.raw`Software\Classes\Directory\Background\shell\Luremo`);
});
