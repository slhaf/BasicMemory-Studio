import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  FolderPlus,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  ConnectionAuth,
  ConnectionHealth,
  PublicConnectionProfile,
} from '@bms/shared';
import { api, ApiClientError, type AuthStatusResponse } from '../../api/client';
import { useI18n } from '../../i18n';
import { useWorkbenchStore } from '../../store/workbench';
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Modal,
  Select,
  Spinner,
} from '../ui/Primitives';

interface FormState {
  id: string | null;
  name: string;
  url: string;
  authKind: ConnectionAuth['kind'];
  keepExistingAuth: boolean;
  bearerToken: string;
  basicUsername: string;
  basicPassword: string;
  headersText: string;
  defaultProject: string;
  timeoutMs: number;
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  url: '',
  authKind: 'none',
  keepExistingAuth: false,
  bearerToken: '',
  basicUsername: '',
  basicPassword: '',
  headersText: '',
  defaultProject: '',
  timeoutMs: 20000,
};

function parseHeadersText(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    const val = trimmed.slice(colonIdx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function buildAuthPayload(form: FormState): ConnectionAuth {
  switch (form.authKind) {
    case 'none':
      return { kind: 'none' };
    case 'bearer':
      return { kind: 'bearer', token: form.bearerToken.trim() };
    case 'basic':
      return {
        kind: 'basic',
        username: form.basicUsername.trim(),
        password: form.basicPassword,
      };
    case 'headers':
      return { kind: 'headers', headers: parseHeadersText(form.headersText) };
  }
}

export function ConnectionsView({
  connections,
  authStatus,
}: {
  connections: PublicConnectionProfile[];
  authStatus?: AuthStatusResponse;
}) {
  const { t, pick } = useI18n();
  const queryClient = useQueryClient();
  const activeConnectionId = useWorkbenchStore((s) => s.activeConnectionId);
  const activeProject = useWorkbenchStore((s) => s.activeProject);
  const setActiveConnection = useWorkbenchStore((s) => s.setActiveConnection);
  const setActiveProject = useWorkbenchStore((s) => s.setActiveProject);
  const setActiveView = useWorkbenchStore((s) => s.setActiveView);
  const pushToast = useWorkbenchStore((s) => s.pushToast);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [draftHealth, setDraftHealth] = useState<ConnectionHealth | null>(null);
  const [testingDraft, setTestingDraft] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [healthMap, setHealthMap] = useState<Record<string, ConnectionHealth>>(
    {},
  );
  const [projectModalConn, setProjectModalConn] = useState<string | null>(null);
  const [newProjName, setNewProjName] = useState('');
  const [newProjPath, setNewProjPath] = useState('');
  const [newProjDefault, setNewProjDefault] = useState(false);

  const selectedConn =
    connections.find((c) => c.id === activeConnectionId) ??
    connections[0] ??
    null;

  const projectsQuery = useQuery({
    queryKey: ['projects', selectedConn?.id],
    queryFn: () => api.listProjects(selectedConn!.id),
    enabled: Boolean(selectedConn),
  });

  const saveMutation = useMutation({
    mutationFn: async (currentForm: FormState) => {
      const payload = {
        name: currentForm.name.trim(),
        url: currentForm.url.trim(),
        auth: currentForm.keepExistingAuth
          ? ({ kind: 'none' } as const)
          : buildAuthPayload(currentForm),
        keepExistingAuth: currentForm.keepExistingAuth,
        defaultProject: currentForm.defaultProject.trim() || null,
        timeoutMs: currentForm.timeoutMs,
      };
      if (currentForm.id) {
        return api.updateConnection(currentForm.id, payload);
      }
      return api.createConnection(payload);
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: ['connections'] });
      setFormOpen(false);
      setActiveConnection(saved.id, saved.defaultProject);
      pushToast({
        kind: 'success',
        title: pick(`已保存连接“${saved.name}”`, `Saved connection "${saved.name}"`),
      });
      try {
        const health = await api.testConnection(saved.id);
        setHealthMap((prev) => ({ ...prev, [saved.id]: health }));
        await queryClient.invalidateQueries({ queryKey: ['connections'] });
        await queryClient.invalidateQueries({ queryKey: ['connection-health', saved.id] });
        await queryClient.invalidateQueries({ queryKey: ['projects', saved.id] });
      } catch {
        // Test failure is surfaced in health card
      }
    },
    onError: (err) => {
      pushToast({
        kind: 'error',
        title: pick('保存连接失败', 'Failed to save connection'),
        detail: err instanceof Error ? err.message : String(err),
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteConnection(id),
    onSuccess: async (_data, id) => {
      if (activeConnectionId === id) {
        setActiveConnection(null, null);
      }
      await queryClient.invalidateQueries({ queryKey: ['connections'] });
      pushToast({ kind: 'info', title: pick('已移除连接', 'Connection removed') });
    },
  });

  const createProjectMutation = useMutation({
    mutationFn: async () => {
      if (!projectModalConn) return;
      return api.createProject(projectModalConn, {
        name: newProjName.trim(),
        path: newProjPath.trim(),
        setDefault: newProjDefault,
      });
    },
    onSuccess: async (created) => {
      if (!projectModalConn || !created) return;
      await queryClient.invalidateQueries({
        queryKey: ['projects', projectModalConn],
      });
      setActiveConnection(projectModalConn, created.name);
      setActiveProject(created.name);
      setProjectModalConn(null);
      setNewProjName('');
      setNewProjPath('');
      setNewProjDefault(false);
      pushToast({
        kind: 'success',
        title: pick(`项目“${created.name}”已就绪`, `Project "${created.name}" ready`),
      });
    },
    onError: (err) => {
      pushToast({
        kind: 'error',
        title: pick('创建项目失败', 'Could not create project'),
        detail: err instanceof ApiClientError ? err.message : String(err),
      });
    },
  });

  const openCreateModal = () => {
    setForm(EMPTY_FORM);
    setDraftHealth(null);
    setFormOpen(true);
  };

  const openEditModal = (conn: PublicConnectionProfile) => {
    setForm({
      id: conn.id,
      name: conn.name,
      url: conn.url,
      authKind: conn.auth.kind,
      keepExistingAuth: conn.auth.configured,
      bearerToken: '',
      basicUsername: conn.auth.kind === 'basic' ? conn.auth.username : '',
      basicPassword: '',
      headersText: '',
      defaultProject: conn.defaultProject ?? '',
      timeoutMs: conn.timeoutMs,
    });
    setDraftHealth(null);
    setFormOpen(true);
  };

  const handleTestDraft = async () => {
    setTestingDraft(true);
    setDraftHealth(null);
    try {
      const health = await api.testDraftConnection({
        url: form.url.trim(),
        auth: buildAuthPayload(form),
        timeoutMs: form.timeoutMs,
      });
      setDraftHealth(health);
    } catch (err) {
      setDraftHealth({
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingDraft(false);
    }
  };

  const handleTestSaved = async (id: string) => {
    setTestingId(id);
    try {
      const health = await api.testConnection(id);
      setHealthMap((prev) => ({ ...prev, [id]: health }));
      await queryClient.invalidateQueries({ queryKey: ['connections'] });
      await queryClient.invalidateQueries({ queryKey: ['connection-health', id] });
      await queryClient.invalidateQueries({ queryKey: ['projects', id] });
    } finally {
      setTestingId(null);
    }
  };

  const getHealth = (conn: PublicConnectionProfile) =>
    healthMap[conn.id] ?? conn.health;

  return (
    <div className="h-full overflow-y-auto p-5 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--hairline)]">
        <div>
          <h1 className="text-[18px] font-semibold text-[var(--ink-primary)] m-0 tracking-[-0.015em]">
            {pick('Basic Memory 服务连接与项目', 'Basic Memory Connections & Projects')}
          </h1>
          <p className="text-[12.5px] text-[var(--ink-tertiary)] mt-1 mb-0">
            {pick(
              '鉴权凭据在服务端采用 AES-256-GCM 加密持久化，绝不回传至浏览器。',
              'Credentials are encrypted on the server (AES-256-GCM) and never sent back to the browser.',
            )}
          </p>
        </div>
        <Button variant="primary" size="md" onClick={openCreateModal}>
          <Plus className="w-3.5 h-3.5" />
          {pick('添加 MCP 服务', 'Add MCP Server')}
        </Button>
      </div>

      {authStatus?.exposedWithoutAuth && (
        <div className="mt-4 flex items-start gap-2.5 rounded-[6px] border border-[var(--amber)]/35 bg-[var(--amber-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--ink-primary)]">
          <ShieldAlert className="w-4 h-4 text-[var(--amber)] shrink-0 mt-0.5" />
          <div>
            <span className="font-medium">
              {pick('非回环地址监听且未启用访问令牌。', 'Non-loopback binding without access token.')}
            </span>{' '}
            {pick(
              '如暴露在共享网络，请配置 STUDIO_ACCESS_TOKEN 或置于带鉴权的反向代理之后。',
              'Set STUDIO_ACCESS_TOKEN or place this server behind an authenticated reverse proxy before exposing it on a shared network.',
            )}
          </div>
        </div>
      )}

      {connections.length === 0 ? (
        <EmptyState
          icon={<Server className="w-9 h-9" />}
          title={pick('尚未配置 Basic Memory 服务', 'No Basic Memory servers configured')}
          description={pick(
            '添加一个 Basic Memory MCP Streamable HTTP 端点（本地或云端），即可开始浏览、编辑并探索知识图谱。',
            'Connect any Basic Memory MCP Streamable HTTP endpoint (local or cloud) to start browsing, editing, and exploring your knowledge graph.',
          )}
          action={
            <Button variant="primary" size="md" onClick={openCreateModal}>
              <Plug className="w-3.5 h-3.5" />
              {pick('连接首个服务', 'Connect First Server')}
            </Button>
          }
        />
      ) : (
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Connections list */}
          <div className="lg:col-span-6 space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-tertiary)]">
              {pick(`已保存的服务端点 (${connections.length})`, `Saved Endpoints (${connections.length})`)}
            </div>
            {connections.map((conn) => {
              const health = getHealth(conn);
              const isSelected = conn.id === selectedConn?.id;
              return (
                <div
                  key={conn.id}
                  onClick={() =>
                    setActiveConnection(conn.id, conn.defaultProject)
                  }
                  className={`rounded-[7px] border p-3.5 cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[var(--parchment-elevated)] border-[var(--vermilion)]/60'
                      : 'bg-[var(--parchment-rail)] border-[var(--hairline)] hover:border-[var(--hairline-strong)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[13.5px] text-[var(--ink-primary)] truncate">
                          {conn.name}
                        </span>
                        {isSelected && (
                          <Badge tone="accent">{pick('当前', 'Active')}</Badge>
                        )}
                      </div>
                      <div className="font-mono-code text-[11.5px] text-[var(--ink-tertiary)] truncate mt-0.5">
                        {conn.url}
                      </div>
                    </div>
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => void handleTestSaved(conn.id)}
                        disabled={testingId === conn.id}
                        title={pick('测试连接并探测能力', 'Test connection & inspect capabilities')}
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${testingId === conn.id ? 'animate-spin' : ''}`}
                        />
                        {t('common.test')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => openEditModal(conn)}
                        aria-label={`Edit ${conn.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          if (
                            window.confirm(
                              pick(
                                `确定删除连接“${conn.name}”吗？此操作仅删除 Studio 中的配置，不会影响 Basic Memory 数据。`,
                                `Delete saved connection "${conn.name}"? This only removes the connection profile from Studio.`,
                              ),
                            )
                          ) {
                            deleteMutation.mutate(conn.id);
                          }
                        }}
                        aria-label={`Delete ${conn.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-[var(--crimson)]" />
                      </Button>
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {health?.status === 'connected' ? (
                      <Badge tone="sage">
                        <CheckCircle2 className="w-3 h-3" />
                        {pick('已连接', 'Connected')}
                        {health.latencyMs !== undefined
                          ? ` · ${health.latencyMs}ms`
                          : ''}
                      </Badge>
                    ) : health?.status === 'error' ? (
                      <Badge tone="crimson">
                        <XCircle className="w-3 h-3" />
                        {pick('连接异常', 'Unreachable')}
                      </Badge>
                    ) : (
                      <Badge tone="neutral">{pick('未测试', 'Not tested')}</Badge>
                    )}

                    <Badge tone="neutral">
                      {pick('鉴权', 'Auth')}:{' '}
                      {conn.auth.kind === 'none'
                        ? t('common.none')
                        : conn.auth.kind === 'bearer'
                          ? `Bearer ${conn.auth.preview ?? ''}`
                          : conn.auth.kind === 'basic'
                            ? `Basic (${conn.auth.username})`
                            : pick(
                                `${conn.auth.headerNames.length} 个请求头`,
                                `${conn.auth.headerNames.length} header(s)`,
                              )}
                    </Badge>

                    {health?.capabilities && (
                      <>
                        <Badge tone="cobalt">
                          {health.capabilities.serverName}{' '}
                          {health.capabilities.serverVersion}
                        </Badge>
                        <Badge tone="neutral">
                          {pick(
                            `${health.capabilities.availableTools.length} 个工具`,
                            `${health.capabilities.availableTools.length} tools`,
                          )}
                        </Badge>
                        {health.capabilities.isReadOnly && (
                          <Badge tone="amber">{t('common.readOnly')}</Badge>
                        )}
                      </>
                    )}
                  </div>

                  {health?.status === 'error' && health.error && (
                    <div className="mt-2 text-[11.5px] text-[var(--crimson)] bg-[var(--crimson-soft)] px-2.5 py-1.5 rounded-[4px] break-words">
                      {health.error}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Projects in selected server */}
          <div className="lg:col-span-6">
            {selectedConn && (
              <div className="rounded-[7px] border border-[var(--hairline)] bg-[var(--parchment-elevated)] p-4">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--hairline)]">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-tertiary)]">
                      {pick(`${selectedConn.name} 上的项目`, `Projects on ${selectedConn.name}`)}
                    </div>
                    <div className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                      {pick(
                        '每个项目对应独立的知识空间。',
                        'Each project is an isolated knowledge space.',
                      )}
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={getHealth(selectedConn)?.capabilities?.isReadOnly}
                    onClick={() => setProjectModalConn(selectedConn.id)}
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    {pick('新建项目', 'New Project')}
                  </Button>
                </div>

                <div className="mt-3">
                  {projectsQuery.isLoading ? (
                    <div className="py-6 flex justify-center">
                      <Spinner
                        label={pick(
                          '正在通过 bm_project_list 加载项目…',
                          'Loading projects via bm_project_list…',
                        )}
                      />
                    </div>
                  ) : projectsQuery.isError ? (
                    <div className="text-[12.5px] text-[var(--crimson)] bg-[var(--crimson-soft)] p-3 rounded-[5px]">
                      {projectsQuery.error instanceof Error
                        ? projectsQuery.error.message
                        : pick('加载项目失败', 'Failed to load projects')}
                    </div>
                  ) : (projectsQuery.data?.projects.length ?? 0) === 0 ? (
                    <div className="text-[12.5px] text-[var(--ink-tertiary)] py-6 text-center">
                      {pick('该服务下暂无项目。', 'No projects found on this server.')}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {projectsQuery.data?.projects.map((proj) => {
                        const isCurrent =
                          selectedConn.id === activeConnectionId &&
                          proj.name === activeProject;
                        return (
                          <div
                            key={proj.name}
                            className={`flex items-center justify-between gap-2 rounded-[5px] px-3 py-2 border transition-colors ${
                              isCurrent
                                ? 'bg-[var(--vermilion-soft)] border-[var(--vermilion)]/40'
                                : 'bg-[var(--parchment-rail)] border-[var(--hairline)] hover:border-[var(--hairline-strong)]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium text-[13px] text-[var(--ink-primary)] truncate">
                                  {proj.displayName || proj.name}
                                </span>
                                {proj.isDefault && (
                                  <Badge tone="neutral">{pick('默认', 'default')}</Badge>
                                )}
                                {proj.source !== 'local' && (
                                  <Badge tone="cobalt">{proj.source}</Badge>
                                )}
                              </div>
                              <div className="font-mono-code text-[11px] text-[var(--ink-tertiary)] truncate">
                                {proj.path}
                              </div>
                            </div>
                            <Button
                              variant={isCurrent ? 'primary' : 'secondary'}
                              size="xs"
                              onClick={() => {
                                setActiveConnection(selectedConn.id, proj.name);
                                setActiveProject(proj.name);
                                setActiveView('explorer');
                              }}
                            >
                              {isCurrent ? t('common.open') : t('common.switch')}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {getHealth(selectedConn)?.capabilities && (
                  <div className="mt-4 pt-3 border-t border-[var(--hairline)] text-[11.5px] text-[var(--ink-tertiary)] space-y-1">
                    <div className="font-medium text-[var(--ink-secondary)]">
                      {pick('已探测的 MCP 能力', 'Discovered MCP Capabilities')}
                    </div>
                    <div>
                      {pick('协议版本', 'Protocol')}:{' '}
                      <span className="font-mono-code">
                        {getHealth(selectedConn)?.capabilities?.protocolVersion}
                      </span>{' '}
                      · {pick('项目删除', 'Project delete')}:{' '}
                      {getHealth(selectedConn)?.capabilities?.canDeleteProject
                        ? pick('已开启', 'enabled')
                        : pick('服务端未开放', 'disabled on server')}{' '}
                      · {pick('历史版本', 'Versions')}:{' '}
                      {getHealth(selectedConn)?.capabilities?.supportsVersions
                        ? pick('支持', 'supported')
                        : pick('本地模式未提供', 'local mode (not exposed)')}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Connection Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={
          form.id
            ? pick('编辑 MCP 连接', 'Edit MCP Connection')
            : pick('添加 Basic Memory MCP 服务', 'Add Basic Memory MCP Server')
        }
        subtitle={pick(
          '通过 MCP Streamable HTTP 连接。敏感凭据仅在 Studio 服务端加密保存。',
          'Connect via MCP Streamable HTTP. Secrets are encrypted at rest on the Studio server.',
        )}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate(form);
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
              {pick('显示名称', 'Display name')}
            </label>
            <Input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder={pick('例如：本地 Basic Memory', 'e.g. Home Lab Basic Memory')}
            />
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
              {pick('MCP Streamable HTTP 端点 URL', 'MCP Streamable HTTP endpoint URL')}
            </label>
            <Input
              required
              type="url"
              value={form.url}
              onChange={(e) => setForm({ ...form, url: e.target.value })}
              placeholder="http://127.0.0.1:8330/mcp"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
                {pick('鉴权方式', 'Authentication')}
              </label>
              <Select
                className="w-full"
                value={form.authKind}
                onChange={(e) =>
                  setForm({
                    ...form,
                    authKind: e.target.value as ConnectionAuth['kind'],
                    keepExistingAuth: false,
                  })
                }
              >
                <option value="none">{pick('无鉴权（本地 / 可信内网）', 'None (local/trusted)')}</option>
                <option value="bearer">{pick('Bearer Token / API Key', 'Bearer Token / API Key')}</option>
                <option value="basic">{pick('HTTP Basic 认证', 'HTTP Basic Auth')}</option>
                <option value="headers">{pick('自定义 HTTP 请求头', 'Custom HTTP Headers')}</option>
              </Select>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
                {pick('请求超时 (ms)', 'Request timeout (ms)')}
              </label>
              <Input
                type="number"
                min={1000}
                max={120000}
                value={form.timeoutMs}
                onChange={(e) =>
                  setForm({
                    ...form,
                    timeoutMs: Number(e.target.value) || 20000,
                  })
                }
              />
            </div>
          </div>

          {form.id && form.keepExistingAuth ? (
            <div className="flex items-center justify-between rounded-[5px] bg-[var(--parchment-rail)] border border-[var(--hairline)] px-3 py-2 text-[12px]">
              <span className="text-[var(--ink-secondary)]">
                {pick('继续沿用已加密保存的凭据。', 'Keeping existing encrypted credentials.')}
              </span>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setForm({ ...form, keepExistingAuth: false })}
              >
                {pick('替换凭据', 'Replace credentials')}
              </Button>
            </div>
          ) : (
            <>
              {form.authKind === 'bearer' && (
                <div>
                  <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
                    Bearer Token
                  </label>
                  <Input
                    required
                    type="password"
                    value={form.bearerToken}
                    onChange={(e) =>
                      setForm({ ...form, bearerToken: e.target.value })
                    }
                    placeholder="bmc_..."
                  />
                </div>
              )}

              {form.authKind === 'basic' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
                      {pick('用户名', 'Username')}
                    </label>
                    <Input
                      required
                      value={form.basicUsername}
                      onChange={(e) =>
                        setForm({ ...form, basicUsername: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
                      {pick('密码', 'Password')}
                    </label>
                    <Input
                      type="password"
                      value={form.basicPassword}
                      onChange={(e) =>
                        setForm({ ...form, basicPassword: e.target.value })
                      }
                    />
                  </div>
                </div>
              )}

              {form.authKind === 'headers' && (
                <div>
                  <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
                    {pick('自定义请求头（每行一条：Header-Name: value）', 'Custom headers (one per line: Header-Name: value)')}
                  </label>
                  <textarea
                    rows={3}
                    value={form.headersText}
                    onChange={(e) =>
                      setForm({ ...form, headersText: e.target.value })
                    }
                    placeholder="X-API-Key: your-secret"
                    className="w-full rounded-[5px] bg-[var(--parchment-inset)] p-2.5 text-[12.5px] font-mono-code text-[var(--ink-primary)] border border-[var(--hairline)] focus:outline-none focus:border-[var(--vermilion)]"
                  />
                </div>
              )}
            </>
          )}

          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
              {pick('默认项目（可选）', 'Default project (optional)')}
            </label>
            <Input
              value={form.defaultProject}
              onChange={(e) =>
                setForm({ ...form, defaultProject: e.target.value })
              }
              placeholder={pick('留空则使用服务端默认项目', 'Leave blank to use server default')}
            />
          </div>

          {draftHealth && (
            <div
              className={`rounded-[5px] px-3 py-2 text-[12px] ${
                draftHealth.status === 'connected'
                  ? 'bg-[var(--sage-soft)] text-[var(--sage)]'
                  : 'bg-[var(--crimson-soft)] text-[var(--crimson)]'
              }`}
            >
              {draftHealth.status === 'connected' ? (
                <span>
                  {pick('连接成功：', 'Connected to ')}
                  {draftHealth.capabilities?.serverName}{' '}
                  {draftHealth.capabilities?.serverVersion} (
                  {draftHealth.capabilities?.availableTools.length}{' '}
                  {pick('个工具', 'tools')} · {draftHealth.latencyMs}ms)
                </span>
              ) : (
                <span>
                  {pick('连接失败：', 'Connection failed: ')}
                  {draftHealth.error}
                </span>
              )}
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-[var(--hairline)]">
            <Button
              variant="secondary"
              disabled={testingDraft || !form.url.trim() || form.keepExistingAuth}
              onClick={() => void handleTestDraft()}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${testingDraft ? 'animate-spin' : ''}`}
              />
              {pick('测试连接', 'Test Connection')}
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={() => setFormOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={saveMutation.isPending}
              >
                {saveMutation.isPending
                  ? t('common.saving')
                  : pick('保存连接', 'Save Connection')}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Create Project Modal */}
      <Modal
        open={Boolean(projectModalConn)}
        onClose={() => setProjectModalConn(null)}
        title={pick('新建 Basic Memory 项目', 'Create Basic Memory Project')}
        subtitle={pick(
          '调用当前服务端的 bm_project_create 工具创建项目。',
          'Calls bm_project_create on the active Basic Memory server.',
        )}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createProjectMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
              {pick('项目名称', 'Project name')}
            </label>
            <Input
              required
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              placeholder="e.g. research-notes"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1">
              {pick('服务端存储路径', 'Server storage path')}
            </label>
            <Input
              required
              value={newProjPath}
              onChange={(e) => setNewProjPath(e.target.value)}
              placeholder="e.g. /data/research-notes or ~/basic-memory/research"
            />
          </div>
          <label className="flex items-center gap-2 text-[12.5px] text-[var(--ink-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={newProjDefault}
              onChange={(e) => setNewProjDefault(e.target.checked)}
            />
            {pick('设为服务端默认项目', 'Set as server default project')}
          </label>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--hairline)]">
            <Button
              variant="ghost"
              onClick={() => setProjectModalConn(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={createProjectMutation.isPending}
            >
              {createProjectMutation.isPending
                ? t('common.creating')
                : pick('创建项目', 'Create Project')}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
