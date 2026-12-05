import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  Lock,
  RotateCcw,
  Sparkles,
  Unlock,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  DashboardStats,
  EncodeApiResponse,
  InspectImageResponse,
  ToastNotice,
} from '../types/steganography';
import {
  convertImageAssetToLosslessPngFile,
  dataUrlToPngFile,
  evaluatePasswordStrength,
  formatBytes,
  getUtf8ByteLength,
  validateClientImageFile,
} from '../utils/imageHelpers';
import { ImageComparison } from './ImageComparison';

interface EncodeViewProps {
  onStatsUpdate: (stats: DashboardStats) => void;
  onNotify: (type: ToastNotice['type'], message: string) => void;
  onSendToDecoder: (file: File) => void;
}

const SAMPLE_CARRIERS = [
  {
    id: 'alpine',
    label: 'Alpine Lake (PNG)',
    url: '/src/assets/images/carrier_alpine_lake_1796484775504.jpg',
    filename: 'alpine_lake_carrier.png',
  },
  {
    id: 'optics',
    label: 'Fiber Optics (PNG)',
    url: '/src/assets/images/carrier_server_optics_1796484775994.jpg',
    filename: 'fiber_optics_carrier.png',
  },
];

export function EncodeView({
  onStatsUpdate,
  onNotify,
  onSendToDecoder,
}: EncodeViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [inspectInfo, setInspectInfo] = useState<InspectImageResponse | null>(null);
  const [isInspecting, setIsInspecting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [message, setMessage] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [isEncoding, setIsEncoding] = useState(false);
  const [encodeStage, setEncodeStage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [encodeResult, setEncodeResult] = useState<EncodeApiResponse | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const messageBytes = getUtf8ByteLength(message);
  const extraCryptoOverhead = password.length > 0 ? 44 : 0;
  const effectiveOverheadBytes = (inspectInfo?.overheadBytes ?? 10) + extraCryptoOverhead;
  const maxMessageBytes = inspectInfo
    ? Math.max(0, inspectInfo.totalCapacityBytes - effectiveOverheadBytes)
    : 0;
  const remainingBytes = inspectInfo ? maxMessageBytes - messageBytes : 0;
  const usagePercent =
    inspectInfo && maxMessageBytes > 0
      ? Math.min(100, (messageBytes / maxMessageBytes) * 100)
      : 0;
  const exceedsCapacity = inspectInfo !== null && messageBytes > maxMessageBytes;
  const passwordStrength = evaluatePasswordStrength(password);

  const inspectCarrierFile = async (file: File) => {
    const clientError = validateClientImageFile(file);
    if (clientError) {
      setErrorMessage(clientError);
      onNotify('error', clientError);
      return;
    }

    setErrorMessage(null);
    setEncodeResult(null);
    setSelectedFile(file);
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return objectUrl;
    });

    setIsInspecting(true);
    try {
      const formData = new FormData();
      formData.append('image', file);
      const res = await fetch('/api/inspect', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to inspect uploaded image.');
      }
      setInspectInfo(data as InspectImageResponse);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to read image capacity.';
      setInspectInfo(null);
      setSelectedFile(null);
      setErrorMessage(msg);
      onNotify('error', msg);
    } finally {
      setIsInspecting(false);
    }
  };

  const handleLoadSample = async (sample: (typeof SAMPLE_CARRIERS)[number]) => {
    setErrorMessage(null);
    setIsInspecting(true);
    try {
      const file = await convertImageAssetToLosslessPngFile(sample.url, sample.filename);
      await inspectCarrierFile(file);
      onNotify('info', `Loaded sample lossless PNG carrier (${sample.filename}).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not prepare sample image.';
      setErrorMessage(msg);
      setIsInspecting(false);
    }
  };

  const handleEncode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!selectedFile || !inspectInfo) {
      setErrorMessage('Please upload a valid PNG or BMP carrier image first.');
      return;
    }
    if (!message.trim() && message.length === 0) {
      setErrorMessage('Please enter a secret message to hide.');
      return;
    }
    if (exceedsCapacity) {
      setErrorMessage(
        `Message exceeds carrier capacity by ${Math.abs(remainingBytes).toLocaleString()} bytes.`,
      );
      return;
    }

    setIsEncoding(true);
    setEncodeStage(
      password
        ? 'Encrypting message and preparing encoded image...'
        : 'Embedding message into image...',
    );

    const stageTimer = window.setTimeout(() => {
      setEncodeStage('Finalizing lossless PNG output...');
    }, 350);

    try {
      const formData = new FormData();
      formData.append('image', selectedFile);
      formData.append('message', message);
      formData.append('password', password);

      const res = await fetch('/api/encode', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to encode message into image.');
      }

      const payload = data as EncodeApiResponse;
      setEncodeResult(payload);
      onStatsUpdate(payload.dashboardStats);
      onNotify('success', 'Secret message encrypted and embedded into lossless PNG.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Encoding failed.';
      setErrorMessage(msg);
      onNotify('error', msg);
    } finally {
      window.clearTimeout(stageTimer);
      setIsEncoding(false);
      setEncodeStage('');
    }
  };

  const handleDownload = () => {
    if (!encodeResult) return;
    const baseName = selectedFile?.name.replace(/\.(png|bmp)$/i, '') || 'stego_image';
    const link = document.createElement('a');
    link.href = encodeResult.encodedImageDataUrl;
    link.download = `${baseName}_encoded.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    onNotify('success', 'Downloaded encoded lossless PNG.');
  };

  const handleVerifyInDecoder = async () => {
    if (!encodeResult) return;
    const baseName = selectedFile?.name.replace(/\.(png|bmp)$/i, '') || 'stego_image';
    const file = await dataUrlToPngFile(
      encodeResult.encodedImageDataUrl,
      `${baseName}_encoded.png`,
    );
    onSendToDecoder(file);
  };

  const handleReset = () => {
    setSelectedFile(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setInspectInfo(null);
    setMessage('');
    setPassword('');
    setErrorMessage(null);
    setEncodeResult(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Encode &amp; Encrypt Message
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Upload a lossless PNG or BMP carrier image, enter your confidential text and
            passphrase, and download the steganographic PNG output.
          </p>
        </div>

        <button
          type="button"
          onClick={handleReset}
          className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:bg-slate-800 hover:text-white whitespace-nowrap shrink-0"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Workspace
        </button>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3.5 text-sm text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      <form onSubmit={handleEncode} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-5">
          <div className="glass-surface rounded-xl border border-slate-800 p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white">1. Carrier Image</h2>
              <span className="text-xs text-slate-400">PNG / BMP · Max 50 MB</span>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) void inspectCarrierFile(dropped);
              }}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              role="button"
              tabIndex={0}
              aria-label="Upload original PNG or BMP carrier image"
              className={`mt-3 flex min-h-52 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed p-4 text-center transition-colors ${
                isDragging
                  ? 'border-cyan-400 bg-cyan-500/10'
                  : 'border-slate-700 bg-[#070B14]/70 hover:border-slate-500'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".png,.bmp,image/png,image/bmp"
                className="sr-only"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  if (chosen) void inspectCarrierFile(chosen);
                }}
              />

              {isInspecting ? (
                <div className="flex flex-col items-center gap-2 text-cyan-300">
                  <Loader2 className="h-7 w-7 animate-spin" />
                  <span className="text-xs font-medium">
                    Inspecting carrier dimensions and capacity...
                  </span>
                </div>
              ) : previewUrl && selectedFile ? (
                <div className="w-full space-y-3">
                  <img
                    src={previewUrl}
                    alt="Selected original carrier preview"
                    referrerPolicy="no-referrer"
                    className="mx-auto max-h-48 w-full rounded object-contain"
                  />
                  <div className="text-xs text-slate-300">
                    <span className="font-medium text-white">{selectedFile.name}</span>
                    <span className="mx-1.5 text-slate-500">·</span>
                    <span className="font-mono tabular-nums">
                      {formatBytes(selectedFile.size)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-lg bg-slate-800/90 text-cyan-300">
                    <Upload className="h-5 w-5" />
                  </div>
                  <p className="text-sm font-medium text-slate-200">
                    Drop a PNG or BMP image here, or click to browse
                  </p>
                  <p className="text-xs text-slate-500">
                    Lossless formats preserve exact pixel LSB values
                  </p>
                </div>
              )}
            </div>

            <div className="mt-4">
              <p className="text-xs text-slate-400">Or test immediately with a sample PNG:</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {SAMPLE_CARRIERS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    disabled={isInspecting}
                    onClick={() => void handleLoadSample(sample)}
                    className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/50 hover:text-cyan-200 disabled:opacity-50"
                  >
                    <ImagePlus className="h-3.5 w-3.5 text-cyan-400" />
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {inspectInfo && (
            <div className="glass-surface rounded-xl border border-slate-800 p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">Capacity Analysis</h3>
                <span className="font-mono text-xs text-cyan-300 tabular-nums">
                  {inspectInfo.width} × {inspectInfo.height} px · {inspectInfo.format}
                </span>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-slate-400">Total Capacity</dt>
                  <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                    {formatBytes(inspectInfo.totalCapacityBytes)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Reserved Overhead</dt>
                  <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-300 tabular-nums">
                    {effectiveOverheadBytes} B
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Max Secret Message</dt>
                  <dd className="mt-0.5 font-mono text-sm font-semibold text-emerald-300 tabular-nums">
                    {inspectInfo.maxMessageBytes.toLocaleString()} B
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Current Message Size</dt>
                  <dd
                    className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                      exceedsCapacity ? 'text-rose-400' : 'text-cyan-300'
                    }`}
                  >
                    {messageBytes.toLocaleString()} B
                  </dd>
                </div>
              </dl>

              <div className="mt-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className={exceedsCapacity ? 'text-rose-400' : 'text-slate-400'}>
                    {exceedsCapacity
                      ? `Exceeds capacity by ${Math.abs(remainingBytes).toLocaleString()} bytes`
                      : `${remainingBytes.toLocaleString()} bytes remaining`}
                  </span>
                  <span className="font-mono text-slate-300 tabular-nums">
                    {usagePercent.toFixed(1)}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full transition-all duration-150 ${
                      exceedsCapacity ? 'bg-rose-500' : 'bg-emerald-400'
                    }`}
                    style={{ width: `${usagePercent}%` }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-5 lg:col-span-7">
          <div className="glass-surface rounded-xl border border-slate-800 p-5 sm:p-6">
            <h2 className="text-sm font-semibold text-white">
              2. Secret Message
            </h2>

            <div className="mt-4 space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="secret-message"
                    className="text-xs font-medium text-slate-300"
                  >
                    Secret Message (UTF-8)
                  </label>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {message.length.toLocaleString()} chars · {messageBytes.toLocaleString()}{' '}
                    bytes
                  </span>
                </div>
                <textarea
                  id="secret-message"
                  rows={6}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Enter the secret message you want to hide inside the image..."
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#070B14] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="encode-password"
                  className="block text-xs font-medium text-slate-300"
                >
                  Optional Password (leave blank to decode without a password)
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="encode-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Optional — leave empty for passwordless decoding"
                    className="w-full rounded-lg border border-slate-700 bg-[#070B14] py-2.5 pr-11 pl-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex w-10 cursor-pointer items-center justify-center text-slate-400 hover:text-slate-200"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {password.length > 0 && (
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <div className="grid flex-1 grid-cols-4 gap-1.5">
                      {[1, 2, 3, 4].map((level) => (
                        <div
                          key={level}
                          className={`h-1.5 rounded-full transition-colors ${
                            passwordStrength.score >= level
                              ? passwordStrength.barClass
                              : 'bg-slate-800'
                          }`}
                        />
                      ))}
                    </div>
                    <span className={`text-xs ${passwordStrength.textClass}`}>
                      {passwordStrength.label}
                    </span>
                  </div>
                )}
              </div>

              {isEncoding && (
                <div
                  role="status"
                  className="flex items-center gap-3 rounded-lg border border-cyan-500/30 bg-cyan-950/30 px-4 py-3 text-xs text-cyan-200"
                >
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cyan-400" />
                  <span>{encodeStage}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={
                    isEncoding ||
                    isInspecting ||
                    !selectedFile ||
                    exceedsCapacity ||
                    message.length === 0
                  }
                  className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  {isEncoding ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Lock className="h-4 w-4" />
                  )}
                  {isEncoding ? 'Encoding...' : 'Encode Image'}
                </button>
              </div>
            </div>
          </div>

          {encodeResult && (
            <div className="glass-surface rounded-xl border border-emerald-500/35 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                  <div>
                    <h3 className="text-base font-semibold text-white">
                      Encoded PNG Ready
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Hidden{' '}
                      <span className="font-mono text-slate-200 tabular-nums">
                        {encodeResult.metrics.messageBytes.toLocaleString()}
                      </span>{' '}
                      bytes of message data inside the PNG output.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-4 w-4" />
                    Download Encoded PNG
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleVerifyInDecoder()}
                    className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/20 whitespace-nowrap shrink-0"
                  >
                    <Unlock className="h-4 w-4" />
                    Verify in Decoder
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </form>

      {encodeResult && (
        <ImageComparison
          originalUrl={encodeResult.originalImageDataUrl}
          encodedUrl={encodeResult.encodedImageDataUrl}
          metrics={encodeResult.metrics}
        />
      )}

      {!encodeResult && (
        <div className="flex items-center gap-2.5 text-xs text-slate-500">
          <Sparkles className="h-3.5 w-3.5 text-slate-500" />
          <span>
            Always share the encoded image as a PNG file so the hidden message stays intact.
          </span>
        </div>
      )}
    </div>
  );
}
