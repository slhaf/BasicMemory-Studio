import React, { useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { api, ApiClientError } from '../../api/client';
import { useI18n } from '../../i18n';
import { Button, Input } from '../ui/Primitives';

export function AccessGate({ onUnlocked }: { onUnlocked: () => void }) {
  const { locale, toggleLocale, t } = useI18n();
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await api.login(token.trim());
      onUnlocked();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : t('auth.failed'),
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--parchment-canvas)] p-6">
      <div className="w-full max-w-sm rounded-[8px] bg-[var(--parchment-elevated)] border border-[var(--hairline-strong)] shadow-[var(--shadow-popover)] p-6">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-[6px] bg-[var(--vermilion-soft)] text-[var(--vermilion)] flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-[15px] font-semibold text-[var(--ink-primary)] m-0">
                Basic Memory Studio
              </h1>
              <p className="text-[12px] text-[var(--ink-tertiary)] m-0">
                {t('auth.subtitle')}
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="xs"
            onClick={toggleLocale}
            className="font-mono-code text-[11px]"
          >
            {locale === 'zh' ? 'EN' : '中文'}
          </Button>
        </div>

        <p className="text-[12.5px] text-[var(--ink-secondary)] mb-4 leading-relaxed">
          {t('auth.desc')}
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="studio-access-token"
              className="block text-[12px] font-medium text-[var(--ink-secondary)] mb-1"
            >
              {t('auth.tokenLabel')}
            </label>
            <Input
              id="studio-access-token"
              type="password"
              autoFocus
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={t('auth.tokenPlaceholder')}
            />
          </div>

          {error && (
            <div className="text-[12px] text-[var(--crimson)] bg-[var(--crimson-soft)] px-2.5 py-2 rounded-[5px]">
              {error}
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            size="md"
            disabled={loading || !token.trim()}
            className="w-full"
          >
            <KeyRound className="w-3.5 h-3.5" />
            {loading ? t('auth.verifying') : t('auth.unlock')}
          </Button>
        </form>
      </div>
    </div>
  );
}
