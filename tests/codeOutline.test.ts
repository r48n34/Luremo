import { describe, expect, test } from "bun:test";
import { extractCodeOutline } from "../src/lib/codeOutline";

describe("codeOutline", () => {
  test("extracts TypeScript symbols with line numbers", () => {
    const src = [
      "export interface User {",
      "  id: string;",
      "}",
      "export type Role = 'admin' | 'user';",
      "export async function loadUser() {",
      "  return null;",
      "}",
      "export const formatName = (name: string) => name.trim();",
      "export class Store {}",
    ].join("\n");

    const out = extractCodeOutline(src, "ts");
    expect(out).toEqual([
      { name: "User", kind: "interface", line: 1 },
      { name: "Role", kind: "type", line: 4 },
      { name: "loadUser", kind: "function", line: 5 },
      { name: "formatName", kind: "function", line: 8 },
      { name: "Store", kind: "class", line: 9 },
    ]);
  });

  test("extracts Rust symbols", () => {
    const src = [
      "pub struct AppState {",
      "}",
      "pub enum Mode { A, B }",
      "pub trait Runner {}",
      "impl AppState {",
      "    pub async fn start(&self) {}",
      "}",
    ].join("\n");

    const out = extractCodeOutline(src, "rs");
    expect(out).toEqual([
      { name: "AppState", kind: "struct", line: 1 },
      { name: "Mode", kind: "enum", line: 3 },
      { name: "Runner", kind: "trait", line: 4 },
      { name: "AppState", kind: "impl", line: 5 },
      { name: "start", kind: "function", line: 6 },
    ]);
  });

  test("extracts Python, Go, Markdown, and TOML outlines", () => {
    expect(extractCodeOutline("class Bot:\n    async def run(self):\n        pass", "py")).toEqual([
      { name: "Bot", kind: "class", line: 1 },
      { name: "run", kind: "function", line: 2 },
    ]);
    expect(extractCodeOutline("type Server struct{}\nfunc (s *Server) Start() {}", "go")).toEqual([
      { name: "Server", kind: "struct", line: 1 },
      { name: "Start", kind: "function", line: 2 },
    ]);
    expect(extractCodeOutline("# Title\n## Setup\ntext", "md")).toEqual([
      { name: "Title", kind: "heading", line: 1 },
      { name: "Setup", kind: "heading", line: 2 },
    ]);
    expect(extractCodeOutline("[package]\nname = \"app\"\n[[bin]]", "toml")).toEqual([
      { name: "package", kind: "section", line: 1 },
      { name: "bin", kind: "section", line: 3 },
    ]);
  });
});
