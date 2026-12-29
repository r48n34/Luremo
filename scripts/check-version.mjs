import { appendFileSync, readFileSync } from "node:fs";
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

let ok = true;
const unique = new Set(Object.values(versions));
if (unique.size !== 1 || !pkgVersion) {
  console.error("Version mismatch across manifests:");
  for (const [file, ver] of Object.entries(versions)) {
    console.error(`  ${file}: ${ver || "(missing)"}`);
  }
  ok = false;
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

// Build metadata can contain hyphens without making a release a prerelease.
const [version] = pkgVersion.split("+");
const [core, prerelease] = version.split("-", 2);
if (!/^\d+\.\d+\.\d+$/.test(core) || prerelease === "") {
  console.error("Expected a version such as 0.1.0 or 0.1.0-beta.1.");
  process.exit(1);
}

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `prerelease=${Boolean(prerelease)}\nmsi_version=${core}\n`,
  );
}

console.log(`Versions aligned: v${pkgVersion}`);
