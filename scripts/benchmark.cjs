// Run after a production build. See docs/PERFORMANCE.md for the scenarios.
// No real Tauri commands, accounts, shells or personal files are used here.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const fs = require("node:fs"),
  path = require("node:path"),
  http = require("node:http");
const dist = path.resolve(process.argv[2] || "dist");
const samples = Number(process.argv[3] || 20);
if (!Number.isInteger(samples) || samples < 1 || !fs.existsSync(path.join(dist, "index.html")))
  throw Error("Expected a built dist folder and a positive sample count.");
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const asset = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  if (asset !== "index.html" && !/^assets\/[\w.-]+$/.test(asset)) return res.writeHead(404).end();
  const p = path.join(dist, asset);
  if (!fs.existsSync(p)) return res.writeHead(404).end();
  res.setHeader(
    "Content-Type",
    p.endsWith(".js") ? "application/javascript" : p.endsWith(".css") ? "text/css" : "text/html",
  );
  fs.createReadStream(p).pipe(res);
});
(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    const root = "http://127.0.0.1:" + server.address().port + "/";
    const results = [];
    for (const scenario of (
      process.argv[4] || "fresh,vault,delay,editor,terminal,long,offline"
    ).split(",")) {
      for (let trial = 0; trial < samples; trial++) {
        const page = await browser.newPage();
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on("pageerror", (error) => errors.push(error));
        await page.addInitScript(
          ({ scenario }) => {
            localStorage.setItem("rbox.terminalRoots", JSON.stringify(["C:/bench"]));
            const editor = scenario === "editor" || scenario === "quick";
            if (["disabled", "enabled", "animated"].includes(scenario)) {
              localStorage.setItem(
                "rbox.appBackdrop",
                JSON.stringify({
                  imageEnabled: scenario === "enabled",
                  animation: scenario === "animated" ? "aurora" : "none",
                }),
              );
            }
            const settings = {
              theme: "dark",
              editorMode: "split",
              fontSize: 15,
              vaultPath: null,
              autoSyncOnStart: false,
              autoSyncIntervalSecs: 0,
              githubClientId: "",
            };
            if (scenario === "rollback" || scenario === "lazyClose") {
              localStorage.setItem(
                "rbox.noteTabs",
                JSON.stringify({
                  "C:/bench": { paths: ["Welcome.md", "n1.md"], activePath: "Welcome.md" },
                }),
              );
              localStorage.setItem(
                "rbox.noteTreeCustomOrder",
                JSON.stringify({ "": ["Welcome.md", "n1.md"] }),
              );
            }
            const n = ["fresh", "rollback", "lazyClose"].includes(scenario) ? 2 : 1000;
            const tree = Array.from({ length: n }, (_, i) => ({
              name: i ? "n" + i : "Welcome",
              path: i ? "n" + i + ".md" : "Welcome.md",
              isDir: false,
              children: [],
              modifiedAt: "",
              size: 42,
            }));
            const data = {
              get_active_screen_recording: {
                format: "gif",
                sessionId: "demo",
                paused: false,
                frameCount: 12,
                elapsedMs: 1000,
                fps: 12,
              },
              get_settings: settings,
              get_vault_tree: tree,
              get_vault_dir: "C:/bench",
              get_sync_status: {
                vaultDir: "C:/bench",
                connected: false,
                history: [],
                pendingLocalChanges: 0,
              },
              get_terminal_profiles: [],
              get_bookmarks: [],
              get_autostart: false,
              read_scratchpad: "Keep this draft",
              get_scratchpad_shortcut_status: ["Ctrl+Alt+Shift+F10", null],
              read_note: {
                ...tree[0],
                content:
                  scenario === "long"
                    ? "## Heading\n\nSample **paragraph** `code`.\n\n".repeat(800)
                    : "# Hello\n\nSome content.",
              },
              get_pill_config: {},
              machine_stats: { cpu: 0, ram: 0, disks: [] },
              get_app_background_image: null,
            };
            const tiny =
              "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
            data.get_pinned_screenshot = { dataUrl: tiny, width: 1, height: 1 };
            data.get_latest_screenshot_toast = {
              seq: 1,
              item: { id: "demo", fileName: "demo.png", width: 1, height: 1 },
              thumbnailDataUrl: tiny,
              durationMs: 5000,
            };
            if (["enabled", "disabled"].includes(scenario))
              data.get_app_background_image = { dataUrl: tiny + " ".repeat(1024 * 1024) };
            if (scenario === "background" || scenario === "busyTerminal") {
              settings.autoSyncOnStart = true;
              data.get_sync_status.connected = true;
              data.get_sync_status.repo = { owner: "test", repo: "test", branch: "main" };
            }
            window.counts = {};
            window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
            window.__TAURI_INTERNALS__ = {
              metadata: {
                currentWindow: { label: editor ? "editor-bench" : "main" },
                currentWebview: { label: "main", windowLabel: "main" },
              },
              transformCallback: () => 1,
              unregisterCallback() {},
              convertFileSrc: (s) => s,
              async invoke(k, a) {
                counts[k] = (counts[k] || 0) + 1;
                if (scenario === "recorder" && k === "finish_screen_recording") {
                  // Leave encoding pending until the test cancels it.
                  return new Promise(() => {});
                }
                if (k === "save_scratchpad") window.savedDraft = a.content;
                if (scenario === "lazyClose" && k === "read_note") {
                  await new Promise((resolve) => {
                    window.finishRead = resolve;
                  });
                  return { path: a.path, name: "Welcome", content: a.path, version: "original" };
                }
                if (scenario === "rollback" && k === "read_note") {
                  return {
                    ...tree.find((item) => item.path === a.path),
                    content: a.path,
                    version: "original",
                  };
                }
                if (scenario === "rollback" && k === "rename_note_entry") {
                  await new Promise((resolve) => {
                    window.rejectMove = resolve;
                  });
                  throw Error("Rename failed");
                }
                if (scenario === "selection" && k === "read_note") {
                  if (a.path === "Welcome.md") await new Promise((r) => setTimeout(r, 600));
                  return { path: a.path, name: a.path, content: a.path, version: "original" };
                }
                if (scenario === "template" && k === "create_note") {
                  if (!a.content) throw Error("Template body missing from first write");
                  return { ...a, name: "Example", version: "created" };
                }
                if (scenario === "template" && k === "get_vault_tree" && counts[k] > 1)
                  throw Error("Refresh failed");
                if (k === "get_sync_status" && scenario === "delay")
                  await new Promise((r) => setTimeout(r, 800));
                if (k === "get_sync_status" && scenario === "offline") throw Error("offline");
                if (k === "sync_now") {
                  window.syncActive = true;
                  await new Promise((r) => setTimeout(r, 1800));
                  window.syncActive = false;
                  return {
                    status: "conflicts",
                    conflicts: [{ repoPath: "notes/Other.md" }],
                    deferred: [],
                    changedPaths: [],
                    steps: [],
                  };
                }
                if (k === "list_project_files_index") {
                  await new Promise((r) => setTimeout(r, 180));
                  return Array.from({ length: 10000 }, (_, n) => "src/file" + n + ".ts");
                }
                if (k === "list_project_dir") return [];
                if (k === "start_terminal") {
                  if (!a.pane.cwd.toLowerCase().replaceAll("\\", "/").startsWith("c:/bench"))
                    throw Error("Wrong shell root");
                  window.started = performance.now();
                  window.output = a.output;
                  a.output.onmessage(new TextEncoder().encode("fixture ready\r\n").buffer);
                  return "fixture";
                }
                if (k === "terminal_input") {
                  window.echo = performance.now();
                  output.onmessage(new TextEncoder().encode(a.data).buffer);
                }
                if (k === "save_note") return { ...a, version: "saved", modifiedAt: "" };
                return k in data ? data[k] : null;
              },
            };
          },
          { scenario },
        );
        await page.goto(
          root +
            ({
              recorder: "?window=screen-recorder",
              editor: "?window=editor",
              detached: "?note=Welcome.md",
              scratchpad: "?window=scratchpad",
              quick: "?window=editor&root=C%3A%2Fbench",
              pin: "?window=pin&pinId=demo",
              toast: "?window=screenshot-toast",
            }[scenario] || ""),
        );
        if (scenario === "scratchpad") {
          await page.setViewportSize({ width: 360, height: 240 });
          await page.waitForFunction(() => document.querySelector(".scratchpad-editor")?.value);
          const clear = page.getByTitle("Clear scratchpad");
          const hide = await page.getByTitle("Hide (Esc)").boundingBox();
          if (!hide || hide.x + hide.width > 360) throw Error("Scratchpad actions overflow");
          await clear.click();
          await page.getByRole("button", { name: "Cancel" }).waitFor();
          await page.keyboard.press("Escape");
          await page.getByRole("button", { name: "Cancel" }).waitFor({ state: "hidden" });
          if ((await page.locator(".scratchpad-editor").inputValue()) !== "Keep this draft")
            throw Error("Escape cleared the scratchpad");
          await clear.click();
          await page.getByRole("button", { name: "Clear", exact: true }).click();
        }
        if (scenario === "detached") {
          await page.setViewportSize({ width: 420, height: 320 });
          await page.locator(".editor-insert-btn").click();
          const last = page.locator(".editor-insert-menu [role=menuitem]").last();
          await last.scrollIntoViewIfNeeded();
          const item = await last.boundingBox();
          if (!item || item.y + item.height > 320) throw Error("Insert menu extends off screen");
          await page.keyboard.press("Escape");
        }
        if (scenario === "notes") {
          await page.setViewportSize({ width: 820, height: 540 });
          const editor = page.getByLabel("Markdown editor");
          await editor.press("Control+Shift+f");
          await page.locator(".note-search-input:focus").waitFor();
          await page.keyboard.press("Escape");
          await editor.press("Control+f");
          await page.locator(".find-bar input:focus").waitFor();
          await page.keyboard.press("Escape");
          const handle = await page.getByLabel("Resize sidebar").boundingBox();
          await page.mouse.move(handle.x + handle.width / 2, handle.y + 40);
          await page.mouse.down();
          await page.mouse.move(486, handle.y + 40, { steps: 4 });
          await page.mouse.up();
          await page.waitForFunction(() => document.querySelector(".sidebar").offsetWidth >= 435);
          const save = await page.locator('[title^="Save now"]').boundingBox();
          if (!save || save.x + save.width > 820 || save.y + save.height > 540)
            throw Error("Save button is outside the minimum window");
        }
        if (scenario === "lazyClose") {
          await page.waitForFunction(() => Boolean(window.finishRead));
          await page.getByLabel("Close n1", { exact: true }).click();
          await page.getByLabel("Close n1", { exact: true }).waitFor({ state: "hidden" });
          await page.evaluate(() => window.finishRead());
          await page.waitForFunction(
            () => document.querySelector(".editor-textarea")?.value === "Welcome.md",
          );
        }
        if (scenario === "rollback") {
          const editor = page.getByLabel("Markdown editor");
          await editor.waitFor();
          if (await page.evaluate(() => counts.read_note !== 1))
            throw Error("Inactive tabs read at startup");
          await page.getByLabel("More actions for Welcome").click();
          await page.getByRole("menuitem", { name: "Rename" }).click();
          const rename = page.locator(".tree-inline-form input");
          await rename.fill("Moved");
          await rename.press("Enter");
          await page.locator(".tab-item-title", { hasText: "Moved" }).waitFor();
          await page.locator(".tab-item-title", { hasText: "n1" }).click();
          await page.waitForFunction(
            () => document.querySelector(".editor-textarea")?.value === "n1.md",
          );
          await editor.fill("edit during move");
          await page.evaluate(() => window.rejectMove());
          await page.locator(".tab-item-title", { hasText: "Welcome" }).waitFor();
          if ((await editor.inputValue()) !== "edit during move")
            throw Error("Unrelated edits rolled back");
          if (
            await page.evaluate(
              () =>
                counts.read_note !== 2 ||
                localStorage.getItem("rbox.noteTreeCustomOrder").includes("Moved"),
            )
          )
            throw Error("Incorrect tab loading or custom order");
        }
        if (scenario === "recorder") {
          await page.getByTitle("Stop and save recording").click();
          await page.waitForFunction(() => counts.finish_screen_recording === 1);
          await page.getByTitle("Cancel and discard").click();
          await page.waitForFunction(() => counts.cancel_screen_recording === 1);
        }
        const time = await page.evaluate(async (scenario) => {
          if (scenario === "lazyClose") {
            const ready = performance.now();
            return {
              ready,
              first: ready,
              input: [0],
              ok:
                counts.read_note === 1 && document.querySelectorAll(".tab-item-title").length === 1,
            };
          }
          if (scenario === "recorder") {
            const ready = performance.now();
            return { ready, first: ready, input: [0], ok: counts.cancel_screen_recording === 1 };
          }
          const wait = async (get) => {
            let t = performance.now();
            while (!get() && performance.now() - t < 3000) await new Promise(requestAnimationFrame);
            if (!get()) throw Error("Timeout " + String(get) + " " + scenario);
            return get();
          };
          if (scenario === "scratchpad") {
            await wait(() => window.savedDraft === "");
            const ready = performance.now();
            return {
              ready,
              first: ready,
              input: [0],
              ok: counts.save_scratchpad === 1 && !counts["plugin:window|hide"],
            };
          }
          if (scenario === "rollback") {
            const ready = performance.now();
            return { ready, first: ready, input: [0], ok: counts.rename_note_entry === 1 };
          }
          if (scenario === "selection") {
            await wait(() => counts.read_note);
            const item = await wait(() =>
              [...document.querySelectorAll(".tree-item-label")].find(
                (node) => node.textContent === "n1",
              ),
            );
            item.click();
            await wait(() => document.querySelector("textarea.editor-textarea")?.value === "n1.md");
            const ready = performance.now();
            await new Promise((resolve) => setTimeout(resolve, 700));
            return {
              ready,
              first: ready,
              input: [0],
              ok: document.querySelector("textarea.editor-textarea")?.value === "n1.md",
            };
          }
          if (scenario === "template") {
            await wait(() => document.querySelector("textarea.editor-textarea"));
            document.querySelector('[title^="New Markdown Note"]').click();
            const select = await wait(() => document.querySelector(".tree-template-select"));
            select.selectedIndex = 1;
            select.dispatchEvent(new Event("change", { bubbles: true }));
            const form = select.closest("form");
            form.querySelector("input").focus();
            document.execCommand("insertText", false, "Example");
            await new Promise(requestAnimationFrame);
            const start = performance.now();
            form.requestSubmit();
            await wait(() => counts.create_note && counts.get_vault_tree > 1);
            await wait(() =>
              document.querySelector("textarea.editor-textarea")?.value.includes("Example"),
            );
            const ready = performance.now() - start;
            await new Promise((resolve) => setTimeout(resolve, 700));
            return {
              ready,
              first: ready,
              input: [0],
              ok: counts.create_note === 1 && !counts.save_note,
            };
          }
          if (scenario === "tools") {
            (await wait(() => document.querySelector('[aria-label="Tools"]'))).click();
            const card = await wait(() => document.querySelector(".tools-item-card"));
            const ready = performance.now();
            card.click();
            await wait(() => document.querySelector(".media-workspace"));
            return {
              ready,
              first: performance.now(),
              input: [performance.now() - ready],
              ok: true,
            };
          }
          if (scenario === "pin" || scenario === "toast") {
            await wait(() =>
              document.querySelector(scenario === "pin" ? ".ss-pin-img" : ".ss-toast-card"),
            );
            return { ready: performance.now(), first: performance.now(), input: [0], ok: true };
          }
          if (scenario === "quick") {
            await wait(() => document.querySelector('[aria-label="Quick Open"]'));
            await new Promise(requestAnimationFrame);
            const results = [];
            for (let i = 0; i < 2; i++) {
              const t = performance.now();
              document.querySelector('[aria-label="Quick Open"]').click();
              await wait(() => document.querySelector(".ce-quick-open-row"));
              results.push(performance.now() - t);
              const input =
                document
                  .querySelector(".ce-quick-open input,.ce-quick-open-list")
                  ?.parentElement?.querySelector("input") || document.activeElement;
              input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
              await wait(() => !document.querySelector(".ce-quick-open-row"));
            }
            return {
              ready: results[0],
              first: results[1],
              input: results,
              calls: counts.list_project_files_index,
              ok: true,
            };
          }
          if (["terminal", "busyTerminal", "index"].includes(scenario)) {
            (await wait(() => document.querySelector('[aria-label="Terminals"]'))).click();
            const menu = await wait(() =>
              document.querySelector('[aria-label="More actions for bench"]'),
            );
            if (scenario === "index") {
              menu.closest("[role=button]").click();
              (
                await wait(() =>
                  [...document.querySelectorAll("[role=tab]")].find(
                    (el) => el.textContent === "Files",
                  ),
                )
              ).click();
              const input = await wait(() =>
                document.querySelector('[placeholder="Filter files…"]'),
              );
              input.focus();
              for (const c of "file999") {
                document.execCommand("insertText", false, c);
                await new Promise(requestAnimationFrame);
              }
              await new Promise((r) => setTimeout(r, 260));
              return {
                ready: performance.now(),
                first: performance.now(),
                input: [0],
                calls: counts.list_project_files_index,
                ok: Boolean(counts.list_project_files_index),
              };
            }
            menu
              .closest("[role=button]")
              .dispatchEvent(
                new MouseEvent("contextmenu", { bubbles: true, clientX: 80, clientY: 140 }),
              );
            (
              await wait(() =>
                [...document.querySelectorAll("strong")].find(
                  (el) => el.textContent === "Quick shell",
                ),
              )
            ).click();
            await wait(() => window.started);
            const el = await wait(() => document.querySelector(".xterm-helper-textarea"));
            el.focus();
            const t = performance.now();
            el.dispatchEvent(
              new KeyboardEvent("keydown", { key: "x", keyCode: 88, which: 88, bubbles: true }),
            );
            el.dispatchEvent(
              new KeyboardEvent("keypress", {
                key: "x",
                keyCode: 120,
                which: 120,
                charCode: 120,
                bubbles: true,
              }),
            );
            await wait(() => window.echo);
            return {
              ready: started,
              first: echo,
              input: [echo - t],
              ok: scenario !== "busyTerminal" || window.syncActive,
              calls: counts.sync_now || 0,
            };
          }
          const selector = scenario === "editor" ? ".cm-content" : "textarea.editor-textarea";
          const until = performance.now() + 3500;
          let el;
          while (!(el = document.querySelector(selector)) && performance.now() < until)
            await new Promise(requestAnimationFrame);
          if (!el) throw Error("Editor never appeared in " + scenario);
          el.focus();
          const ready = performance.now(),
            calls = counts.publish_ai_usage_summary || 0;
          const input = [];
          for (let i = 0; i < 8; i++) {
            let t = performance.now();
            document.execCommand("insertText", false, "x");
            await new Promise(requestAnimationFrame);
            input.push(performance.now() - t);
          }
          if (scenario === "save") {
            await wait(() => counts.save_note);
            if (counts.save_note !== 1) throw Error("Duplicate save");
          }
          if (scenario === "long" || scenario === "notes") {
            const overlay = document.querySelector(".editor-highlight");
            if (overlay?.textContent !== el.value + "\n")
              throw Error("Syntax highlighting lost or duplicated text");
          }
          if (scenario === "background") {
            if (!window.syncActive || !el.value.includes("xxxxxxxx") || el.closest("[inert]"))
              throw Error("background failed");
            await wait(() => !window.syncActive);
            if (
              counts.sync_now !== 1 ||
              !el.value.includes("xxxxxxxx") ||
              document.querySelector("[role=dialog]")
            )
              throw Error("review interrupted");
          }
          return {
            ready,
            first: ready + input[0],
            input,
            calls: (counts.publish_ai_usage_summary || 0) - calls,
            images: counts.get_app_background_image || 0,
            ok: (el.value || el.textContent).includes("xxxxxxxx"),
          };
        }, scenario);
        if (errors.length) throw errors[0];
        if (!time.ok) throw Error("Input check failed in " + scenario);
        if (scenario === "idle") {
          // Let the last autosave and status refresh finish before measuring idle work.
          await page.waitForTimeout(1500);
          const metrics = await page.context().newCDPSession(page);
          await metrics.send("Performance.enable");
          const snapshot = async () =>
            Object.fromEntries(
              (await metrics.send("Performance.getMetrics")).metrics.map(({ name, value }) => [
                name,
                value,
              ]),
            );
          const before = await snapshot();
          await page.waitForTimeout(60000);
          const after = await snapshot();
          console.log({
            taskMs: (after.TaskDuration - before.TaskDuration) * 1000,
            scriptMs: (after.ScriptDuration - before.ScriptDuration) * 1000,
            startHeapBytes: before.JSHeapUsedSize,
            endHeapBytes: after.JSHeapUsedSize,
          });
        }
        results.push({ scenario, ...time });
        await page.close();
      }
      const group = results.filter((r) => r.scenario === scenario);
      function stats(arr) {
        arr.sort((a, b) => a - b);
        return [0.5, 0.95].map((p) => arr[Math.ceil(arr.length * p) - 1].toFixed(1));
      }
      console.log(scenario, {
        samples,
        ready: stats(group.map((r) => r.ready)),
        first: stats(group.map((r) => r.first)),
        input: stats(group.flatMap((r) => r.input)),
        calls: stats(group.map((r) => r.calls ?? 0)),
        images: stats(group.map((r) => r.images ?? 0)),
      });
    }
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
