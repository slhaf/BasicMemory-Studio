import { Document, parseDocument, parse as parseYaml } from 'yaml';
import type {
  HeadingItem,
  ParsedObservation,
  ParsedRelation,
  SchemaFieldDef,
} from '../types/domain.js';

export interface FrontmatterSplit {
  hasFrontmatter: boolean;
  rawYaml: string;
  body: string;
  bodyStartLine: number;
  eol: '\n' | '\r\n';
}

export function splitFrontmatter(markdown: string): FrontmatterSplit {
  const eol: '\n' | '\r\n' = markdown.includes('\r\n') ? '\r\n' : '\n';
  const normalized = markdown.replace(/\r\n/g, '\n');

  if (!normalized.startsWith('---\n') && normalized !== '---') {
    return {
      hasFrontmatter: false,
      rawYaml: '',
      body: normalized,
      bodyStartLine: 1,
      eol,
    };
  }

  const lines = normalized.split('\n');
  let closingIdx = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i] === '---' || lines[i] === '...') {
      closingIdx = i;
      break;
    }
  }

  if (closingIdx === -1) {
    return {
      hasFrontmatter: false,
      rawYaml: '',
      body: normalized,
      bodyStartLine: 1,
      eol,
    };
  }

  const rawYaml = lines.slice(1, closingIdx).join('\n');
  const body = lines.slice(closingIdx + 1).join('\n');
  return {
    hasFrontmatter: true,
    rawYaml,
    body,
    bodyStartLine: closingIdx + 2,
    eol,
  };
}

export function parseFrontmatterObject(markdown: string): Record<string, unknown> {
  const split = splitFrontmatter(markdown);
  if (!split.hasFrontmatter || !split.rawYaml.trim()) {
    return {};
  }
  try {
    const parsed: unknown = parseYaml(split.rawYaml);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export function updateFrontmatterPreservingUnknown(
  markdown: string,
  patch: {
    set?: Record<string, unknown>;
    remove?: string[];
  },
): string {
  const split = splitFrontmatter(markdown);
  const doc: Document =
    split.hasFrontmatter && split.rawYaml.trim()
      ? parseDocument(split.rawYaml)
      : new Document({});

  if (!doc.contents) {
    doc.contents = doc.createNode({});
  }

  if (patch.remove) {
    for (const key of patch.remove) {
      doc.delete(key);
    }
  }

  if (patch.set) {
    for (const [key, value] of Object.entries(patch.set)) {
      if (value === undefined) continue;
      doc.set(key, value);
    }
  }

  const yamlStr = doc.toString({ lineWidth: 0 }).trimEnd();
  const body = split.hasFrontmatter
    ? split.body
    : split.body.startsWith('\n')
      ? split.body
      : `\n${split.body}`;

  const result = `---\n${yamlStr}\n---${body.startsWith('\n') ? body : `\n${body}`}`;
  return split.eol === '\r\n' ? result.replace(/\n/g, '\r\n') : result;
}

const EXCLUDED_CHECKBOX_RE = /^\[(?: |x|X|-|\/|>|\?|[^a-zA-Z0-9])\]\s+/;
const TIMECODE_RE = /^\[\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\]\s+/;
const CATEGORY_RE = /^\[([^\[\]()]*)\]\s+(.+)$/;
const STANDALONE_LINK_RE = /^\[[^\]]+\]\([^)]+\)$/;
const STANDALONE_WIKILINK_RE = /^\[\[[^\]]+\]\]$/;
const EXPLICIT_RELATION_RE =
  /^(?:"([^"]+)"|'([^']+)'|([a-zA-Z0-9_\u4e00-\u9fff-]+))\s+\[\[([^\]|]+)(?:\|([^\]]+))?\]\](?:\s+\(([^)]+)\))?\s*$/;

function stripInlineCodeSpans(line: string): string {
  return line.replace(/`+[^`]*`+/g, (m) => ' '.repeat(m.length));
}

function peelTrailingContext(text: string): { rest: string; context: string | null } {
  const trimmed = text.trimEnd();
  const match = /\s+\(([^()]+)\)$/.exec(trimmed);
  if (!match) {
    return { rest: trimmed, context: null };
  }
  return {
    rest: trimmed.slice(0, match.index).trimEnd(),
    context: match[1]?.trim() ?? null,
  };
}

function peelEffective(text: string): { rest: string; effective: string | null } {
  const match = /\s+@effective\(([^)]+)\)/.exec(text);
  if (!match) {
    return { rest: text, effective: null };
  }
  const rest = `${text.slice(0, match.index)}${text.slice(match.index + match[0].length)}`.trim();
  return { rest, effective: match[1]?.trim() ?? null };
}

function extractHashTags(text: string): string[] {
  const cleaned = stripInlineCodeSpans(text);
  const tags: string[] = [];
  const re = /(?:^|[\s])#([a-zA-Z0-9_\u4e00-\u9fff/-]+(?:#[a-zA-Z0-9_\u4e00-\u9fff/-]+)*)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleaned)) !== null) {
    const rawGroup = match[1];
    if (!rawGroup) continue;
    for (const part of rawGroup.split('#')) {
      const tag = part.trim();
      if (tag && !tags.includes(tag)) {
        tags.push(tag);
      }
    }
  }
  return tags;
}

export function parseObservations(markdown: string): ParsedObservation[] {
  const split = splitFrontmatter(markdown);
  const lines = split.body.split('\n');
  const observations: ParsedObservation[] = [];
  let inCodeFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const trimmed = rawLine.trim();

    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    if (trimmed.startsWith('>')) continue;

    const listMatch = /^(?:[-*+])\s+(.+)$/.exec(trimmed);
    if (!listMatch) continue;
    const itemText = listMatch[1]?.trim() ?? '';
    if (!itemText) continue;

    if (EXCLUDED_CHECKBOX_RE.test(itemText)) continue;
    if (TIMECODE_RE.test(itemText)) continue;
    if (STANDALONE_LINK_RE.test(itemText)) continue;
    if (STANDALONE_WIKILINK_RE.test(itemText)) continue;
    if (EXPLICIT_RELATION_RE.test(itemText)) continue;

    const lineNumber = split.bodyStartLine + i;
    const catMatch = CATEGORY_RE.exec(itemText);

    if (catMatch) {
      const category = catMatch[1]?.trim() || null;
      const bodyRaw = catMatch[2]?.trim() ?? '';
      const { rest: withoutContext, context } = peelTrailingContext(bodyRaw);
      const { rest: content, effective } = peelEffective(withoutContext);
      const tags = extractHashTags(content);
      observations.push({
        line: lineNumber,
        raw: rawLine,
        category,
        content,
        tags,
        effective,
        context,
      });
      continue;
    }

    const tags = extractHashTags(itemText);
    if (tags.length > 0) {
      const { rest: withoutContext, context } = peelTrailingContext(itemText);
      const { rest: content, effective } = peelEffective(withoutContext);
      observations.push({
        line: lineNumber,
        raw: rawLine,
        category: null,
        content,
        tags,
        effective,
        context,
      });
    }
  }

  return observations;
}

export function parseRelationsAndLinks(markdown: string): ParsedRelation[] {
  const split = splitFrontmatter(markdown);
  const lines = split.body.split('\n');
  const relations: ParsedRelation[] = [];
  let inCodeFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const trimmed = rawLine.trim();
    const lineNumber = split.bodyStartLine + i;

    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    const listMatch = /^(?:[-*+])\s+(.+)$/.exec(trimmed);
    if (listMatch) {
      const itemText = listMatch[1]?.trim() ?? '';
      const forceInline = itemText.endsWith('#bm:links_to');
      if (!forceInline) {
        const relMatch = EXPLICIT_RELATION_RE.exec(itemText);
        if (relMatch) {
          const relationType = (relMatch[1] ?? relMatch[2] ?? relMatch[3] ?? '').trim();
          const target = (relMatch[4] ?? '').trim();
          const alias = relMatch[5]?.trim() ?? null;
          const context = relMatch[6]?.trim() ?? null;
          if (relationType && target) {
            relations.push({
              line: lineNumber,
              raw: rawLine,
              relationType,
              target,
              alias,
              context,
              isExplicit: true,
            });
            continue;
          }
        }
      }
    }

    const cleaned = stripInlineCodeSpans(rawLine);
    const wikiRe = /(?<!\\)\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
    let match: RegExpExecArray | null;
    while ((match = wikiRe.exec(cleaned)) !== null) {
      const target = match[1]?.trim() ?? '';
      if (!target) continue;
      relations.push({
        line: lineNumber,
        raw: rawLine,
        relationType: 'links_to',
        target,
        alias: match[2]?.trim() ?? null,
        context: null,
        isExplicit: false,
      });
    }
  }

  return relations;
}

export function extractHeadings(markdown: string): HeadingItem[] {
  const split = splitFrontmatter(markdown);
  const lines = split.body.split('\n');
  const headings: HeadingItem[] = [];
  let inCodeFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const trimmed = rawLine.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    const match = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (!match) continue;
    const level = match[1]?.length ?? 1;
    const text = match[2]?.trim() ?? '';
    const slug = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-');
    headings.push({
      level,
      text,
      line: split.bodyStartLine + i,
      slug,
    });
  }

  return headings;
}

export function formatObservationLine(obs: {
  category?: string | null;
  content: string;
  tags?: string[];
  effective?: string | null;
  context?: string | null;
}): string {
  const parts: string[] = ['-'];
  if (obs.category && obs.category.trim()) {
    parts.push(`[${obs.category.trim()}]`);
  }
  parts.push(obs.content.trim());
  const cleanTags = (obs.tags ?? [])
    .map((t) => t.replace(/^#+/, '').trim())
    .filter(Boolean);
  if (cleanTags.length > 0) {
    parts.push(cleanTags.map((t) => `#${t}`).join(' '));
  }
  if (obs.effective && obs.effective.trim()) {
    parts.push(`@effective(${obs.effective.trim()})`);
  }
  if (obs.context && obs.context.trim()) {
    parts.push(`(${obs.context.trim()})`);
  }
  return parts.join(' ');
}

export function formatRelationLine(rel: {
  relationType: string;
  target: string;
  context?: string | null;
}): string {
  const cleanType = rel.relationType.trim();
  const formattedType = /\s/.test(cleanType)
    ? `"${cleanType.replace(/"/g, '\\"')}"`
    : cleanType;
  const base = `- ${formattedType} [[${rel.target.trim()}]]`;
  if (rel.context && rel.context.trim()) {
    return `${base} (${rel.context.trim()})`;
  }
  return base;
}

function insertLineUnderHeading(
  markdown: string,
  headingName: string,
  lineToInsert: string,
): string {
  const eol: '\n' | '\r\n' = markdown.includes('\r\n') ? '\r\n' : '\n';
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const headingRe = new RegExp(`^##\\s+${headingName}\\s*$`, 'i');

  let headingIdx = -1;
  let inCodeFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? '').trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (!inCodeFence && headingRe.test(trimmed)) {
      headingIdx = i;
      break;
    }
  }

  if (headingIdx === -1) {
    const trimmedEnd = normalized.trimEnd();
    const out = `${trimmedEnd}\n\n## ${headingName}\n\n${lineToInsert}\n`;
    return eol === '\r\n' ? out.replace(/\n/g, '\r\n') : out;
  }

  let insertAt = lines.length;
  for (let i = headingIdx + 1; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? '').trim();
    if (/^#{1,2}\s+/.test(trimmed)) {
      insertAt = i;
      break;
    }
  }

  while (insertAt > headingIdx + 1 && (lines[insertAt - 1] ?? '').trim() === '') {
    insertAt -= 1;
  }

  lines.splice(insertAt, 0, lineToInsert);
  const out = lines.join('\n');
  return eol === '\r\n' ? out.replace(/\n/g, '\r\n') : out;
}

export function appendObservationToMarkdown(
  markdown: string,
  obs: {
    category?: string | null;
    content: string;
    tags?: string[];
    effective?: string | null;
    context?: string | null;
  },
): string {
  return insertLineUnderHeading(markdown, 'Observations', formatObservationLine(obs));
}

export function appendRelationToMarkdown(
  markdown: string,
  rel: {
    relationType: string;
    target: string;
    context?: string | null;
  },
): string {
  return insertLineUnderHeading(markdown, 'Relations', formatRelationLine(rel));
}

export function parsePicoschema(frontmatter: Record<string, unknown>): SchemaFieldDef[] {
  const rawSchema = frontmatter['schema'];
  if (!rawSchema || typeof rawSchema !== 'object' || Array.isArray(rawSchema)) {
    return [];
  }

  const fields: SchemaFieldDef[] = [];
  for (const [rawKey, rawVal] of Object.entries(rawSchema as Record<string, unknown>)) {
    const keyMatch = /^([^?(]+)(\?)?(?:\(([^)]+)\))?$/.exec(rawKey.trim());
    const name = keyMatch?.[1]?.trim() ?? rawKey.trim();
    const optional = Boolean(keyMatch?.[2]);
    const modifierRaw = keyMatch?.[3] ?? '';
    const modifiers = modifierRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const isArray = modifiers.includes('array');
    const isEnum = modifiers.includes('enum');
    const keyDesc = modifiers.filter(
      (m) => m !== 'array' && m !== 'enum' && m !== 'object',
    );

    let type = 'string';
    let description = keyDesc.join(', ');
    let enumValues: string[] = [];

    if (Array.isArray(rawVal)) {
      enumValues = rawVal.map((v) => String(v));
      type = isEnum ? 'enum' : 'array';
    } else if (typeof rawVal === 'string') {
      const commaIdx = rawVal.indexOf(',');
      if (commaIdx !== -1) {
        type = rawVal.slice(0, commaIdx).trim() || 'string';
        const valDesc = rawVal.slice(commaIdx + 1).trim();
        description = description ? `${description} — ${valDesc}` : valDesc;
      } else {
        type = rawVal.trim() || 'string';
      }
    } else if (rawVal && typeof rawVal === 'object') {
      type = 'object';
    }

    const isRelation = /^[A-Z]/.test(type);
    fields.push({
      name,
      rawSpec: `${rawKey}: ${typeof rawVal === 'string' ? rawVal : JSON.stringify(rawVal)}`,
      type,
      required: !optional,
      isArray,
      isEnum: isEnum || enumValues.length > 0,
      isRelation,
      enumValues,
      description,
    });
  }

  return fields;
}

export function normalizeProjectRelativePath(filePath: string, project: string): string {
  const clean = filePath.replace(/^\/+/, '');
  const prefix = `${project}/`;
  if (clean.startsWith(prefix)) {
    return clean.slice(prefix.length);
  }
  return clean;
}

export function buildMemoryUrl(permalinkOrPath: string): string {
  const clean = permalinkOrPath.replace(/^memory:\/\//, '').replace(/^\/+/, '');
  return `memory://${clean}`;
}
