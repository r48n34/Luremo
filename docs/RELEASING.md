# Releasing Luremo via GitHub Releases (Serverless)

Luremo uses **GitHub Actions** to test, build, and publish installers to GitHub Releases, and a **check-only version checker** (Option A) inside **Settings → Updates** — no separate server, signing keys, or GitHub Secrets required.

## What is included

- **CI workflow:** [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) — runs version alignment check, `bun test`, `bun run build`, and `cargo test --locked` on `windows-latest`.
- **Release workflow:** [`.github/workflows/release.yml`](../.github/workflows/release.yml) — builds Windows installers (`.exe` NSIS + `.msi`) when a `v*` tag is pushed and uploads a lightweight `latest.json` manifest alongside them.
- **Version checker:** [`src-tauri/src/updater.rs`](../src-tauri/src/updater.rs) + **Settings → Updates** ([`UpdatesCard.tsx`](../src/components/Settings/UpdatesCard.tsx)).
  - Checks `https://github.com/r48n34/Luremo/releases/latest/download/latest.json` first (no GitHub REST API rate limit).
  - Automatically falls back to `https://api.github.com/repos/r48n34/Luremo/releases/latest` if a release has no `latest.json` asset.
  - Compares semver numerically, validates that any download link belongs to `https://github.com/r48n34/Luremo/`, and opens the release page in your browser when you click **Download Update**.
- **Version check script:** [`scripts/check-version.mjs`](../scripts/check-version.mjs) — keeps `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` aligned.

---

## Publishing a new release

1. Bump the version to the same number (e.g. `0.2.0`) in all three files:
   - `package.json`
   - `src-tauri/tauri.conf.json`
   - `src-tauri/Cargo.toml`
2. Verify alignment locally:
   ```powershell
   bun scripts/check-version.mjs
   ```
3. Commit, tag, and push:
   ```powershell
   git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock
   git commit -m "chore: release v0.2.0"
   git tag v0.2.0
   git push origin main --tags
   ```
4. GitHub Actions builds the Windows installers, uploads `latest.json`, and creates a **draft** GitHub Release.
5. Open **GitHub → Releases**, edit the release notes if desired, and click **Publish release**.
   - GitHub automatically serves the latest published (non-draft, non-prerelease) release at `releases/latest`.
   - Once the repository is **public**, installed apps can check for updates with no server or embedded token.

> Tip: When you want tag pushes to publish immediately without clicking Publish, change `releaseDraft` in `.github/workflows/release.yml` to `false`.

---

## Notes

- **Public vs. private repo:** Downloads and unauthenticated update checks work once `r48n34/Luremo` is **public** (while private, the check safely reports no published releases found).
- **Windows SmartScreen:** Without a Windows code-signing certificate, users may see a SmartScreen warning on first install. You can add code signing later (e.g. SignPath for open-source projects, or Azure Trusted Signing).
- **Adding macOS and Linux later:** Uncomment the `macos-latest` and `ubuntu-22.04` entries (and the Linux `apt-get` step) in `.github/workflows/release.yml` once cross-platform builds pass.
- **Upgrading to in-app auto-updates later:** You can switch to `tauri-plugin-updater` at any time without changing the Settings location or release workflow structure.
