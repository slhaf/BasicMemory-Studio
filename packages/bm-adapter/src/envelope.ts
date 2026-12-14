import {
  BM_ERROR_CODES,
  StudioError,
  type BinaryAttachment,
  type BmErrorCode,
} from '@bms/shared';

const KNOWN_CODES = new Set<string>(BM_ERROR_CODES);

export interface RawMcpContentBlock {
  type?: string;
  text?: string;
  data?: string;
  mimeType?: string;
  resource?: {
    uri?: string;
    mimeType?: string;
    blob?: string;
    text?: string;
  };
  _meta?: Record<string, unknown>;
}

export interface RawMcpToolResult {
  isError?: boolean;
  content?: RawMcpContentBlock[];
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function classifyPlainErrorText(text: string): BmErrorCode {
  if (/project not found/i.test(text)) return 'PROJECT_NOT_FOUND';
  if (/validation error/i.test(text)) return 'VALIDATION_ERROR';
  if (/revision conflict|checksum/i.test(text)) return 'REVISION_CONFLICT';
  if (/already exists/i.test(text)) return 'ALREADY_EXISTS';
  if (/not found/i.test(text)) return 'NOT_FOUND';
  if (/forbidden|read[- ]?only/i.test(text)) return 'FORBIDDEN';
  return 'INVALID_ARGUMENTS';
}

function extractChecksumFromMessage(message: string): string | undefined {
  const match = /\b([a-f0-9]{64})\b/i.exec(message);
  return match?.[1];
}

export function parseMcpToolError(result: RawMcpToolResult): StudioError {
  const textBlocks = (result.content ?? [])
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text ?? '');
  const rawText =
    textBlocks.join('\n').trim() ||
    (typeof result.structuredContent?.['result'] === 'string'
      ? result.structuredContent['result']
      : 'Basic Memory tool error');

  try {
    const parsed: unknown = JSON.parse(rawText);
    if (isRecord(parsed) && typeof parsed['error'] === 'string') {
      const code: BmErrorCode = KNOWN_CODES.has(parsed['error'])
        ? (parsed['error'] as BmErrorCode)
        : classifyPlainErrorText(rawText);
      const message =
        typeof parsed['message'] === 'string' ? parsed['message'] : rawText;
      const tryInstead =
        typeof parsed['try_instead'] === 'string'
          ? parsed['try_instead']
          : undefined;
      const currentChecksum =
        typeof parsed['current_checksum'] === 'string'
          ? parsed['current_checksum']
          : code === 'REVISION_CONFLICT'
            ? extractChecksumFromMessage(message)
            : undefined;
      return new StudioError({
        code,
        message,
        tryInstead,
        currentChecksum,
        details: parsed,
      });
    }
  } catch {
    // Plain-text error from FastMCP / Pydantic / MissingProjectMiddleware
  }

  const code = classifyPlainErrorText(rawText);
  return new StudioError({
    code,
    message: rawText,
    currentChecksum:
      code === 'REVISION_CONFLICT' ? extractChecksumFromMessage(rawText) : undefined,
  });
}

export function extractBinaryAttachment(
  result: RawMcpToolResult,
  fallbackPath: string,
): BinaryAttachment | null {
  const blocks = result.content ?? [];

  for (const block of blocks) {
    if (block.type === 'image' && typeof block.data === 'string') {
      const meta = isRecord(block._meta) ? block._meta : {};
      const filePath =
        typeof meta['file_path'] === 'string' ? meta['file_path'] : fallbackPath;
      const checksum =
        typeof meta['checksum'] === 'string' ? meta['checksum'] : null;
      const mimeType = block.mimeType ?? 'image/jpeg';
      const sizeBytes = Buffer.byteLength(block.data, 'base64');
      return {
        kind: 'image',
        filePath,
        mimeType,
        checksum,
        sizeBytes,
        base64Data: block.data,
      };
    }

    if (block.type === 'resource' && block.resource && typeof block.resource.blob === 'string') {
      const meta = isRecord(block._meta) ? block._meta : {};
      const filePath =
        typeof meta['file_path'] === 'string'
          ? meta['file_path']
          : block.resource.uri ?? fallbackPath;
      const checksum =
        typeof meta['checksum'] === 'string' ? meta['checksum'] : null;
      const mimeType = block.resource.mimeType ?? 'application/octet-stream';
      const sizeBytes = Buffer.byteLength(block.resource.blob, 'base64');
      return {
        kind: mimeType.startsWith('image/') ? 'image' : 'binary',
        filePath,
        mimeType,
        checksum,
        sizeBytes,
        base64Data: block.resource.blob,
      };
    }
  }

  return null;
}

/**
 * Unwraps Basic Memory MCP tool results consistently across both envelope forms:
 * - FastMCP-wrapped tools (15/16 tools): `structuredContent.result`
 * - Unwrapped `bm_read`: `structuredContent` directly
 * - Text fallback: JSON.parse(content[0].text)
 */
export function unwrapToolJson<T = Record<string, unknown>>(
  result: RawMcpToolResult,
): T {
  if (result.isError) {
    throw parseMcpToolError(result);
  }

  const sc = result.structuredContent;
  if (isRecord(sc)) {
    const wrappedMeta =
      isRecord(result._meta) &&
      isRecord(result._meta['fastmcp']) &&
      result._meta['fastmcp']['wrap_result'] === true;

    if ('result' in sc && (wrappedMeta || Object.keys(sc).length === 1)) {
      const inner = sc['result'];
      if (typeof inner === 'string') {
        try {
          return JSON.parse(inner) as T;
        } catch {
          return inner as T;
        }
      }
      return inner as T;
    }

    return sc as T;
  }

  const firstText = (result.content ?? []).find(
    (b) => b.type === 'text' && typeof b.text === 'string',
  )?.text;

  if (typeof firstText === 'string') {
    try {
      return JSON.parse(firstText) as T;
    } catch {
      return { text: firstText } as T;
    }
  }

  throw new StudioError({
    code: 'INTERNAL_ERROR',
    message: 'MCP tool returned an empty or unsupported payload',
  });
}
