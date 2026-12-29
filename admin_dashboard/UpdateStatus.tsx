import { useEffect, useState } from 'react';

type UpdateStatus = {
  state: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error';
  message: string;
  version?: string;
};

const initialStatus: UpdateStatus = {
  state: 'idle',
  message: 'Updates are checked automatically.',
};

/** Displays the native Electron updater state only when an update is available, downloading, or ready. */
export function UpdateStatusIndicator() {
  const [status, setStatus] = useState<UpdateStatus>(initialStatus);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);

  useEffect(() => {
    const ipcRenderer = (window as any).require?.('electron')?.ipcRenderer;
    if (!ipcRenderer) return;

    ipcRenderer.invoke('updater:get-status').then(setStatus).catch(() => undefined);
    const onStatus = (_event: unknown, nextStatus: UpdateStatus) => setStatus(nextStatus);
    ipcRenderer.on('updater:status', onStatus);
    return () => ipcRenderer.removeListener('updater:status', onStatus);
  }, []);

  if (status.state !== 'available' && status.state !== 'downloading' && status.state !== 'ready') {
    return null;
  }
  if (status.version && dismissedVersion === status.version && status.state === 'available') {
    return null;
  }

  const color = status.state === 'ready' ? '#059669' : '#0284c7';

  return (
    <div
      title={status.message}
      style={{
        position: 'fixed',
        right: 24,
        bottom: 20,
        zIndex: 1000,
        maxWidth: 320,
        padding: '8px 12px',
        borderRadius: 10,
        background: 'rgba(255,255,255,0.96)',
        boxShadow: '0 4px 16px rgba(15,23,42,0.15)',
        color,
        fontSize: 12,
        fontWeight: 600,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
      }}
    >
      <span>{status.message}</span>
      {status.state === 'available' && (
        <button
          type="button"
          onClick={() => setDismissedVersion(status.version || '__dismissed__')}
          aria-label="Dismiss update notice"
          style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: 14, lineHeight: 1 }}
        >
          ×
        </button>
      )}
    </div>
  );
}
