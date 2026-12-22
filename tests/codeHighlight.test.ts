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
  });
});
