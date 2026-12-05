import { Columns2, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import type { EncodeMetrics } from '../types/steganography';
import { formatBytes } from '../utils/imageHelpers';

interface ImageComparisonProps {
  originalUrl: string;
  encodedUrl: string;
  metrics: EncodeMetrics;
}

export function ImageComparison({
  originalUrl,
  encodedUrl,
  metrics,
}: ImageComparisonProps) {
  const [mode, setMode] = useState<'side-by-side' | 'slider'>('side-by-side');
  const [splitPercent, setSplitPercent] = useState(50);

  return (
    <section className="glass-surface rounded-xl border border-slate-800 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h3 className="text-base font-semibold text-white">
            Original vs. Encoded Image Comparison
          </h3>
          <p className="mt-0.5 text-sm text-slate-400">
            Inspect the original and encoded PNG output side by side or with the split slider.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Comparison view mode"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#070B14] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'side-by-side'}
            onClick={() => setMode('side-by-side')}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              mode === 'side-by-side'
                ? 'bg-slate-800 text-cyan-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Columns2 className="h-3.5 w-3.5" />
            Side-by-Side
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'slider'}
            onClick={() => setMode('slider')}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              mode === 'slider'
                ? 'bg-slate-800 text-cyan-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Split Slider
          </button>
        </div>
      </div>

      {mode === 'side-by-side' ? (
        <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
          <div>
            <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
              <span className="font-medium text-slate-200">Original Carrier</span>
              <span className="font-mono tabular-nums">
                {metrics.width} × {metrics.height} · {metrics.inputFormat}
              </span>
            </div>
            <div className="overflow-hidden rounded-lg border border-slate-800 bg-[#070B14]">
              <img
                src={originalUrl}
                alt="Original carrier image before steganographic encoding"
                referrerPolicy="no-referrer"
                className="h-64 w-full object-contain"
              />
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
              <span className="font-medium text-emerald-300">Encoded PNG Output</span>
              <span className="font-mono tabular-nums">
                {metrics.width} × {metrics.height} · {formatBytes(metrics.encodedPngBytes)}
              </span>
            </div>
            <div className="overflow-hidden rounded-lg border border-emerald-500/35 bg-[#070B14]">
              <img
                src={encodedUrl}
                alt="Encoded PNG image containing encrypted hidden payload"
                referrerPolicy="no-referrer"
                className="h-64 w-full object-contain"
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
            <span>Left: Original Carrier</span>
            <span className="font-mono tabular-nums text-cyan-300">
              Split {splitPercent}%
            </span>
            <span className="text-emerald-300">Right: Encoded PNG</span>
          </div>

          <div className="relative h-72 w-full select-none overflow-hidden rounded-lg border border-slate-800 bg-[#070B14] sm:h-80">
            <img
              src={encodedUrl}
              alt="Encoded steganography output"
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-contain"
            />
            <div
              className="absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
            >
              <img
                src={originalUrl}
                alt="Original carrier image"
                referrerPolicy="no-referrer"
                className="h-full w-full object-contain"
              />
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-cyan-400"
              style={{ left: `${splitPercent}%` }}
            />
          </div>

          <div className="mt-3">
            <label htmlFor="comparison-slider" className="sr-only">
              Adjust image comparison split position
            </label>
            <input
              id="comparison-slider"
              type="range"
              min={0}
              max={100}
              value={splitPercent}
              onChange={(e) => setSplitPercent(Number(e.target.value))}
              className="w-full cursor-pointer accent-cyan-400"
            />
          </div>
        </div>
      )}

      <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-slate-800/80 pt-4 sm:grid-cols-4">
        <div>
          <dt className="text-xs text-slate-400">PSNR Quality</dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-emerald-300 tabular-nums">
            {metrics.psnrDb} dB
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-400">LSBs Modified</dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
            {metrics.bitsModified.toLocaleString()} / {metrics.bitsEmbedded.toLocaleString()}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-400">Channel Impact</dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-cyan-300 tabular-nums">
            {metrics.modificationRatePercent}%
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-400">Mean Squared Error</dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
            {metrics.mse}
          </dd>
        </div>
      </dl>
    </section>
  );
}
