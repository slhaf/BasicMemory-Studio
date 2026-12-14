import React, { useEffect, useMemo, useState } from 'react';
import { diffLines } from 'diff';
import {
  AlertTriangle,
  Copy,
  RefreshCw,
  Upload,
  Check,
  Loader2,
} from 'lucide-react';
import type { NoteDocument } from '@bms/shared';
import { api, type NoteFetchResponse } from '../../api/client';
import { useI18n } from '../../i18n';
import { Badge, Button, Modal, Spinner, formatRelativeTime } from '../ui/Primitives';

export interface ConflictModalProps {
  open: boolean;
  connectionId: string;
  project: string;
  identifier: string;
  localDraft: string;
  expectedChecksum: string | null;
  conflictChecksum?: string;
  onClose: () => void;
  onReloadRemote: (remoteDoc: NoteDocument) => void;
  onOverwriteWithDraft: (latestChecksum: string) => Promise<void> | void;
}

function isNoteDoc(res: NoteFetchResponse): res is NoteDocument {
  return res.kind === 'markdown' || res.kind === 'text';
}

export function ConflictModal({
  open,
  connectionId,
  project,
  identifier,
  localDraft,
  expectedChecksum,
  conflictChecksum,
  onClose,
  onReloadRemote,
  onOverwriteWithDraft,
}: ConflictModalProps) {
  const { t, pick } = useI18n();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<
    { kind: 'binary' } | { kind: 'loadFailed'; message?: string } | null
  >(null);
  const [remoteDoc, setRemoteDoc] = useState<NoteDocument | null>(null);
  const [overwriting, setOverwriting] = useState(false);
  const [copiedLocal, setCopiedLocal] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setRemoteDoc(null);

    api
      .readNote(connectionId, project, identifier)
      .then((res) => {
        if (cancelled) return;
        if (!isNoteDoc(res)) {
          setError({ kind: 'binary' });
          return;
        }
        setRemoteDoc(res);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError({
          kind: 'loadFailed',
          message: err instanceof Error ? err.message : undefined,
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, connectionId, project, identifier, conflictChecksum]);

  const diffParts = useMemo(() => {
    if (!remoteDoc) return [];
    return diffLines(remoteDoc.content, localDraft);
  }, [remoteDoc, localDraft]);

  const diffStats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const part of diffParts) {
      const count = part.count ?? part.value.split('\n').length - 1;
      if (part.added) added += count;
      if (part.removed) removed += count;
    }
    return { added, removed };
  }, [diffParts]);

  const handleCopyAndReload = async () => {
    if (!remoteDoc) return;
    try {
      await navigator.clipboard.writeText(localDraft);
      setCopiedLocal(true);
      setTimeout(() => setCopiedLocal(false), 1500);
    } catch {
      // Clipboard may be unavailable; still proceed with reload
    }
    onReloadRemote(remoteDoc);
  };

  const handleOverwrite = async () => {
    const latest = remoteDoc?.checksum || conflictChecksum;
    if (!latest) return;
    setOverwriting(true);
    try {
      await onOverwriteWithDraft(latest);
    } finally {
      setOverwriting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={pick('检测到版本冲突', 'Revision Conflict Detected')}
      subtitle={pick(
        '自你加载以来，该笔记已在服务端发生变更（例如被 Agent 或其他客户端编辑）。',
        'This note changed on the server (for example, edited by an agent or another client) since you loaded it.',
      )}
      widthClass="max-w-4xl"
    >
      <div className="space-y-3">
        {/* Checksum comparison header */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--amber)]/30 bg-[var(--amber-soft)] px-3 py-2 text-[12px]">
          <div className="flex items-center gap-2 text-[var(--amber)] font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {pick(
                '对比服务端最新版本与你的本地草稿',
                'Compare latest server version against your local draft',
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono-code text-[11px] text-[var(--ink-secondary)]">
            {expectedChecksum && (
              <span>
                {pick(
                  `基线：#${expectedChecksum.slice(0, 8)}`,
                  `Base: #${expectedChecksum.slice(0, 8)}`,
                )}
              </span>
            )}
            {(remoteDoc?.checksum || conflictChecksum) && (
              <span>
                {pick('服务端：#', 'Server: #')}
                {(remoteDoc?.checksum ?? conflictChecksum ?? '').slice(0, 8)}
              </span>
            )}
            {remoteDoc?.updatedAt && (
              <span>
                {pick(
                  `更新于 ${formatRelativeTime(remoteDoc.updatedAt)}`,
                  `Updated ${formatRelativeTime(remoteDoc.updatedAt)}`,
                )}
              </span>
            )}
          </div>
        </div>

        {/* Diff viewer */}
        {loading ? (
          <div className="py-12 flex items-center justify-center">
            <Spinner
              label={pick(
                '正在获取远端最新版本…',
                'Fetching latest remote version…',
              )}
            />
          </div>
        ) : error ? (
          <div className="rounded-[6px] border border-[var(--crimson)]/30 bg-[var(--crimson-soft)] px-3 py-2.5 text-[12.5px] text-[var(--crimson)]">
            {error.kind === 'binary'
              ? pick(
                  '远端条目是二进制附件，无法进行差异对比。',
                  'Remote item is a binary attachment and cannot be diffed.',
                )
              : (error.message ??
                pick(
                  '加载最新远端笔记失败。',
                  'Failed to load latest remote note.',
                ))}
          </div>
        ) : remoteDoc ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ink-tertiary)]">
              <div className="flex items-center gap-2">
                <Badge tone="crimson">
                  {pick('- 远端（服务端）', '- Remote (server)')}
                </Badge>
                <Badge tone="sage">
                  {pick('+ 本地草稿', '+ Local draft')}
                </Badge>
              </div>
              <div className="flex items-center gap-2 tabular-nums">
                <span className="text-[var(--sage)] font-medium">
                  {pick(`+${diffStats.added} 行`, `+${diffStats.added} lines`)}
                </span>
                <span className="text-[var(--crimson)] font-medium">
                  {pick(
                    `-${diffStats.removed} 行`,
                    `-${diffStats.removed} lines`,
                  )}
                </span>
              </div>
            </div>

            <div className="max-h-[46vh] overflow-auto rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--parchment-inset)] font-mono-code text-[12px] leading-[1.55]">
              {diffParts.map((part, partIdx) => {
                const rawLines = part.value.split('\n');
                // Trailing empty element from split when value ends with newline
                if (rawLines[rawLines.length - 1] === '') {
                  rawLines.pop();
                }

                const rowClass = part.added
                  ? 'bg-[var(--sage-soft)] text-[var(--ink-primary)]'
                  : part.removed
                    ? 'bg-[var(--crimson-soft)] text-[var(--ink-primary)]'
                    : 'text-[var(--ink-secondary)]';
                const gutterClass = part.added
                  ? 'text-[var(--sage)] font-semibold'
                  : part.removed
                    ? 'text-[var(--crimson)] font-semibold'
                    : 'text-[var(--ink-muted)]';
                const prefix = part.added ? '+' : part.removed ? '-' : ' ';

                return rawLines.map((line, lineIdx) => (
                  <div
                    key={`${partIdx}-${lineIdx}`}
                    className={`flex px-2.5 py-0.5 whitespace-pre-wrap break-all ${rowClass}`}
                  >
                    <span
                      className={`w-5 shrink-0 select-none ${gutterClass}`}
                    >
                      {prefix}
                    </span>
                    <span className="flex-1">{line || ' '}</span>
                  </div>
                ));
              })}
            </div>
          </div>
        ) : null}

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--hairline)]">
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!remoteDoc || overwriting}
              onClick={() => remoteDoc && onReloadRemote(remoteDoc)}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {pick(
                '重新加载远端版本（放弃本地修改）',
                'Reload Remote (discard mine)',
              )}
            </Button>

            <Button
              variant="secondary"
              size="sm"
              disabled={!remoteDoc || overwriting}
              onClick={handleCopyAndReload}
            >
              {copiedLocal ? (
                <Check className="w-3.5 h-3.5 text-[var(--sage)]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {pick(
                '复制本地内容并重新加载远端',
                'Copy Local & Reload Remote',
              )}
            </Button>

            <Button
              variant="danger"
              size="sm"
              disabled={(!remoteDoc && !conflictChecksum) || overwriting}
              onClick={handleOverwrite}
            >
              {overwriting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              {pick(
                '用我的草稿覆盖服务端',
                'Overwrite Server with My Draft',
              )}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
