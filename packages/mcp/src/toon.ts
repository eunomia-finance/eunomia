// The seller's read tools answer in TOON, an indented text form of JSON built for language
// models. This reads the part of it those answers use: objects, lists of objects ("- "),
// tables ("name[3]{a,b}:" followed by rows) and inline lists ("name[2]: a,b").
//
// Every value comes back as text. A price that went through a number would be a price that
// was rounded by somebody's float, so nothing here guesses a type.

export type Toon = string | Toon[] | { [key: string]: Toon };

const KEY = /^([A-Za-z0-9_.$-]+)(?:\[(\d+)\])?(?:\{([^}]*)\})?:(?: (.*))?$/;

const indentOf = (line: string): number => line.length - line.trimStart().length;

/** One value as written: quoted text is JSON, anything else is itself. */
function scalar(raw: string): string {
  const text = raw.trim();
  if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === "string") return parsed;
    } catch {
      // not valid JSON after all: keep what was written
    }
  }
  return text;
}

/** A row of comma-separated cells, a comma inside quotes belonging to its cell. */
export function splitRow(row: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (quoted && ch === "\\" && i + 1 < row.length) {
      cell += ch + row[++i];
    } else if (ch === '"') {
      quoted = !quoted;
      cell += ch;
    } else if (ch === "," && !quoted) {
      cells.push(scalar(cell));
      cell = "";
    } else {
      cell += ch;
    }
  }
  cells.push(scalar(cell));
  return cells;
}

/** The lines at `from` that sit deeper than `indent`, i.e. the body of what opened there. */
function bodyEnd(lines: string[], from: number, indent: number): number {
  let i = from;
  while (i < lines.length && indentOf(lines[i]) > indent) i++;
  return i;
}

function parseObject(lines: string[], from: number, to: number, indent: number): { [key: string]: Toon } {
  const out: { [key: string]: Toon } = {};
  let i = from;
  while (i < to) {
    const line = lines[i];
    if (indentOf(line) !== indent) {
      i++; // a line this reader has no place for: skip it rather than misfile it
      continue;
    }
    const m = KEY.exec(line.trim());
    if (!m) {
      i++;
      continue;
    }
    const [, key, count, fields, inline] = m;
    const end = bodyEnd(lines, i + 1, indent);
    if (fields !== undefined) {
      const names = fields.split(",").map((f) => f.trim());
      out[key] = lines.slice(i + 1, end).map((row) => {
        const cells = splitRow(row.trim());
        return Object.fromEntries(names.map((n, k) => [n, cells[k] ?? ""]));
      });
    } else if (count !== undefined && inline !== undefined) {
      out[key] = inline.trim() === "" ? [] : splitRow(inline);
    } else if (count !== undefined) {
      out[key] = parseList(lines, i + 1, end);
    } else if (inline !== undefined) {
      out[key] = scalar(inline);
    } else {
      const inner = i + 1 < end ? indentOf(lines[i + 1]) : indent + 2;
      out[key] = parseObject(lines, i + 1, end, inner);
    }
    i = end;
  }
  return out;
}

/** A list written one "- " per item. An item is an object whose first field shares the
 *  dash's line, or a single value. */
function parseList(lines: string[], from: number, to: number): Toon[] {
  const items: Toon[] = [];
  let i = from;
  while (i < to) {
    const line = lines[i];
    const dash = indentOf(line);
    if (!line.trimStart().startsWith("- ")) {
      i++;
      continue;
    }
    const end = bodyEnd(lines, i + 1, dash);
    const first = line.trimStart().slice(2);
    if (KEY.test(first.trim())) {
      // The first field starts two columns in from the dash, where the rest of the item is.
      const item = [" ".repeat(dash + 2) + first, ...lines.slice(i + 1, end)];
      items.push(parseObject(item, 0, item.length, dash + 2));
    } else {
      items.push(scalar(first));
    }
    i = end;
  }
  return items;
}

/** A TOON document as nested text. Unreadable lines are left out, never guessed at. */
export function parseToon(text: string): { [key: string]: Toon } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  return parseObject(lines, 0, lines.length, 0);
}

/** Field access that never throws: the text at `key`, or null when it is absent or not text. */
export const textAt = (o: Toon | undefined, key: string): string | null => {
  if (!o || typeof o === "string" || Array.isArray(o)) return null;
  const v = o[key];
  return typeof v === "string" ? v : null;
};

export const listAt = (o: Toon | undefined, key: string): Toon[] => {
  if (!o || typeof o === "string" || Array.isArray(o)) return [];
  const v = o[key];
  return Array.isArray(v) ? v : [];
};
