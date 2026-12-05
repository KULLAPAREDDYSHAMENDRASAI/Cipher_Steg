import { ArrowRight, Lock, Unlock } from 'lucide-react';
import type { DashboardStats, NavPage } from '../types/steganography';
import { formatBytes } from '../utils/imageHelpers';

interface DashboardViewProps {
  stats: DashboardStats;
  onNavigate: (page: NavPage) => void;
}

const SAMPLE_HERO_IMAGE = '/src/assets/images/carrier_alpine_lake_1796484775504.jpg';

export function DashboardView({ stats, onNavigate }: DashboardViewProps) {
  return (
    <div className="space-y-10">
      <section className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
        <div className="flex flex-col justify-between rounded-xl border border-slate-800 bg-[#0B1222]/90 p-6 sm:p-8 lg:col-span-7">
          <div>
            <h1 className="max-w-2xl text-3xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-4xl lg:text-[2.5rem] lg:leading-[1.15]">
              Hide and extract secret messages inside images
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-300">
              Upload a PNG or BMP image, hide your secret message inside it, compare the
              original and encoded images side by side, and extract hidden messages
              immediately without needing a password.
            </p>
          </div>

          <div className="mt-8 space-y-5">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('encode')}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 whitespace-nowrap shrink-0"
              >
                <Lock className="h-4 w-4" />
                Encode Image
              </button>
              <button
                type="button"
                onClick={() => onNavigate('decode')}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-5 py-2.5 text-sm font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/20 whitespace-nowrap shrink-0"
              >
                <Unlock className="h-4 w-4" />
                Decode Image
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-800/80 pt-4 text-xs text-slate-400">
              <span>Optional Password</span>
              <span aria-hidden="true">·</span>
              <span>PNG &amp; BMP Input</span>
              <span aria-hidden="true">·</span>
              <span>Lossless PNG Output</span>
            </div>
          </div>
        </div>

        <div className="relative min-h-[280px] overflow-hidden rounded-xl border border-slate-800 bg-[#0B1222] lg:col-span-5">
          <img
            src={SAMPLE_HERO_IMAGE}
            alt="High-resolution twilight alpine lake landscape carrier image"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#070B14] via-[#070B14]/35 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6">
            <p className="text-sm font-medium text-white">
              Preserve visual image quality while keeping your message private.
            </p>
          </div>
        </div>
      </section>

      <section aria-label="Workspace metrics">
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="glass-surface rounded-xl border border-slate-800 p-5">
            <dt className="text-xs font-medium text-slate-400">Total Images Encoded</dt>
            <dd className="mt-2 font-mono text-2xl font-semibold text-emerald-300 tabular-nums">
              {stats.totalEncoded.toLocaleString()}
            </dd>
            <p className="mt-1 text-xs text-slate-500">Session PNG outputs</p>
          </div>

          <div className="glass-surface rounded-xl border border-slate-800 p-5">
            <dt className="text-xs font-medium text-slate-400">Total Images Decoded</dt>
            <dd className="mt-2 font-mono text-2xl font-semibold text-cyan-300 tabular-nums">
              {stats.totalDecoded.toLocaleString()}
            </dd>
            <p className="mt-1 text-xs text-slate-500">Extracted messages</p>
          </div>

          <div className="glass-surface rounded-xl border border-slate-800 p-5">
            <dt className="text-xs font-medium text-slate-400">Maximum Image Capacity</dt>
            <dd className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
              {stats.maxCapacityObservedBytes > 0
                ? formatBytes(stats.maxCapacityObservedBytes)
                : 'Up to 50 MB'}
            </dd>
            <p className="mt-1 text-xs text-slate-500">
              {stats.maxCapacityObservedBytes > 0
                ? 'Largest inspected image'
                : 'Upload an image to inspect capacity'}
            </p>
          </div>

          <div className="glass-surface rounded-xl border border-slate-800 p-5">
            <dt className="text-xs font-medium text-slate-400">Supported Image Formats</dt>
            <dd className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
              {stats.supportedFormats.join(' / ')}
            </dd>
            <p className="mt-1 text-xs text-slate-500">
              Max {stats.maxUploadMb} MB upload · PNG download
            </p>
          </div>
        </dl>
      </section>

      <section className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <button
          type="button"
          onClick={() => onNavigate('encode')}
          className="group glass-surface flex cursor-pointer flex-col justify-between rounded-xl border border-slate-800 p-6 text-left transition-colors hover:border-emerald-500/40"
        >
          <div>
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-300">
              <Lock className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-white">
              Encode Image
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Check real-time image capacity, protect your secret text with a password,
              compare original and encoded images, and download as PNG.
            </p>
          </div>
          <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-300 group-hover:text-emerald-200">
            Open Encoder
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('decode')}
          className="group glass-surface flex cursor-pointer flex-col justify-between rounded-xl border border-slate-800 p-6 text-left transition-colors hover:border-cyan-500/40"
        >
          <div>
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-cyan-500/10 text-cyan-300">
              <Unlock className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-white">
              Decode Image
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Upload an encoded PNG or BMP image, enter the password, and extract or copy
              the hidden message.
            </p>
          </div>
          <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-cyan-300 group-hover:text-cyan-200">
            Open Decoder
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>
      </section>
    </div>
  );
}
