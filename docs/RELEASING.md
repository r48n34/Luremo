# Releasing Luremo via GitHub Releases (Serverless)

Luremo uses **GitHub Actions** to test, build, and publish installers to GitHub Releases, and a **check-only version checker** (Option A) inside **Settings → Updates** — no separate server, signing keys, or GitHub Secrets required.

## What is included

- **CI workflow:** [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) — runs version alignment check, `bun test`, `bun run build`, Rust `fmt`/`clippy`/`test --locked` on `windows-latest` and `macos-latest`, Windows installer template validation, and website checks/build.
- **Release workflow:** [`.github/workflows/release.yml`](../.github/workflows/release.yml) builds **Windows x64** (`.msi`, `.exe`) and **macOS Apple Silicon** (`.dmg`) installers for a `v*` tag or manual run. Only stable releases include `latest.json`.
- **Version checker:** [`src-tauri/src/updater.rs`](../src-tauri/src/updater.rs) + **Settings → Updates** ([`UpdatesCard.tsx`](../src/components/Settings/UpdatesCard.tsx)).
  - Checks `https://github.com/r48n34/Luremo/releases/latest/download/latest.json` first (no GitHub REST API rate limit).
  - Automatically falls back to `https://api.github.com/repos/r48n34/Luremo/releases/latest` if a release has no `latest.json` asset.
  - Compares semver numerically, validates that any download link belongs to `https://github.com/r48n34/Luremo/`, and opens the release page in your browser when you click **Download Update**.
- **Version check script:** [`scripts/check-version.mjs`](../scripts/check-version.mjs) — keeps `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` aligned.

---

## Choosing the release channel

Both tag pushes and manual runs use the version in the checked-out manifests. A tag must match that version exactly, including any prerelease suffix.

| Example version | Matching tag | GitHub release | Stable update manifest |
| --- | --- | --- | --- |
| `0.2.0-beta.1` | `v0.2.0-beta.1` | Prerelease | Skipped |
| `0.2.0-rc.1` | `v0.2.0-rc.1` | Prerelease | Skipped |
| `0.2.0` | `v0.2.0` | Stable | Uploaded |

Tag pushes create drafts. Manual runs default to a draft, and turning off **draft** publishes immediately. Share the published prerelease page directly with testers. The in-app version checker follows stable releases.

WiX requires a numeric MSI product version. For example, `0.2.0-beta.1` and `0.2.0-beta.2` both use `0.2.0` in Windows Installer. The app, release tag and asset names retain the full version. Use the NSIS installer if testers need the beta number in the installed version listing.

To reproduce a prerelease build locally from the project root in PowerShell, use the same temporary WiX override as the workflow.

```powershell
bun scripts/check-version.mjs
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$core = ($version -split '[-+]')[0]
$config = Join-Path $env:TEMP "luremo-windows-$([guid]::NewGuid()).json"
@{ bundle = @{ windows = @{ wix = @{ version = $core } } } } |
  ConvertTo-Json -Depth 4 | Set-Content -Path $config -Encoding utf8
bun run tauri build --ci --config $config -- --locked
```

## Publishing a new release

1. Bump the version to the same number (e.g. `0.2.0`) in all manifests checked by [`scripts/check-version.mjs`](../scripts/check-version.mjs):
   - `package.json`
   - `src-tauri/tauri.conf.json`
   - `src-tauri/Cargo.toml` (and `src-tauri/Cargo.lock`)
   - `website/package.json`
   - `website/app/data/luremo.ts`
   - `src-tauri/shell-ext/Cargo.toml` (and `src-tauri/shell-ext/Cargo.lock`)
   - `src-tauri/shell-ext/AppxManifest.xml` (four-part core version, e.g. `0.2.0.0`)
2. Refresh the package version in the Rust lockfiles and verify alignment locally.
   ```powershell
   cargo check --manifest-path src-tauri/Cargo.toml
   bun scripts/check-version.mjs
   ```
3. Review and commit the version changes on `main`. Push the matching tag. For a beta, substitute the full beta version in both commands that reference the tag.
   ```powershell
   git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock website/package.json website/app/data/luremo.ts src-tauri/shell-ext/Cargo.toml src-tauri/shell-ext/Cargo.lock src-tauri/shell-ext/AppxManifest.xml
   git commit -m "chore: release v0.2.0"
   git tag v0.2.0
   git push origin main v0.2.0
   ```
4. Check the Windows (`.msi`, `.exe`) and macOS Apple Silicon (`.dmg`) installers on the draft. For a beta, confirm **Set as a pre-release** is checked and `latest.json` is absent.
5. Open **GitHub → Releases**, edit the release notes if desired, and click **Publish release**.
   - GitHub automatically serves the latest published (non-draft, non-prerelease) release at `releases/latest`.
   - Once the repository is **public**, installed apps can check for updates with no server or embedded token.

> Tip: Tag pushes always create drafts (`DRAFT: ${{ github.event_name != 'workflow_dispatch' || inputs.draft }}`). To publish immediately from a manual run, trigger **Actions → Release** with **draft** unchecked.

---

## Notes

- **Public vs. private repo:** Downloads and unauthenticated update checks work once `r48n34/Luremo` is **public** (while private, the check safely reports no published releases found).
- **Windows SmartScreen:** Without a Windows code-signing certificate, users may see a SmartScreen warning on first install. You can add code signing later (e.g. SignPath for open-source projects, or Azure Trusted Signing).
- **Adding Linux later:** Uncomment the `ubuntu-22.04` entry (and the Linux `apt-get` step) in `.github/workflows/release.yml` once Linux support is verified. Windows x64 and macOS Apple Silicon (`.dmg`) are already enabled.
- **Upgrading to in-app auto-updates later:** You can switch to `tauri-plugin-updater` at any time without changing the Settings location or release workflow structure.
