import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const tauriConf = JSON.parse(readFileSync(resolve(root, "src-tauri/tauri.conf.json"), "utf8"));
const cargoToml = readFileSync(resolve(root, "src-tauri/Cargo.toml"), "utf8");

const pkgVersion = String(pkg.version ?? "").trim();
const tauriVersion = String(tauriConf.version ?? "").trim();
const cargoMatch = cargoToml.match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m);
const cargoVersion = cargoMatch?.[1]?.trim() ?? "";

const versions = {
  "package.json": pkgVersion,
  "src-tauri/tauri.conf.json": tauriVersion,
  "src-tauri/Cargo.toml": cargoVersion,
};

// Optional checks for additional project manifests whenever present.
const cargoLockPath = resolve(root, "src-tauri/Cargo.lock");
if (existsSync(cargoLockPath)) {
  const cargoLock = readFileSync(cargoLockPath, "utf8");
  const lockMatch = cargoLock.match(
    /\[\[package\]\]\s*\r?\nname\s*=\s*"luremo"\s*\r?\nversion\s*=\s*"([^"]+)"/,
  );
  versions["src-tauri/Cargo.lock"] = lockMatch?.[1]?.trim() ?? "";
}

const websitePkgPath = resolve(root, "website/package.json");
if (existsSync(websitePkgPath)) {
  const webPkg = JSON.parse(readFileSync(websitePkgPath, "utf8"));
  versions["website/package.json"] = String(webPkg.version ?? "").trim();
}

const websiteDataPath = resolve(root, "website/app/data/luremo.ts");
if (existsSync(websiteDataPath)) {
  const webData = readFileSync(websiteDataPath, "utf8");
  const webDataMatch = webData.match(/version:\s*'([^']+)'/);
  versions["website/app/data/luremo.ts"] = webDataMatch?.[1]?.trim() ?? "";
}

const readmePath = resolve(root, "README.md");
if (existsSync(readmePath)) {
  const readme = readFileSync(readmePath, "utf8");
  const badgeMatch = readme.match(/badge\/version-([^-]+)-/);
  versions["README.md"] = badgeMatch?.[1]?.trim() ?? "";
}

const shellCargoPath = resolve(root, "src-tauri/shell-ext/Cargo.toml");
if (existsSync(shellCargoPath)) {
  const shellCargo = readFileSync(shellCargoPath, "utf8");
  const shellMatch = shellCargo.match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m);
  versions["src-tauri/shell-ext/Cargo.toml"] = shellMatch?.[1]?.trim() ?? "";
}

let ok = true;
const unique = new Set(Object.values(versions));
if (unique.size !== 1 || !pkgVersion) {
  console.error("Version mismatch across manifests:");
  for (const [file, ver] of Object.entries(versions)) {
    console.error(`  ${file}: ${ver || "(missing)"}`);
  }
  ok = false;
}

// Build metadata can contain hyphens without making a release a prerelease.
const [version] = pkgVersion.split("+");
const [core, prerelease] = version.split("-", 2);
if (!/^\d+\.\d+\.\d+$/.test(core) || prerelease === "") {
  console.error("Expected a version such as 0.1.0 or 0.1.0-beta.1.");
  process.exit(1);
}

const appxPath = resolve(root, "src-tauri/shell-ext/AppxManifest.xml");
if (existsSync(appxPath)) {
  const appx = readFileSync(appxPath, "utf8");
  const appxMatch = appx.match(/Version="(\d+\.\d+\.\d+)\.0"/);
  const appxCore = appxMatch?.[1]?.trim() ?? "";
  if (appxCore !== core) {
    console.error(
      `src-tauri/shell-ext/AppxManifest.xml version "${appxCore || "(missing)"}" does not match core version "${core}".`,
    );
    ok = false;
  }
}

const rawTag = process.argv[2]?.trim();
if (rawTag) {
  const expected = rawTag.replace(/^refs\/tags\//, "").replace(/^v/, "");
  if (expected !== pkgVersion) {
    console.error(`Git tag version "${expected}" does not match package version "${pkgVersion}".`);
    ok = false;
  }
}

if (!ok) {
  process.exit(1);
}

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `prerelease=${Boolean(prerelease)}\nmsi_version=${core}\n`,
  );
}

console.log(`Versions aligned: v${pkgVersion}`);
