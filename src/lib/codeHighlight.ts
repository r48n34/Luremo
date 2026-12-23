export type CodeTokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "type"
  | "key"
  | "diff-add"
  | "diff-del"
  | "diff-hunk";

export interface CodeToken {
  kind: CodeTokenKind;
  text: string;
}

const JS_KEYWORDS = new Set([
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "get",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "of",
  "package",
  "private",
  "protected",
  "public",
  "readonly",
  "return",
  "set",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

const RUST_KEYWORDS = new Set([
  "as",
  "async",
  "await",
  "break",
  "const",
  "continue",
  "crate",
  "dyn",
  "else",
  "enum",
  "extern",
  "false",
  "fn",
  "for",
  "if",
  "impl",
  "in",
  "let",
  "loop",
  "match",
  "mod",
  "move",
  "mut",
  "pub",
  "ref",
  "return",
  "self",
  "Self",
  "static",
  "struct",
  "super",
  "trait",
  "true",
  "type",
  "unsafe",
  "use",
  "where",
  "while",
]);

const PY_KEYWORDS = new Set([
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "False",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "None",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "True",
  "try",
  "while",
  "with",
  "yield",
]);

const GO_KEYWORDS = new Set([
  "break",
  "case",
  "chan",
  "const",
  "continue",
  "default",
  "defer",
  "else",
  "false",
  "fallthrough",
  "for",
  "func",
  "go",
  "goto",
  "if",
  "import",
  "interface",
  "map",
  "nil",
  "package",
  "range",
  "return",
  "select",
  "struct",
  "switch",
  "true",
  "type",
  "var",
]);

const SH_KEYWORDS = new Set([
  "case",
  "do",
  "done",
  "elif",
  "else",
  "esac",
  "export",
  "fi",
  "for",
  "function",
  "if",
  "in",
  "local",
  "return",
  "set",
  "then",
  "unset",
  "while",
  "true",
  "false",
]);

const SQL_KEYWORDS = new Set([
  "SELECT",
  "FROM",
  "WHERE",
  "INSERT",
  "INTO",
  "VALUES",
  "UPDATE",
  "SET",
  "DELETE",
  "CREATE",
  "TABLE",
  "ALTER",
  "DROP",
  "JOIN",
  "LEFT",
  "RIGHT",
  "INNER",
  "ON",
  "AND",
  "OR",
  "NOT",
  "NULL",
  "AS",
  "ORDER",
  "BY",
  "GROUP",
  "HAVING",
  "LIMIT",
  "DISTINCT",
  "TRUE",
  "FALSE",
  "INDEX",
  "PRIMARY",
  "KEY",
]);

function keywordSetFor(lang: string): Set<string> | null {
  switch (lang) {
    case "ts":
    case "tsx":
    case "js":
    case "jsx":
      return JS_KEYWORDS;
    case "rs":
      return RUST_KEYWORDS;
    case "py":
      return PY_KEYWORDS;
    case "go":
      return GO_KEYWORDS;
    case "sh":
      return SH_KEYWORDS;
    case "sql":
      return SQL_KEYWORDS;
    default:
      return null;
  }
}

function tokenizeDiffLine(line: string): CodeToken[] {
  if (line.startsWith("@@")) return [{ kind: "diff-hunk", text: line }];
  if (line.startsWith("+++") || line.startsWith("---")) return [{ kind: "key", text: line }];
  if (line.startsWith("+")) return [{ kind: "diff-add", text: line }];
  if (line.startsWith("-")) return [{ kind: "diff-del", text: line }];
  return [{ kind: "plain", text: line }];
}

function tokenizeEnvLine(line: string): CodeToken[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith("#")) return [{ kind: "comment", text: line }];
  const eq = line.indexOf("=");
  if (eq <= 0) return [{ kind: "plain", text: line }];
  return [
    { kind: "key", text: line.slice(0, eq) },
    { kind: "plain", text: "=" },
    { kind: "string", text: line.slice(eq + 1) },
  ];
}

function tokenizeKvLine(line: string, lang: string): CodeToken[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith("#")) return [{ kind: "comment", text: line }];
  const re =
    lang === "toml" ? /^(\s*)([A-Za-z0-9_.-]+)(\s*=)(.*)$/ : /^(\s*)(-?\s*[A-Za-z0-9_.-]+)(:)(.*)$/;
  const m = line.match(re);
  if (m) {
    const out: CodeToken[] = [];
    if (m[1]) out.push({ kind: "plain", text: m[1] });
    out.push({ kind: "key", text: m[2] });
    out.push({ kind: "plain", text: m[3] });
    if (m[4]) out.push(...tokenizeGenericLine(m[4], null, false));
    return out;
  }
  if (lang === "toml" && trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return [{ kind: "type", text: line }];
  }
  return tokenizeGenericLine(line, null, false);
}

function tokenizeCssLine(line: string): CodeToken[] {
  const out: CodeToken[] = [];
  let i = 0;
  let plainStart = 0;
  const flush = (end: number) => {
    if (end > plainStart) out.push({ kind: "plain", text: line.slice(plainStart, end) });
  };
  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1];
    if (ch === "/" && next === "*") {
      flush(i);
      const end = line.indexOf("*/", i + 2);
      const stop = end === -1 ? line.length : end + 2;
      out.push({ kind: "comment", text: line.slice(i, stop) });
      i = stop;
      plainStart = i;
      continue;
    }
    if (ch === '"' || ch === "'") {
      flush(i);
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\" && j + 1 < line.length) {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      out.push({ kind: "string", text: line.slice(i, j) });
      i = j;
      plainStart = i;
      continue;
    }
    if (ch === "@") {
      flush(i);
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_-]/.test(line[j])) j += 1;
      out.push({ kind: "keyword", text: line.slice(i, j) });
      i = j;
      plainStart = i;
      continue;
    }
    if (/[a-zA-Z-]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_-]/.test(line[j])) j += 1;
      if (
        line[j] === ":" &&
        (i === 0 || /^\s+$/.test(line.slice(0, i)) || /[;{\s]/.test(line[i - 1]))
      ) {
        flush(i);
        out.push({ kind: "key", text: line.slice(i, j) });
        i = j;
        plainStart = i;
        continue;
      }
      i = j;
      continue;
    }
    if (ch === "#") {
      const m = line.slice(i + 1).match(/^[0-9A-Fa-f]{3,8}/);
      if (m) {
        flush(i);
        out.push({ kind: "number", text: `#${m[0]}` });
        i += 1 + m[0].length;
        plainStart = i;
        continue;
      }
    }
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_-]/.test(line[i - 1]))) {
      flush(i);
      let j = i + 1;
      while (j < line.length && /[0-9.%a-zA-Z]/.test(line[j])) j += 1;
      out.push({ kind: "number", text: line.slice(i, j) });
      i = j;
      plainStart = i;
      continue;
    }
    i += 1;
  }
  flush(line.length);
  return out;
}

function tokenizeHtmlLine(line: string): CodeToken[] {
  const out: CodeToken[] = [];
  let i = 0;
  let plainStart = 0;
  const flush = (end: number) => {
    if (end > plainStart) out.push({ kind: "plain", text: line.slice(plainStart, end) });
  };
  while (i < line.length) {
    if (line.startsWith("<!--", i)) {
      flush(i);
      const end = line.indexOf("-->", i + 4);
      const stop = end === -1 ? line.length : end + 3;
      out.push({ kind: "comment", text: line.slice(i, stop) });
      i = stop;
      plainStart = i;
      continue;
    }
    if (line[i] === "<") {
      flush(i);
      let j = i + 1;
      if (line[j] === "/" || line[j] === "!") j += 1;
      const nameStart = j;
      while (j < line.length && /[A-Za-z0-9_.:-]/.test(line[j])) j += 1;
      if (j > nameStart) {
        out.push({ kind: "plain", text: line.slice(i, nameStart) });
        out.push({ kind: "type", text: line.slice(nameStart, j) });
        i = j;
        plainStart = i;
        while (i < line.length && line[i] !== ">") {
          const ch = line[i];
          if (ch === '"' || ch === "'") {
            flush(i);
            let k = i + 1;
            while (k < line.length && line[k] !== ch) k += 1;
            if (k < line.length) k += 1;
            out.push({ kind: "string", text: line.slice(i, k) });
            i = k;
            plainStart = i;
            continue;
          }
          if (/[A-Za-z_:]/.test(ch)) {
            let k = i + 1;
            while (k < line.length && /[A-Za-z0-9_.:-]/.test(line[k])) k += 1;
            if (line[k] === "=") {
              flush(i);
              out.push({ kind: "key", text: line.slice(i, k) });
              i = k;
              plainStart = i;
              continue;
            }
            i = k;
            continue;
          }
          i += 1;
        }
        continue;
      }
    }
    i += 1;
  }
  flush(line.length);
  return out;
}

function tokenizeGenericLine(
  line: string,
  keywords: Set<string> | null,
  isSql: boolean,
  hashComments = false,
  slashComments = true,
  isJson = false,
): CodeToken[] {
  if (!line) return [];
  const out: CodeToken[] = [];
  let i = 0;
  let plainStart = 0;

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      out.push({ kind: "plain", text: line.slice(plainStart, end) });
    }
  };

  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1];

    // Comments
    if (slashComments && ch === "/" && next === "/") {
      flushPlain(i);
      out.push({ kind: "comment", text: line.slice(i) });
      return out;
    }
    if (slashComments && ch === "/" && next === "*") {
      flushPlain(i);
      const end = line.indexOf("*/", i + 2);
      const stop = end === -1 ? line.length : end + 2;
      out.push({ kind: "comment", text: line.slice(i, stop) });
      i = stop;
      plainStart = i;
      continue;
    }
    if (hashComments && ch === "#") {
      flushPlain(i);
      out.push({ kind: "comment", text: line.slice(i) });
      return out;
    }
    if (isSql && ch === "-" && next === "-") {
      flushPlain(i);
      out.push({ kind: "comment", text: line.slice(i) });
      return out;
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === "`") {
      flushPlain(i);
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\" && j + 1 < line.length) {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      const literal = line.slice(i, j);
      if (isJson && ch === '"' && line.slice(j).trimStart().startsWith(":")) {
        out.push({ kind: "key", text: literal });
      } else {
        out.push({ kind: "string", text: literal });
      }
      i = j;
      plainStart = i;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_]/.test(line[i - 1]))) {
      flushPlain(i);
      let j = i + 1;
      while (j < line.length && /[0-9a-fA-FxXoObB._]/.test(line[j])) j += 1;
      out.push({ kind: "number", text: line.slice(i, j) });
      i = j;
      plainStart = i;
      continue;
    }

    // Identifiers / keywords / types
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_]/.test(line[j])) j += 1;
      const word = line.slice(i, j);
      const hitKw = keywords && (isSql ? keywords.has(word.toUpperCase()) : keywords.has(word));
      if (hitKw || (isJson && (word === "true" || word === "false" || word === "null"))) {
        flushPlain(i);
        out.push({ kind: "keyword", text: word });
        plainStart = j;
      } else if (!isJson && !isSql && /^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
        flushPlain(i);
        out.push({ kind: "type", text: word });
        plainStart = j;
      }
      i = j;
      continue;
    }

    i += 1;
  }

  flushPlain(line.length);
  return out;
}

/**
 * Lossless line tokenizer for lightweight read-only code previews.
 * Invariant: tokens.map(t => t.text).join("") === line exactly.
 */
export function tokenizeCodeLine(line: string, language: string): CodeToken[] {
  if (!line) return [];
  const lang = language.toLowerCase();
  if (lang === "plain" || lang === "md") return [{ kind: "plain", text: line }];
  if (lang === "diff") return tokenizeDiffLine(line);
  if (lang === "env") return tokenizeEnvLine(line);
  if (lang === "yaml" || lang === "toml") return tokenizeKvLine(line, lang);
  if (lang === "css") return tokenizeCssLine(line);
  if (lang === "html") return tokenizeHtmlLine(line);

  const keywords = keywordSetFor(lang);
  const isSql = lang === "sql";
  const hashComments = lang === "py" || lang === "sh";
  const slashComments = !hashComments && !isSql;
  const isJson = lang === "json";
  return tokenizeGenericLine(line, keywords, isSql, hashComments, slashComments, isJson);
}
