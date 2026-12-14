import { describe, expect, it } from 'vitest';
import { StudioError } from '@bms/shared';
import {
  extractBinaryAttachment,
  parseMcpToolError,
  unwrapToolJson,
} from './envelope.js';

describe('MCP envelope normalization', () => {
  it('unwraps FastMCP-wrapped structuredContent.result', () => {
    const data = unwrapToolJson<{ projects: string[] }>({
      structuredContent: { result: { projects: ['shared'] } },
      _meta: { fastmcp: { wrap_result: true } },
    });
    expect(data).toEqual({ projects: ['shared'] });
  });

  it('unwraps direct bm_read structuredContent without .result', () => {
    const data = unwrapToolJson<{ title: string; checksum: string }>({
      structuredContent: {
        title: 'Spec',
        permalink: 'shared/spec',
        file_path: 'spec.md',
        content: '# Spec',
        frontmatter: { title: 'Spec' },
        checksum: 'a'.repeat(64),
      },
    });
    expect(data.title).toBe('Spec');
    expect(data.checksum).toBe('a'.repeat(64));
  });

  it('parses structured JSON tool errors including REVISION_CONFLICT checksum', () => {
    const sha = '0123456789abcdef'.repeat(4);
    const err = parseMcpToolError({
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            error: 'REVISION_CONFLICT',
            message: `Checksum mismatch; current revision is ${sha}`,
            try_instead: 'Re-read with bm_read and merge changes',
          }),
        },
      ],
    });
    expect(err).toBeInstanceOf(StudioError);
    expect(err.code).toBe('REVISION_CONFLICT');
    expect(err.httpStatus).toBe(409);
    expect(err.currentChecksum).toBe(sha);
    expect(err.tryInstead).toContain('bm_read');
  });

  it('classifies plain-text FastMCP and Pydantic errors', () => {
    const notFound = parseMcpToolError({
      isError: true,
      content: [{ type: 'text', text: "Project not found: 'ghost'" }],
    });
    expect(notFound.code).toBe('PROJECT_NOT_FOUND');
    expect(notFound.httpStatus).toBe(404);

    const validation = parseMcpToolError({
      isError: true,
      content: [
        {
          type: 'text',
          text: '1 validation error for call[bm_recent]\nsince: Timeframe should be <= 1 year',
        },
      ],
    });
    expect(validation.code).toBe('VALIDATION_ERROR');
    expect(validation.httpStatus).toBe(400);
  });

  it('extracts image and binary resource blocks with _meta', () => {
    const img = extractBinaryAttachment(
      {
        content: [
          {
            type: 'image',
            mimeType: 'image/jpeg',
            data: Buffer.from('fake-jpg').toString('base64'),
            _meta: { file_path: 'assets/diagram.jpg', checksum: 'abc123' },
          },
        ],
      },
      'fallback.jpg',
    );
    expect(img).toMatchObject({
      kind: 'image',
      filePath: 'assets/diagram.jpg',
      mimeType: 'image/jpeg',
      checksum: 'abc123',
      sizeBytes: 8,
    });

    const pdf = extractBinaryAttachment(
      {
        content: [
          {
            type: 'resource',
            resource: {
              uri: 'assets/spec.pdf',
              mimeType: 'application/pdf',
              blob: Buffer.from('%PDF-1.7').toString('base64'),
            },
            _meta: { file_path: 'assets/spec.pdf' },
          },
        ],
      },
      'fallback.pdf',
    );
    expect(pdf).toMatchObject({
      kind: 'binary',
      filePath: 'assets/spec.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 8,
    });
  });
});
