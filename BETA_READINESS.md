# Luremo 0.1.0 beta readiness

> **Historical snapshot:** Review of the desktop app at `12223c5`. For current `0.1.0` status and changes, see [CHANGELOG.md](./CHANGELOG.md).

Review of the desktop app at `12223c5` with the fixes in this working tree. The website is outside this review. No release was published.

| Platform | Verdict | What remains before inviting testers |
| --- | --- | --- |
| Windows | **Pending verification** | Install the packaged candidate in a clean profile. Exercise tray quit and restore, global shortcuts, screenshot capture, pinning and Desktop Pill. |
| macOS | **Pending verification** | Build and install on a Mac. Check native window behavior, shortcuts, screen recording permission and Keychain access. The release workflow currently builds only Windows. |

No unresolved critical or major defect was confirmed in the tested paths. Each platform can proceed independently after its essential checks pass. Any remaining data loss, crash, unusable core workflow or severe slowdown blocks the affected release.

## Fixes and evidence

| Issue | How to reproduce | Change and verification |
| --- | --- | --- |
| An undo could be lost on exit | Start a save, undo before it finishes, then quit while the text matches the previous saved copy. | [Exit guard](src/lib/exitGuard.ts) and [App](src/App.tsx) now check the save queue. A delayed write test verified the exit prompt and the restored text as the last write. [Regression test](tests/performance.test.ts) |
| Vault search opened local Find | Focus the Markdown editor and press Ctrl or Cmd with Shift and F. | [NoteEditor](src/components/Notes/NoteEditor.tsx) leaves the shifted shortcut to the app. Verified focus for vault search and local Find separately. |
| Toolbar actions disappeared | At 820 × 540, expand the sidebar to 440 px. The Save button moved past the right edge. Dragging also selected text. | [Editor styles](src/styles/app.css) wrap actions and hide the duplicate path in narrow panes. [App](src/App.tsx) prevents drag selection and ends resizing on blur. Verified button bounds and selection. |
| Insert menu overflowed | At 420 × 320, open Insert in a detached note. The menu ended at y = 435. | [Editor styles](src/styles/app.css) limit the menu height. The [browser check](scripts/benchmark.cjs) scrolls to the last item and checks its bounds. |
| Long notes lagged while typing | Type at the top of a split note with 800 repeated Markdown sections. | [MarkdownHighlight](src/components/Notes/MarkdownHighlight.tsx) reuses unchanged groups of 64 lines. The check compares the entire overlay with the edited text. |
| Offline status labeled a Mac as Windows | Start with a Mac user agent and no platform field from sync. | [Platform helper](src/lib/platform.ts) supplies the local label. Verified with [unit tests](tests/platform.test.ts) and simulated Mac input in Chromium. |
| Tools benchmark timed out | Run the tools scenario against the current gallery. | [Benchmark](scripts/benchmark.cjs) now opens the current tool card and waits for the workspace. |

## Performance

The production frontend ran in headless Chromium with simulated Tauri calls. Each long-note comparison used six page loads per build and eight edits per load. Latency is time from inserting text to the next animation frame. Reversing the run order still showed improvement, but machine load affected the size of the gain.

| Long-note run | Original median | Revised median | Original 95th percentile | Revised 95th percentile |
| --- | ---: | ---: | ---: | ---: |
| Original first | 80.7 ms | 47.7 ms | 129.5 ms | 67.6 ms |
| Revised first | 103.2 ms | 76.2 ms | 316.0 ms | 232.6 ms |

Long notes can still lag under load. A final two-load smoke test measured a 97.2 ms median and a 316 ms 95th percentile without a matching baseline. Retest on target hardware before setting a performance target. Turning off syntax highlighting is a temporary workaround.

In the six-load run, the revised build measured 16.2 ms median input latency on a fresh vault and 16.1 ms with 1,000 short notes. Median time to an editable note was 321 ms and 614 ms respectively.

One 60-second browser idle sample recorded 262 ms of main-thread work. JavaScript heap use fell from 17.1 MB to 15.2 MB. This short sample cannot rule out a longer-term leak.

## Verification coverage

- **Automated checks.** Version alignment, TypeScript and Vite passed. Bun passed 195 tests. Windows Rust passed 166 tests with the credential-dependent CLI test ignored. Local sync fixtures covered conflicting edits, failed uploads, retry and missing vaults.
- **Desktop smoke test.** A temporary Windows debug build used a separate app ID, credential namespace and sample vault. The main window stayed hidden and the clipboard watcher was disabled. A real WebView2 edit autosaved to disk and survived a full exit and restart. The editor appeared in the DOM 558 and 590 ms after navigation. The native host used 47–48 MiB of working memory and 47–219 ms of CPU per six-second idle sample, excluding WebView2 processes. These are diagnostic figures from an instrumented build before the final UI adjustments.
- **UI checks.** Tested dark and light themes, narrow layouts, keyboard focus, the exit prompt, detached editing, note switching, template creation, tools, terminal input, quick open, screenshot pin and toast, and delayed or offline sync. Browser tests used fixtures. Smaller viewports approximated zoom. Native display scaling remains unverified.
- **Code quality.** Oxlint passed on changed files. The broader check flagged one existing array warning in `src/lib/imageEditor.ts`. Rust formatting passed and Clippy reported eight warnings. With 100-column CRLF formatting, Oxfmt flagged four files that also failed at the baseline, namely `App.tsx`, `ScreenshotPage.tsx`, `screenshot.ts` and `app.css`. Unrelated formatting was left intact.

## Before distribution

1. Run the platform checks above with one instance running. The test instance could not claim Ctrl+Shift+Space while the existing desktop app was open. Verify the shortcut with a single installed instance.
2. With a dedicated test account and private repository, check sign-in, upload, a conflicting edit, offline retry and restart. Live credentials and cloud changes were excluded from the local tests.
3. Check the [release workflow](.github/workflows/release.yml) before publishing. It now derives `prerelease` dynamically from the version string via `scripts/check-version.mjs` (and creates drafts by default on tag pushes). Verify the draft release flags and assets before publishing.

To repeat the focused browser checks, build with `bun run build`, then run `node scripts/benchmark.cjs dist 6 notes,detached,long,tools,save,selection,template,offline`. The script needs Playwright Core and its Chromium browser. Set `PLAYWRIGHT_CORE` to the local package path if installed outside this project.
