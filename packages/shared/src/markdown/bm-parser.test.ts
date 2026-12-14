import { describe, expect, it } from 'vitest';
import {
  appendObservationToMarkdown,
  appendRelationToMarkdown,
  extractHeadings,
  normalizeProjectRelativePath,
  parseFrontmatterObject,
  parseObservations,
  parsePicoschema,
  parseRelationsAndLinks,
  updateFrontmatterPreservingUnknown,
} from './bm-parser.js';

describe('Basic Memory Markdown & Frontmatter parser', () => {
  const sampleNote = `---
title: Auth Architecture
type: decision
tags:
  - security
  - backend
# keep this user comment
custom_nested:
  owner: alice
  priority: 2
---

# Auth Architecture

See also [[Session Store]] and inline \`[[Ignored Code Link]]\`.

## Observations

- [decision] Use AES-256-GCM for secret storage #crypto #security @effective(2026-12-01) (local host only)
- [ ] Unchecked task should be ignored
- [x] Checked task should be ignored
- [00:01:23] Transcript timestamp ignored
> - [callout] Blockquote callout ignored
- Plain note with #standalone-tag (trailing note)

\`\`\`markdown
- [fake] Inside code fence must be ignored
- relates_to [[Fake Target]]
\`\`\`

## Relations

- implements [[Secret Manager]] (core module)
- "depends on" [[Master Key File]]
- [[Standalone Inline Link]]
`;

  it('preserves unknown frontmatter keys and comments when updating', () => {
    const updated = updateFrontmatterPreservingUnknown(sampleNote, {
      set: { title: 'Auth Architecture v2', tags: ['security', 'auth'] },
    });

    expect(updated).toContain('# keep this user comment');
    expect(updated).toContain('custom_nested:');
    expect(updated).toContain('owner: alice');
    expect(updated).toContain('priority: 2');
    expect(updated).toContain('title: Auth Architecture v2');
    expect(updated).toContain('## Observations');

    const parsed = parseFrontmatterObject(updated);
    expect(parsed['title']).toBe('Auth Architecture v2');
    expect(parsed['custom_nested']).toEqual({ owner: 'alice', priority: 2 });
  });

  it('parses observations matching Basic Memory exclusions', () => {
    const observations = parseObservations(sampleNote);
    expect(observations).toHaveLength(2);

    expect(observations[0]).toMatchObject({
      category: 'decision',
      tags: ['crypto', 'security'],
      effective: '2026-12-01',
      context: 'local host only',
    });
    expect(observations[0]?.content).toContain('Use AES-256-GCM');

    expect(observations[1]).toMatchObject({
      category: null,
      tags: ['standalone-tag'],
      context: 'trailing note',
    });
  });

  it('parses explicit quoted/unquoted relations and inline wikilinks while ignoring code spans', () => {
    const relations = parseRelationsAndLinks(sampleNote);
    expect(relations.map((r) => [r.relationType, r.target, r.isExplicit])).toEqual([
      ['links_to', 'Session Store', false],
      ['implements', 'Secret Manager', true],
      ['depends on', 'Master Key File', true],
      ['links_to', 'Standalone Inline Link', false],
    ]);
    expect(relations[1]?.context).toBe('core module');
  });

  it('appends observations and multi-word relations under existing sections without clobbering content', () => {
    const withObs = appendObservationToMarkdown(sampleNote, {
      category: 'tradeoff',
      content: 'Local keyfile avoids external KMS dependency',
      tags: ['ops'],
      context: 'self-hosted',
    });
    expect(withObs).toContain(
      '- [tradeoff] Local keyfile avoids external KMS dependency #ops (self-hosted)',
    );
    expect(withObs).toContain('custom_nested:');

    const withRel = appendRelationToMarkdown(withObs, {
      relationType: 'supersedes decision',
      target: 'Legacy Env Auth',
      context: 'v1 migration',
    });
    expect(withRel).toContain(
      '- "supersedes decision" [[Legacy Env Auth]] (v1 migration)',
    );
  });

  it('parses Picoschema field specifications accurately', () => {
    const fields = parsePicoschema({
      schema: {
        decision: 'string, What was decided',
        'status?(enum, current state)': ['active', 'done'],
        'steps?(array)': 'string, Ordered steps',
        'parent_task?': 'Task, Parent relation',
      },
    });

    expect(fields).toHaveLength(4);
    expect(fields[0]).toMatchObject({
      name: 'decision',
      type: 'string',
      required: true,
      isRelation: false,
    });
    expect(fields[1]).toMatchObject({
      name: 'status',
      required: false,
      isEnum: true,
      enumValues: ['active', 'done'],
    });
    expect(fields[2]).toMatchObject({
      name: 'steps',
      isArray: true,
      required: false,
    });
    expect(fields[3]).toMatchObject({
      name: 'parent_task',
      type: 'Task',
      isRelation: true,
      required: false,
    });
  });

  it('extracts headings outside fenced code blocks and normalizes project paths', () => {
    const headings = extractHeadings(sampleNote);
    expect(headings.map((h) => [h.level, h.text])).toEqual([
      [1, 'Auth Architecture'],
      [2, 'Observations'],
      [2, 'Relations'],
    ]);

    expect(normalizeProjectRelativePath('shared/coil-flight/project.md', 'shared')).toBe(
      'coil-flight/project.md',
    );
    expect(normalizeProjectRelativePath('coil-flight/project.md', 'shared')).toBe(
      'coil-flight/project.md',
    );
  });
});
