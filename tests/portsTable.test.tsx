import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PortsTable } from "../src/components/Tools/Dashboard";
import type { PortSnapshot } from "../src/lib/preferences";

const snapshot: PortSnapshot = {
  timestamp: 1735461338000,
  devCount: 2,
  totalCount: 2,
  note: null,
  entries: [
    {
      port: 8188,
      protocol: "tcp",
      address: "127.0.0.1",
      ipVersions: ["v4"],
      pid: 35440,
      name: "python",
      rawName: "python.exe",
      exePath: "D:\\ComfyUI\\python.exe",
      cmdline: "python main.py",
      cwd: null,
      memory: 6 * 1073741824,
      cpu: 1.0,
      runTime: 4620,
      category: "dev",
      isLoopback: true,
      isSelf: false,
      canTerminate: true,
    },
    {
      port: 1420,
      protocol: "tcp",
      address: "::1",
      ipVersions: ["v6"],
      pid: 12664,
      name: "node",
      rawName: "node.exe",
      exePath: null,
      cmdline: "vite",
      cwd: null,
      memory: 112 * 1048576,
      cpu: 0.4,
      runTime: 1512,
      category: "dev",
      isLoopback: true,
      isSelf: false,
      canTerminate: true,
    },
  ],
};

test("PortsTable renders sortable headers and single '...' actions menu button per row", () => {
  const html = renderToStaticMarkup(
    <PortsTable
      snapshot={snapshot}
      loading={false}
      error=""
      filter="dev"
      includeUdp={false}
      query=""
      sort={{ key: "port", direction: "asc" }}
      selectedKey={null}
      activeMenuKey="tcp-1420-12664"
      killingKey={null}
      onChangeFilter={() => {}}
      onToggleUdp={() => {}}
      onChangeQuery={() => {}}
      onToggleSort={() => {}}
      onSelect={() => {}}
      onOpenActionMenu={() => {}}
      onRowContextMenu={() => {}}
    />,
  );

  expect(html).toContain('aria-sort="ascending"');
  expect(html).toContain('aria-sort="none"');
  expect(html).toContain("monitor-sort-btn");
  // Sorted ascending by port: :1420 appears before :8188.
  expect(html.indexOf(":1420")).toBeLessThan(html.indexOf(":8188"));

  // Actions column uses a single '...' menu trigger button rather than inline action buttons.
  expect(html).toContain('aria-label="Actions for port 1420 (node)"');
  expect(html).toContain('aria-label="Actions for port 8188 (python)"');
  expect(html).toContain('aria-haspopup="menu"');
  expect(html).toContain('aria-expanded="true"');
  expect(html).not.toContain("Open port 1420 in browser");
  expect(html).not.toContain("Copy URL for port 1420");
});
