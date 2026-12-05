import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useCallback, useState } from 'react';
import { DashboardView } from './components/DashboardView';
import { DecodeView } from './components/DecodeView';
import { EncodeView } from './components/EncodeView';
import { Navbar } from './components/Navbar';
import type { DashboardStats, NavPage, ToastNotice } from './types/steganography';

const STATS_STORAGE_KEY = 'ciphersteg_stats_v1';

const DEFAULT_STATS: DashboardStats = {
  totalEncoded: 0,
  totalDecoded: 0,
  maxCapacityObservedBytes: 0,
  supportedFormats: ['PNG', 'BMP'],
  maxUploadMb: 50,
  overheadBytes: 10,
};

function loadSavedStats(): DashboardStats {
  try {
    const raw = window.localStorage.getItem(STATS_STORAGE_KEY);
    if (!raw) return DEFAULT_STATS;
    const parsed = JSON.parse(raw) as Partial<DashboardStats>;
    return {
      ...DEFAULT_STATS,
      totalEncoded: typeof parsed.totalEncoded === 'number' ? parsed.totalEncoded : 0,
      totalDecoded: typeof parsed.totalDecoded === 'number' ? parsed.totalDecoded : 0,
      maxCapacityObservedBytes:
        typeof parsed.maxCapacityObservedBytes === 'number'
          ? parsed.maxCapacityObservedBytes
          : 0,
    };
  } catch {
    return DEFAULT_STATS;
  }
}

export default function App() {
  const [activePage, setActivePage] = useState<NavPage>('home');
  const [stats, setStats] = useState<DashboardStats>(loadSavedStats);
  const [prefilledDecodeFile, setPrefilledDecodeFile] = useState<File | null>(null);
  const [notices, setNotices] = useState<ToastNotice[]>([]);

  const updateStats = useCallback((updater: (prev: DashboardStats) => DashboardStats) => {
    setStats((prev) => {
      const next = updater(prev);
      try {
        window.localStorage.setItem(
          STATS_STORAGE_KEY,
          JSON.stringify({
            totalEncoded: next.totalEncoded,
            totalDecoded: next.totalDecoded,
            maxCapacityObservedBytes: next.maxCapacityObservedBytes,
          }),
        );
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const handleRecordInspect = useCallback(
    (maxMessageBytes: number) => {
      updateStats((prev) => ({
        ...prev,
        maxCapacityObservedBytes: Math.max(prev.maxCapacityObservedBytes, maxMessageBytes),
      }));
    },
    [updateStats],
  );

  const handleRecordEncode = useCallback(
    (maxMessageBytes: number) => {
      updateStats((prev) => ({
        ...prev,
        totalEncoded: prev.totalEncoded + 1,
        maxCapacityObservedBytes: Math.max(prev.maxCapacityObservedBytes, maxMessageBytes),
      }));
    },
    [updateStats],
  );

  const handleRecordDecode = useCallback(() => {
    updateStats((prev) => ({
      ...prev,
      totalDecoded: prev.totalDecoded + 1,
    }));
  }, [updateStats]);

  const notify = (type: ToastNotice['type'], message: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setNotices((prev) => [...prev.slice(-2), { id, type, message }]);
    window.setTimeout(() => {
      setNotices((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  };

  const handleSendToDecoder = (file: File) => {
    setPrefilledDecodeFile(file);
    setActivePage('decode');
  };

  return (
    <div className="cyber-grid-bg flex min-h-screen flex-col bg-[#070B14] text-slate-100">
      <Navbar activePage={activePage} onNavigate={setActivePage} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        {activePage === 'home' && (
          <DashboardView stats={stats} onNavigate={setActivePage} />
        )}
        {activePage === 'encode' && (
          <EncodeView
            onRecordInspect={handleRecordInspect}
            onRecordEncode={handleRecordEncode}
            onNotify={notify}
            onSendToDecoder={handleSendToDecoder}
          />
        )}
        {activePage === 'decode' && (
          <DecodeView
            prefilledFile={prefilledDecodeFile}
            onConsumePrefilled={() => setPrefilledDecodeFile(null)}
            onRecordDecode={handleRecordDecode}
            onNotify={notify}
          />
        )}
      </main>

      <footer className="border-t border-slate-800/80 bg-[#070B14]/90">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-5 text-xs text-slate-500 sm:px-6">
          <span>CipherSteg · Image Steganography</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setActivePage('encode')}
              className="cursor-pointer transition-colors hover:text-slate-300"
            >
              Encode Image
            </button>
            <button
              type="button"
              onClick={() => setActivePage('decode')}
              className="cursor-pointer transition-colors hover:text-slate-300"
            >
              Decode Image
            </button>
          </div>
        </div>
      </footer>

      {notices.length > 0 && (
        <div
          aria-live="polite"
          className="fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2"
        >
          {notices.map((notice) => (
            <div
              key={notice.id}
              className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-xs shadow-lg backdrop-blur-md ${
                notice.type === 'success'
                  ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-100'
                  : notice.type === 'error'
                    ? 'border-rose-500/40 bg-rose-950/90 text-rose-100'
                    : 'border-cyan-500/40 bg-slate-900/95 text-cyan-100'
              }`}
            >
              {notice.type === 'success' && (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              )}
              {notice.type === 'error' && (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              )}
              {notice.type === 'info' && (
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              )}
              <span className="flex-1 leading-relaxed">{notice.message}</span>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() =>
                  setNotices((prev) => prev.filter((item) => item.id !== notice.id))
                }
                className="cursor-pointer text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
