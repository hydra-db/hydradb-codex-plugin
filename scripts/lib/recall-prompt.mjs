import { normalizeText, redactSecrets, unwrapAppKnowledgeEnvelope } from "./sanitize.mjs";

const compactCredentialAliases = new Set(
  ["", "access", "refresh", "auth", "authentication", "bearer", "id", "session", "api", "client", "service", "user", "app", "oauth", "db", "database"]
    .flatMap((prefix) => ["password", "token", "secret", "apikey", "authorization", "cookie", "privatekey"]
      .flatMap((suffix) => [prefix + suffix, prefix + suffix + "value", prefix + suffix + "header"]))
);

export function isCredentialKey(key) {
  const parts = key
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (parts.length > 1 && ["value", "header"].includes(parts.at(-1))) parts.pop();
  return compactCredentialAliases.has(parts.at(-1)) ||
    /^(?:password|passwd|pwd|secret|token|cookie|authorization|apikey|privatekey|credentials?)$/.test(parts.at(-1)) ||
    /(?:^|_)(?:api|access|private|secret)_key$/.test(parts.join("_"));
}

export function tableCredentials(records) {
  const values = new Set();
  const collect = (value, credential = false) => {
    if (value && typeof value === "object") {
      for (const [name, entry] of Object.entries(value)) collect(entry, credential || isCredentialKey(name));
    } else if (credential && value != null && String(value).trim()) {
      values.add(String(value).trim());
    }
  };
  if (Array.isArray(records)) collect(records);
  return values;
}

function cells(line) {
  const parts = [];
  let start = 0;
  for (const match of line.matchAll(/(?<!\\)(?:\\\\)*\|/g)) {
    const pipe = match.index + match[0].length - 1;
    parts.push(line.slice(start, pipe));
    start = pipe + 1;
  }
  parts.push(line.slice(start));
  if (parts.length === 1) return { parts, offset: 0, count: 0 };
  const offset = parts[0].trim() ? 0 : 1;
  const count = parts.length - offset - (parts.at(-1).trim() ? 0 : 1);
  return { parts, offset, count };
}

const cellText = (cell) => cell.replace(/\\([\\|_*`])/g, "$1").trim();
const BLOCK_START = /^ {0,3}(?:#{1,6}(?:\s|$)|>|```|~~~|<|(?:[-+*]|\d{1,9}[.)])\s)/;
const THEMATIC_BREAK = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const isTableRow = (line) => line.trim() && !BLOCK_START.test(line) && !THEMATIC_BREAK.test(line);

function redactTables(text, values) {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length - 1; i++) {
    const divider = cells(lines[i + 1]);
    if (!divider.count || !divider.parts.slice(divider.offset, divider.offset + divider.count)
      .every((cell) => /^\s*:?-+:?\s*$/.test(cell))) continue;
    const header = cells(lines[i]);
    if (!header.count && divider.count === 1 && isTableRow(lines[i])) header.count = 1;
    if (header.count !== divider.count) continue;

    const unsafe = new Set();
    for (let col = 0; col < header.count; col++) {
      const name = cellText(header.parts[header.offset + col]).replace(/[*`]/g, "").replace(/\s*\([^()]*\)\s*$/, "");
      if (isCredentialKey(name)) unsafe.add(col);
    }
    let end = i + 2;
    const rows = [];
    for (; end < lines.length; end++) {
      if (!isTableRow(lines[end])) break;
      const row = cells(lines[end]);
      if (!row.count && header.count === 1) row.count = 1;
      if (!row.count) break;
      rows.push(row);
      for (let col = 0; col < row.count; col++) {
        const value = cellText(row.parts[row.offset + col]);
        if (values.has(value) || values.has(value.replace(/^[`*_]+|[`*_]+$/g, ""))) unsafe.add(col);
      }
    }
    if (unsafe.size) {
      for (const [n, row] of rows.entries()) {
        if (row.count > header.count) {
          lines[i + 2 + n] = "| [REDACTED: ambiguous credential row] |";
          continue;
        }
        for (const col of unsafe) if (col < row.count) row.parts[row.offset + col] = " [REDACTED] ";
        lines[i + 2 + n] = row.parts.join("|");
      }
    }
    i = end - 1;
  }
  return lines.join("\n");
}

export function redactRecallText(text, values = new Set()) {
  const withoutKeys = normalizeText(text)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED:private-key]")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(\n*)$/, "[REDACTED:private-key]$1")
    .replace(/^(?:[A-Za-z0-9+/=]+\n)*-----END [A-Z ]*PRIVATE KEY-----/gm, "[REDACTED:private-key]");
  let safe = redactTables(withoutKeys, values);
  const strings = [...values].filter((value) => value.length >= 4 || /^(?:true|false|[-+]?\d+(?:\.\d+)?)$/i.test(value));
  if (strings.length) {
    const alternatives = strings.sort((a, b) => b.length - a.length)
      .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    safe = safe.replace(new RegExp(`(?<![\\w])(?:${alternatives})(?![\\w])`, "g"), "[REDACTED:credential-table-value]");
  }
  return redactSecrets(safe);
}

const EMPTY_PROMPT = /^(?:# Instructions\n\nThis is the response markdown for the query: [^\n]*\n\n)?No results found for this query\.$/;
const RESULT_START = /^### (R?)(\d+)\. [^\n]+\n((?:- \*\*[^\n]*\n)+)/gm;
const SECTION_START = /^## [^\n]+\n\n(?:Facts from the knowledge graph|Dated facts relevant to this query|Answers from searching the connected|Counts and lists of the collection|The graph queries the search ran|What the knowledge graph records|The documents the results above came from)/gm;
const SOURCES_START = /^## Sources\n\nThe documents the results above came from, each listed once\.\n\n/gm;

function resultBoundaries(text, chunks, originals) {
  const candidates = [...text.matchAll(RESULT_START)].flatMap((match) => {
    const [, linked, number, metadata] = match;
    if (linked ? !/^- \*\*(?:Linked from|Collection|Type|Category|Id):/.test(metadata)
      : !/^- \*\*Relevance:\*\* \d/.test(metadata)) return [];
    const rank = Number(number);
    const chunk = chunks[rank - 1];
    const id = /(?:^- | · )\*\*Id:\*\* ([^\n]+?)(?: · |\n)/m.exec(metadata)?.[1];
    return id && chunk && [chunk.source_id, chunk.id, chunk.chunk_uuid, chunk.chunk_id].includes(id)
      ? [{ start: match.index, rank, result: true, metadataEnd: match.index + match[0].length }]
      : [];
  });
  return candidates.every(({ rank, metadataEnd }, index) => {
    if (rank !== index + 1) return false;
    const next = candidates[index + 1]?.start;
    const original = originals[rank - 1];
    if (next == null || !original) return true;
    const position = text.indexOf(original, metadataEnd);
    return position === -1 || position + original.length <= next;
  }) ? candidates : [];
}

function unwrapWorkspaceFile(line) {
  try {
    const { id, url } = JSON.parse(line);
    if (typeof id === "string" && id.startsWith("claude-file:") &&
      typeof url === "string" && url.startsWith("hydradb://workspace/")) return unwrapAppKnowledgeEnvelope(line);
  } catch {
    return line;
  }
  return line;
}

function corroboratedSources(text, ids, after) {
  const candidate = [...text.matchAll(SOURCES_START)].at(-1);
  if (!candidate || candidate.index < after) return "";
  let fence = "";
  for (const [, run, info] of text.slice(0, candidate.index).matchAll(/^ {0,3}(`{3,}|~{3,})([^\n]*)$/gm)) {
    if (!fence) fence = run;
    else if (run[0] === fence[0] && run.length >= fence.length && !info.trim()) fence = "";
  }
  if (fence) return "";
  const list = text.slice(candidate.index + candidate[0].length).trim().split("\n").filter((line) => line.trim());
  const seen = new Set();
  return list.length && list.every((line, index) => {
    const match = /^(\d+)\. \*\*.+\*\* \([^\n)]*\bid: ([^\n)]+)\)(?:[ \t]+.*)?$/.exec(line);
    if (!match || Number(match[1]) !== index + 1 || !ids.has(match[2]) || seen.has(match[2])) return false;
    seen.add(match[2]);
    return true;
  }) ? text.slice(candidate.index) : "";
}

export function normalizeServerPrompt(value, chunks, originals, credentials) {
  if (typeof value !== "string") return [];
  const text = normalizeText(value).trim()
    .replace(/^(# Instructions\n\nThis is the response markdown for the query: [^\n]{400})[^\n]+/, "$1...");
  if (!text || (!chunks.length && EMPTY_PROMPT.test(text))) return [];

  const results = resultBoundaries(text, chunks, originals);
  const ids = new Set(chunks.flatMap((chunk) => [chunk?.source_id, chunk?.id]));
  const starts = [...new Set([0, ...results.map(({ start }) => start)])];
  const parts = [];
  const safe = (part) => redactRecallText(part.replace(/^\{.*"hydradb:\/\/workspace\/.*\}$/gm, unwrapWorkspaceFile), credentials);
  for (const [i, start] of starts.entries()) {
    const end = starts[i + 1] ?? text.length;
    const result = results.find((entry) => entry.start === start);
    const original = result && originals[result.rank - 1];
    const raw = text.slice(start, end);
    const body = safe(raw);
    const contentAt = original ? raw.indexOf(original, result.metadataEnd - start) : -1;
    const originalSafe = contentAt === -1 ? "" : safe(original);
    const marker = "\n**Original content:**\n";
    const markerAt = body.indexOf(marker);
    const originalAt = originalSafe ? body.indexOf(originalSafe, markerAt < 0 ? body.indexOf("\n") + 1 : markerAt + marker.length) : -1;
    // Section headings can also occur in stored Markdown. Do not split anything
    // inside a verified result except the server suffix after its original body.
    const originalEnd = originalAt + originalSafe.length;
    let suffix = !chunks.length || (!result && results.length) ? 0
      : originalAt !== -1 && i === starts.length - 1 && !/^\s*\*\*Enriched content:\*\*/.test(body.slice(originalEnd))
        ? originalEnd : body.length;
    if (result && i === starts.length - 1 && suffix === body.length) {
      const source = corroboratedSources(raw, ids, contentAt === -1 ? result.metadataEnd - start : contentAt + original.length);
      const safeSource = source && safe(source);
      if (safeSource && body.endsWith(safeSource)) suffix -= safeSource.length;
    }
    if (suffix === body.length) {
      parts.push({ text: body, rank: result?.rank ?? 0, result: !!result });
      continue;
    }
    const prefix = body.slice(0, suffix);
    const sections = body.slice(suffix);
    const offsets = [...sections.matchAll(SECTION_START)].map((match) => match.index);
    if (offsets[0] !== 0 || result) offsets.unshift(0);
    const [first, ...rest] = offsets.map((offset, n) => sections.slice(offset, offsets[n + 1]));
    const joined = prefix + first;
    if (joined) parts.push({ text: joined, rank: result?.rank ?? 0, result: !!result });
    for (const part of rest) parts.push({ text: part, rank: /^## Sources\n/.test(part) ? Infinity : 0 });
  }
  return parts;
}
