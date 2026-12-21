// Return the text range to replace. Leave normal Enter behavior to the editor.
export function listEdit(text: string, cursor: number, toggle: boolean) {
  const start = cursor <= 0 ? 0 : text.lastIndexOf("\n", cursor - 1) + 1;
  const end = text.indexOf("\n", cursor);
  const line = text.slice(start, end < 0 ? undefined : end);
  const match = /^(\s*)([-+*]|(\d{1,9})[.)])([ \t]+)(?:\[([ xX])\]([ \t]+|$))?/.exec(line);
  if (!match) return null;

  const [prefix, indent, marker, number, gap, checked, space] = match;
  if (!toggle && cursor !== start + line.length) return null;
  // Do not continue examples inside Markdown code fences.
  let fence = "";
  for (const row of text.slice(0, start).split("\n")) {
    const run = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(row);
    if (!run) continue;
    if (!fence) fence = run[1];
    else if (run[1].startsWith(fence) && !run[2].trim()) fence = "";
  }
  if (fence) return null;

  if (toggle) {
    if (checked === undefined) return null;
    const index = start + prefix.indexOf("[") + 1;
    return { start: index, end: index + 1, insert: checked === " " ? "x" : " " };
  }
  if (!line.slice(prefix.length).trim()) return { start, end: cursor, insert: "" };

  const next = number ? String(Number(number) + 1) + marker.at(-1) : marker;
  const task = checked === undefined ? "" : "[ ]" + space;
  return { start: cursor, end: cursor, insert: "\n" + indent + next + gap + task };
}
