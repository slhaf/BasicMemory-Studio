import React, { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api/client';
import { AccessGate } from './components/auth/AccessGate';
import { WorkbenchShell } from './components/shell/WorkbenchShell';
import { Spinner } from './components/ui/Primitives';
import { useI18n } from './i18n';

export function App() {
  const queryClient = useQueryClient();
  const { locale, t } = useI18n();

  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  }, [locale]);

  const authQuery = useQuery({
    queryKey: ['auth-status'],
    queryFn: api.getAuthStatus,
    retry: 1,
  });

  if (authQuery.isLoading) {
    return (
      <div className="h-screen flex items-center justify-center bg-[var(--parchment-canvas)]">
        <Spinner label={t('auth.connecting')} />
      </div>
    );
  }

  if (authQuery.isError || !authQuery.data) {
    return (
      <div className="h-screen flex items-center justify-center bg-[var(--parchment-canvas)] p-6 text-center">
        <div>
          <div className="text-[15px] font-semibold text-[var(--ink-primary)]">
            {t('auth.unreachableTitle')}
          </div>
          <p className="text-[12.5px] text-[var(--ink-tertiary)] mt-1">
            {t('auth.unreachableDesc')}
          </p>
        </div>
      </div>
    );
  }

  if (authQuery.data.required && !authQuery.data.authenticated) {
    return (
      <AccessGate
        onUnlocked={() => {
          void queryClient.invalidateQueries({ queryKey: ['auth-status'] });
        }}
      />
    );
  }

  return (
    <WorkbenchShell
      authStatus={authQuery.data}
      onLoggedOut={() => {
        void queryClient.invalidateQueries({ queryKey: ['auth-status'] });
      }}
    />
  );
}
