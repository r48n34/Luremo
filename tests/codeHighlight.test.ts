import { describe, expect, test } from "bun:test";
import { tokenizeCodeLine } from "../src/lib/codeHighlight";

describe("codeHighlight", () => {
  test("preserves exact source text losslessly across languages", () => {
    const samples: [string, string][] = [
      ["ts", 'export const answer: number = 42; // comment "str"'],
      ["rs", 'pub fn greet(name: &str) -> String { format!("hi {name}") }'],
      ["json", '  "apiKey": "value", "enabled": true, "count": 3'],
      ["py", "def run(x): # note\n    return 'ok'"],
      ["yaml", "  timeout: 30 # seconds"],
      ["toml", 'version = "0.1.0"'],
      ["diff", "+added line"],
      ["diff", "-removed line"],
      ["env", "PORT=5173"],
      ["sql", "SELECT id FROM users WHERE active = true; -- active"],
      ["css", "  color: #38bdf8; /* accent */ font-size: 14px;"],
      ["html", '<div class="app" id="root"><!-- mount --></div>'],
    ];

    for (const [lang, line] of samples) {
      const tokens = tokenizeCodeLine(line, lang);
      expect(tokens.map((t) => t.text).join("")).toBe(line);
    }
  });

  test("classifies key token kinds accurately", () => {
    const ts = tokenizeCodeLine("const x = 'hi'; // end", "ts");
    expect(ts.some((t) => t.kind === "keyword" && t.text === "const")).toBe(true);
    expect(ts.some((t) => t.kind === "string" && t.text === "'hi'")).toBe(true);
    expect(ts.some((t) => t.kind === "comment")).toBe(true);

    const diffAdd = tokenizeCodeLine("+hello", "diff");
    expect(diffAdd[0]?.kind).toBe("diff-add");

    const env = tokenizeCodeLine("API_URL=https://example.com", "env");
    expect(env[0]?.kind).toBe("key");
    expect(env[2]?.kind).toBe("string");

    const css = tokenizeCodeLine("  color: #38bdf8; /* note */", "css");
    expect(css.some((t) => t.kind === "key" && t.text === "color")).toBe(true);
    expect(css.some((t) => t.kind === "number" && t.text === "#38bdf8")).toBe(true);
    expect(css.some((t) => t.kind === "comment")).toBe(true);

    const html = tokenizeCodeLine('<div class="main"></div>', "html");
    expect(html.some((t) => t.kind === "type" && t.text === "div")).toBe(true);
    expect(html.some((t) => t.kind === "key" && t.text === "class")).toBe(true);
    expect(html.some((t) => t.kind === "string" && t.text === '"main"')).toBe(true);
  });
});
