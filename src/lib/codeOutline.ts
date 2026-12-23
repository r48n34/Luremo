export type OutlineKind =
  | "function"
  | "class"
  | "type"
  | "interface"
  | "struct"
  | "enum"
  | "trait"
  | "impl"
  | "heading"
  | "section"
  | "const";

export interface OutlineSymbol {
  name: string;
  kind: OutlineKind;
  line: number;
}

const MAX_OUTLINE_SYMBOLS = 400;

/**
 * Lightweight regex-based outline extractor for read-only code previews.
 */
export function extractCodeOutline(content: string, language: string): OutlineSymbol[] {
  if (!content) return [];
  const lang = language.toLowerCase();
  const lines = content.split(/\r?\n/);
  const symbols: OutlineSymbol[] = [];

  const push = (name: string, kind: OutlineKind, line: number) => {
    const clean = name.trim();
    if (!clean || symbols.length >= MAX_OUTLINE_SYMBOLS) return;
    symbols.push({ name: clean, kind, line });
  };

  for (let i = 0; i < lines.length; i += 1) {
    if (symbols.length >= MAX_OUTLINE_SYMBOLS) break;
    const raw = lines[i];
    const lineNum = i + 1;
    const trimmed = raw.trim();
    if (!trimmed) continue;

    if (lang === "md") {
      const m = raw.match(/^(#{1,4})\s+(.+?)\s*#*$/);
      if (m) push(m[2], "heading", lineNum);
      continue;
    }

    if (lang === "toml") {
      const m = trimmed.match(/^\[{1,2}\s*([^\]]+?)\s*\]{1,2}$/);
      if (m) push(m[1], "section", lineNum);
      continue;
    }

    if (lang === "rs") {
      const mFn = trimmed.match(
        /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/,
      );
      if (mFn) {
        push(mFn[1], "function", lineNum);
        continue;
      }
      const mStruct = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (mStruct) {
        push(mStruct[1], "struct", lineNum);
        continue;
      }
      const mEnum = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (mEnum) {
        push(mEnum[1], "enum", lineNum);
        continue;
      }
      const mTrait = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (mTrait) {
        push(mTrait[1], "trait", lineNum);
        continue;
      }
      const mImpl = trimmed.match(/^impl(?:<[^>]*>)?\s+([A-Za-z_][A-Za-z0-9_:<>,\s]*?)\s*\{/);
      if (mImpl) {
        push(mImpl[1], "impl", lineNum);
        continue;
      }
      continue;
    }

    if (lang === "py") {
      const mFn = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (mFn) {
        push(mFn[1], "function", lineNum);
        continue;
      }
      const mCls = trimmed.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (mCls) push(mCls[1], "class", lineNum);
      continue;
    }

    if (lang === "go") {
      const mFn = trimmed.match(/^func\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (mFn) {
        push(mFn[1], "function", lineNum);
        continue;
      }
      const mType = trimmed.match(/^type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(struct|interface)/);
      if (mType) push(mType[1], mType[2] === "interface" ? "interface" : "struct", lineNum);
      continue;
    }

    if (lang === "ts" || lang === "tsx" || lang === "js" || lang === "jsx") {
      const mFn = trimmed.match(
        /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
      );
      if (mFn) {
        push(mFn[1], "function", lineNum);
        continue;
      }
      const mCls = trimmed.match(
        /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
      );
      if (mCls) {
        push(mCls[1], "class", lineNum);
        continue;
      }
      const mIface = trimmed.match(/^(?:export\s+)?interface\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
      if (mIface) {
        push(mIface[1], "interface", lineNum);
        continue;
      }
      const mType = trimmed.match(/^(?:export\s+)?type\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/);
      if (mType) {
        push(mType[1], "type", lineNum);
        continue;
      }
      const mEnum = trimmed.match(/^(?:export\s+)?enum\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
      if (mEnum) {
        push(mEnum[1], "enum", lineNum);
        continue;
      }
      const mConstFn = trimmed.match(
        /^(?:export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/,
      );
      if (mConstFn) {
        push(mConstFn[1], "function", lineNum);
        continue;
      }
      const mExportConst = trimmed.match(/^export\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/);
      if (mExportConst) {
        push(mExportConst[1], "const", lineNum);
      }
    }
  }

  return symbols;
}
