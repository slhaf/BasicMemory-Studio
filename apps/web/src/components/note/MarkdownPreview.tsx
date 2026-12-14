import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import rehypeHighlight from 'rehype-highlight';
import {
  Download,
  FileArchive,
  FileImage,
  FileText,
  Info,
  Copy,
  Check,
} from 'lucide-react';
import { splitFrontmatter } from '@bms/shared';
import type { AttachmentNoteSummary } from '../../api/client';
import { useI18n } from '../../i18n';
import { Badge, Button } from '../ui/Primitives';

const BM_LINK_PREFIX = '#bm-link:';

export interface MarkdownPreviewProps {
  content: string;
  onNavigateLink?: (target: string) => void;
  className?: string;
}

export interface AttachmentPreviewProps {
  attachment: AttachmentNoteSummary;
  className?: string;
}

function escapeLinkLabel(label: string): string {
  return label.replace(/([[\]\\])/g, '\\$1');
}

function encodeBmHref(target: string): string {
  return `${BM_LINK_PREFIX}${encodeURIComponent(target.trim())
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')}`;
}

function transformInlineSegment(segment: string): string {
  // 1. Existing markdown links pointing to memory://...
  let out = segment.replace(
    /\[([^\]]+)\]\((memory:\/\/[^)\s]+)\)/g,
    (_full, label: string, url: string) => {
      const target = url.replace(/^memory:\/\//, '');
      return `[${label}](${encodeBmHref(target)})`;
    },
  );

  // 2. WikiLinks [[Target]] or [[Target|Alias]], skipping escaped \[[...]]
  out = out.replace(
    /(?<!\\)\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g,
    (_full, rawTarget: string, rawAlias?: string) => {
      const target = rawTarget.trim();
      if (!target) return _full;
      const display = (rawAlias ?? rawTarget).trim();
      return `[${escapeLinkLabel(display)}](${encodeBmHref(target)})`;
    },
  );

  // 3. Bare memory:// URLs not already inside markdown link parens
  out = out.replace(
    /(^|[\s(>])(memory:\/\/[^\s<>)\]]+)/g,
    (_full, prefix: string, rawUrl: string) => {
      let url = rawUrl;
      let trailing = '';
      while (/[.,;:!?]$/.test(url)) {
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }
      const target = url.replace(/^memory:\/\//, '');
      if (!target) return _full;
      return `${prefix}[${escapeLinkLabel(url)}](${encodeBmHref(target)})${trailing}`;
    },
  );

  return out;
}

function transformLineOutsideInlineCode(line: string): string {
  const parts: string[] = [];
  let cursor = 0;

  while (cursor < line.length) {
    const tickStart = line.indexOf('`', cursor);
    if (tickStart === -1) {
      parts.push(transformInlineSegment(line.slice(cursor)));
      break;
    }

    if (tickStart > cursor) {
      parts.push(transformInlineSegment(line.slice(cursor, tickStart)));
    }

    let tickEnd = tickStart;
    while (tickEnd < line.length && line[tickEnd] === '`') {
      tickEnd += 1;
    }
    const fence = line.slice(tickStart, tickEnd);
    const closingIdx = line.indexOf(fence, tickEnd);
    if (closingIdx === -1) {
      // Unclosed backtick run; keep rest literal
      parts.push(line.slice(tickStart));
      break;
    }

    const spanEnd = closingIdx + fence.length;
    parts.push(line.slice(tickStart, spanEnd));
    cursor = spanEnd;
  }

  return parts.join('');
}

export function transformBasicMemoryLinks(markdownBody: string): string {
  const lines = markdownBody.split('\n');
  const out: string[] = [];
  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLen = 0;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!activeFenceChar) {
      const openMatch = /^(`{3,}|~{3,})/.exec(trimmed);
      if (openMatch) {
        const fence = openMatch[1] ?? '';
        activeFenceChar = fence[0] === '~' ? '~' : '`';
        activeFenceLen = fence.length;
        out.push(line);
        continue;
      }
      out.push(transformLineOutsideInlineCode(line));
    } else {
      const closeRe = new RegExp(`^${activeFenceChar}{${activeFenceLen},}\\s*$`);
      if (closeRe.test(trimmed)) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      out.push(line);
    }
  }

  return out.join('\n');
}

export function MarkdownPreview({
  content,
  onNavigateLink,
  className = '',
}: MarkdownPreviewProps) {
  const { pick } = useI18n();
  const renderedMarkdown = useMemo(() => {
    const split = splitFrontmatter(content);
    return transformBasicMemoryLinks(split.body);
  }, [content]);

  return (
    <div className={`bm-prose ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize, rehypeHighlight]}
        components={{
          a: ({ href, children, ...props }) => {
            if (href && href.startsWith(BM_LINK_PREFIX)) {
              let target = '';
              try {
                target = decodeURIComponent(href.slice(BM_LINK_PREFIX.length));
              } catch {
                target = href.slice(BM_LINK_PREFIX.length);
              }
              return (
                <button
                  type="button"
                  className="bm-wikilink"
                  title={pick(`打开笔记：${target}`, `Open note: ${target}`)}
                  onClick={() => onNavigateLink?.(target)}
                >
                  {children}
                </button>
              );
            }

            const isExternal =
              typeof href === 'string' && /^https?:\/\//i.test(href);
            return (
              <a
                href={href}
                target={isExternal ? '_blank' : undefined}
                rel={isExternal ? 'noopener noreferrer' : undefined}
                {...props}
              >
                {children}
              </a>
            );
          },
          input: ({ type, checked, ...props }) => {
            if (type === 'checkbox') {
              return (
                <input
                  type="checkbox"
                  checked={checked}
                  readOnly
                  disabled
                  className="mr-1.5 align-middle accent-[var(--vermilion)]"
                  {...props}
                />
              );
            }
            return <input type={type} {...props} />;
          },
        }}
      >
        {renderedMarkdown}
      </ReactMarkdown>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AttachmentPreview({
  attachment,
  className = '',
}: AttachmentPreviewProps) {
  const { pick } = useI18n();
  const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(
    null,
  );
  const [imageError, setImageError] = useState(false);
  const [copiedChecksum, setCopiedChecksum] = useState(false);

  const fileName = attachment.filePath.split('/').pop() ?? attachment.filePath;
  const isPdf = attachment.mimeType.toLowerCase().includes('pdf');

  const handleCopyChecksum = async () => {
    if (!attachment.checksum) return;
    try {
      await navigator.clipboard.writeText(attachment.checksum);
      setCopiedChecksum(true);
      setTimeout(() => setCopiedChecksum(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div
      className={`flex flex-col items-center justify-center p-6 sm:p-8 max-w-3xl mx-auto w-full ${className}`}
    >
      <div className="w-full rounded-[8px] border border-[var(--hairline-strong)] bg-[var(--parchment-elevated)] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--hairline)] bg-[var(--parchment-rail)]">
          <div className="flex items-center gap-2 min-w-0">
            {attachment.inlinePreviewSafe ? (
              <FileImage className="w-4 h-4 text-[var(--cobalt)] shrink-0" />
            ) : isPdf ? (
              <FileText className="w-4 h-4 text-[var(--vermilion)] shrink-0" />
            ) : (
              <FileArchive className="w-4 h-4 text-[var(--ink-tertiary)] shrink-0" />
            )}
            <span className="font-medium text-[13.5px] text-[var(--ink-primary)] truncate">
              {fileName}
            </span>
            <Badge tone="neutral">{attachment.mimeType}</Badge>
          </div>
          <a
            href={attachment.attachmentUrl}
            download={fileName}
            className="no-underline"
          >
            <Button variant="secondary" size="xs">
              <Download className="w-3.5 h-3.5" />
              {pick('下载', 'Download')}
            </Button>
          </a>
        </div>

        <div className="p-5 flex flex-col items-center justify-center bg-[var(--parchment-canvas)]">
          {attachment.inlinePreviewSafe && !imageError ? (
            <img
              src={attachment.attachmentUrl}
              alt={fileName}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setDimensions({
                    w: img.naturalWidth,
                    h: img.naturalHeight,
                  });
                }
              }}
              onError={() => setImageError(true)}
              className="max-w-full max-h-[60vh] rounded-[6px] border border-[var(--hairline)] object-contain bg-[var(--parchment-inset)]"
            />
          ) : (
            <div className="py-10 px-6 flex flex-col items-center text-center max-w-md">
              <div className="w-12 h-12 rounded-[8px] bg-[var(--parchment-inset)] border border-[var(--hairline)] flex items-center justify-center mb-3 text-[var(--ink-tertiary)]">
                {isPdf ? (
                  <FileText className="w-6 h-6" />
                ) : (
                  <FileArchive className="w-6 h-6" />
                )}
              </div>
              <div className="text-[14px] font-medium text-[var(--ink-primary)]">
                {imageError
                  ? pick('无法渲染图片预览', 'Unable to render image preview')
                  : pick(
                      '二进制附件（请下载后查看）',
                      'Binary attachment (download to view)',
                    )}
              </div>
              <p className="text-[12.5px] text-[var(--ink-tertiary)] mt-1 mb-4">
                {pick(
                  '为确保渲染安全，PDF 或 SVG 等非位图文件已禁用内联预览。',
                  'Inline preview is disabled for non-raster files such as PDF or SVG to keep rendering safe.',
                )}
              </p>
              <a
                href={attachment.attachmentUrl}
                download={fileName}
                className="no-underline"
              >
                <Button variant="primary" size="sm">
                  <Download className="w-3.5 h-3.5" />
                  {pick(`下载 ${fileName}`, `Download ${fileName}`)}
                </Button>
              </a>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-[var(--hairline)] bg-[var(--parchment-rail)] text-[12px] text-[var(--ink-secondary)]">
          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span>
              {pick(
                `大小：${formatBytes(attachment.sizeBytes)}`,
                `Size: ${formatBytes(attachment.sizeBytes)}`,
              )}
            </span>
            {dimensions && (
              <span>
                {pick(
                  `尺寸：${dimensions.w} × ${dimensions.h} px`,
                  `Dimensions: ${dimensions.w} × ${dimensions.h} px`,
                )}
              </span>
            )}
            {attachment.checksum && (
              <button
                type="button"
                onClick={handleCopyChecksum}
                title={pick(
                  `复制 Checksum：${attachment.checksum}`,
                  `Copy checksum: ${attachment.checksum}`,
                )}
                className="inline-flex items-center gap-1 font-mono-code text-[11.5px] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] cursor-pointer bg-transparent border-0 p-0"
              >
                #{attachment.checksum.slice(0, 10)}…
                {copiedChecksum ? (
                  <Check className="w-3 h-3 text-[var(--sage)]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
            )}
          </div>
          <span className="font-mono-code text-[11.5px] text-[var(--ink-tertiary)] truncate max-w-full">
            {attachment.filePath}
          </span>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-1.5 text-[11.5px] text-[var(--ink-tertiary)]">
        <Info className="w-3.5 h-3.5 shrink-0" />
        <span>
          {pick(
            'Basic Memory MCP 支持只读附件预览（最大 350 KB）。',
            'Basic Memory MCP supports read-only attachment preview (up to 350 KB).',
          )}
        </span>
      </div>
    </div>
  );
}
