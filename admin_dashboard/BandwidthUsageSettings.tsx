import React, { useEffect, useState } from 'react';
import { Gauge, RefreshCw } from 'lucide-react';
import { apiService, apiErrorMessage, BandwidthReport } from './src/services/api.service';

const FEATURE_LABELS: Record<string, string> = {
  'ai:gemini': 'AI analysis (screenshots sent to Google)',
  'ws:live-monitor': 'Live Monitor updates',
  'ws:camera': 'Camera view',
  'db:idle-images': 'Idle report pictures saved',
  'http:tracking': 'Activity tracking & productivity pages',
  'http:idle-reports': 'Idle Alert Report',
  'http:screenshots': 'Screenshots',
  'http:monitor': 'Live Monitor pages',
  'http:notifications': 'Notifications',
  'http:tasks': 'Tasks & task sheets',
  'http:lead-sheets': 'Lead sheets',
};

const label = (key: string) => FEATURE_LABELS[key] || key.replace(/^http:/, 'Pages: ').replace(/^ws:/, 'Live updates: ');
const fmt = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`);

/**
 * Manager Settings card: what the backend sends out (Render bills outgoing
 * bandwidth at about $0.15/GB) per feature, so a spike is seen early.
 * Measured by the server itself - an estimate, Render's invoice is final.
 */
export const BandwidthUsageSettings: React.FC = () => {
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<BandwidthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = (d = days) => {
    setLoading(true);
    apiService
      .getBandwidthReport(d)
      .then((res: any) => {
        setReport(res?.data ?? res);
        setError(null);
      })
      .catch((err) => setError(apiErrorMessage(err, 'Could not load bandwidth usage.')))
      .finally(() => setLoading(false));
  };

  useEffect(() => load(days), [days]); // eslint-disable-line react-hooks/exhaustive-deps

  const maxDay = Math.max(1, ...(report?.perDay || []).map((d) => d.mb));

  return (
    <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 p-8 space-y-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-5 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center space-x-3">
          <div className="p-2.5 bg-sky-50 dark:bg-sky-950/50 rounded-2xl text-sky-600">
            <Gauge className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-sm text-slate-800 dark:text-white">Bandwidth Usage (server)</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Data the server sends out - what Render bills (about $0.15 per GB). Measured by the server; Render's invoice is final.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none"
          >
            <option value={1}>Today</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
          </select>
          <button onClick={() => load()} title="Refresh" className="p-2 text-slate-400 hover:text-indigo-600 cursor-pointer">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
      {report && (
        <>
          <div className="grid grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
              <p className="text-[11px] text-slate-400">Sent out</p>
              <p className="text-xl font-extrabold text-slate-800 dark:text-white">{fmt(report.totalMb)}</p>
            </div>
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
              <p className="text-[11px] text-slate-400">Estimated bandwidth cost</p>
              <p className="text-xl font-extrabold text-slate-800 dark:text-white">${report.estimatedCostUsd.toFixed(2)}</p>
            </div>
          </div>

          {report.perDay.length > 1 && (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-slate-400">Per day</p>
              {report.perDay.map((d) => (
                <div key={d.date} className="flex items-center gap-2 text-[11px]">
                  <span className="w-20 text-slate-500">{d.date.slice(5)}</span>
                  <div className="flex-1 h-2 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full bg-sky-500" style={{ width: `${(d.mb / maxDay) * 100}%` }} />
                  </div>
                  <span className="w-20 text-right text-slate-600 dark:text-slate-300">{fmt(d.mb)}</span>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1">
            <p className="text-[11px] font-semibold text-slate-400">By feature</p>
            {report.perFeature.length === 0 ? (
              <p className="text-xs text-slate-400">Nothing measured yet.</p>
            ) : (
              report.perFeature.map((f) => (
                <div key={f.key} className="flex items-center justify-between text-xs py-1 border-b border-slate-50 dark:border-slate-800/60">
                  <span className="text-slate-600 dark:text-slate-300">{label(f.key)}</span>
                  <span className="font-semibold text-slate-800 dark:text-white">{fmt(f.mb)}</span>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default BandwidthUsageSettings;
