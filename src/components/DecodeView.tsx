import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Unlock,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  DashboardStats,
  DecodeApiResponse,
  ToastNotice,
} from '../types/steganography';
import { uploadAndProcessImage } from '../utils/apiClient';
import { formatBytes, validateClientImageFile } from '../utils/imageHelpers';

interface DecodeViewProps {
  prefilledFile: File | null;
  onConsumePrefilled: () => void;
  onStatsUpdate: (stats: DashboardStats) => void;
  onNotify: (type: ToastNotice['type'], message: string) => void;
}

export function DecodeView({
  prefilledFile,
  onConsumePrefilled,
  onStatsUpdate,
  onNotify,
}: DecodeViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [showOptionalPassword, setShowOptionalPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [showPasswordText, setShowPasswordText] = useState(false);

  const [isDecoding, setIsDecoding] = useState(false);
  const [decodeStage, setDecodeStage] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [decodeResult, setDecodeResult] = useState<DecodeApiResponse | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const loadFile = (file: File) => {
    const clientError = validateClientImageFile(file, true);
    if (clientError) {
      setErrorMessage(clientError);
      onNotify('error', clientError);
      return;
    }

    setErrorMessage(null);
    setDecodeResult(null);
    setSelectedFile(file);
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return objectUrl;
    });
  };

  useEffect(() => {
    if (prefilledFile) {
      loadFile(prefilledFile);
      onConsumePrefilled();
    }
  }, [prefilledFile]);

  const handleDecode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setDecodeResult(null);

    if (!selectedFile) {
      setErrorMessage('Please upload an encoded PNG or BMP image.');
      return;
    }

    setIsDecoding(true);
    setDecodeStage('Extracting hidden message from image...');
    try {
      const extraFields: Record<string, string> = {};
      if (password.length > 0) {
        extraFields.password = password;
      }

      const payload = await uploadAndProcessImage<DecodeApiResponse>(
        '/api/decode',
        selectedFile,
        extraFields,
        true,
        (status) => setDecodeStage(status),
      );
      setDecodeResult(payload);
      onStatsUpdate(payload.dashboardStats);
      onNotify('success', 'Hidden message extracted from image.');
    } catch (err) {
      const typedErr = err as Error & { passwordRequired?: boolean };
      if (typedErr.passwordRequired) {
        setShowOptionalPassword(true);
      }
      const msg = typedErr instanceof Error ? typedErr.message : 'Decoding failed.';
      setErrorMessage(msg);
      onNotify('error', msg);
    } finally {
      setIsDecoding(false);
      setDecodeStage('');
    }
  };

  const handleCopy = async () => {
    if (!decodeResult) return;
    try {
      await navigator.clipboard.writeText(decodeResult.message);
      setCopied(true);
      onNotify('success', 'Extracted message copied to clipboard.');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('error', 'Clipboard access was denied by the browser.');
    }
  };

  const handleReset = () => {
    setSelectedFile(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setPassword('');
    setShowOptionalPassword(false);
    setErrorMessage(null);
    setDecodeResult(null);
    setCopied(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Decode Image
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Upload an encoded PNG or BMP image to extract its hidden message directly.
          </p>
        </div>

        <button
          type="button"
          onClick={handleReset}
          className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:bg-slate-800 hover:text-white whitespace-nowrap shrink-0"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Decoder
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <form onSubmit={handleDecode} className="space-y-5 lg:col-span-5">
          <div className="glass-surface rounded-xl border border-slate-800 p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white">1. Encoded Image</h2>
              <span className="text-xs text-slate-400">PNG / BMP / JPEG · Max 50 MB</span>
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
                if (dropped) loadFile(dropped);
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
              aria-label="Upload encoded PNG or BMP image"
              className={`mt-3 flex min-h-52 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed p-4 text-center transition-colors ${
                isDragging
                  ? 'border-cyan-400 bg-cyan-500/10'
                  : 'border-slate-700 bg-[#070B14]/70 hover:border-slate-500'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".png,.bmp,.jpg,.jpeg,image/png,image/bmp,image/jpeg"
                className="sr-only"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  if (chosen) loadFile(chosen);
                }}
              />

              {previewUrl && selectedFile ? (
                <div className="w-full space-y-3">
                  <img
                    src={previewUrl}
                    alt="Selected encoded carrier preview"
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
                    Drop an encoded image here, or click to browse
                  </p>
                  <p className="text-xs text-slate-500">
                    Supports images encoded across common steganography tools
                  </p>
                </div>
              )}
            </div>

            <div className="mt-4">
              {!showOptionalPassword ? (
                <button
                  type="button"
                  onClick={() => setShowOptionalPassword(true)}
                  className="cursor-pointer text-xs font-medium text-slate-400 underline-offset-4 hover:text-cyan-300 hover:underline"
                >
                  Image protected with a password? Enter optional password
                </button>
              ) : (
                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="decode-password"
                      className="block text-xs font-medium text-slate-300"
                    >
                      Optional Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setPassword('');
                        setShowOptionalPassword(false);
                      }}
                      className="cursor-pointer text-xs text-slate-500 hover:text-slate-300"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="relative mt-1.5">
                    <input
                      id="decode-password"
                      type={showPasswordText ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      placeholder="Leave blank if no password was set"
                      className="w-full rounded-lg border border-slate-700 bg-[#070B14] py-2.5 pr-11 pl-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasswordText((prev) => !prev)}
                      aria-label={showPasswordText ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-0 flex w-10 cursor-pointer items-center justify-center text-slate-400 hover:text-slate-200"
                    >
                      {showPasswordText ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {isDecoding && (
              <div
                role="status"
                className="mt-4 flex items-center gap-3 rounded-lg border border-cyan-500/30 bg-cyan-950/30 px-4 py-3 text-xs text-cyan-200"
              >
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cyan-400" />
                <span>{decodeStage || 'Extracting hidden message from image...'}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isDecoding || !selectedFile}
              className="mt-5 inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-cyan-400 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isDecoding ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Unlock className="h-4 w-4" />
              )}
              {isDecoding ? 'Decoding...' : 'Decode Image'}
            </button>
          </div>
        </form>

        <div className="lg:col-span-7">
          <div className="glass-surface flex h-full flex-col justify-between rounded-xl border border-slate-800 p-5 sm:p-6">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    2. Extracted Secret Message
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    The hidden message inside the image appears here once decoded.
                  </p>
                </div>

                {decodeResult && (
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/50 hover:text-cyan-200 whitespace-nowrap shrink-0"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy Message
                      </>
                    )}
                  </button>
                )}
              </div>

              {decodeResult ? (
                <div className="mt-5 space-y-4">
                  <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Message extracted successfully</span>
                  </div>

                  <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-emerald-500/30 bg-[#070B14] p-4 font-mono text-sm leading-relaxed text-slate-100">
                    {decodeResult.message}
                  </pre>
                </div>
              ) : (
                <div className="mt-8 flex min-h-56 flex-col items-center justify-center rounded-lg border border-dashed border-slate-800 bg-[#070B14]/45 p-6 text-center">
                  <Unlock className="h-6 w-6 text-slate-600" />
                  <p className="mt-3 text-sm font-medium text-slate-300">
                    No extracted message yet
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-slate-500">
                    Select an encoded PNG or BMP image and click Decode Image to reveal
                    its hidden text.
                  </p>
                </div>
              )}
            </div>

            {decodeResult && (
              <dl className="mt-6 grid grid-cols-3 gap-4 border-t border-slate-800/80 pt-4 text-xs">
                <div>
                  <dt className="text-slate-400">Detected Source</dt>
                  <dd className="mt-0.5 truncate font-mono text-sm font-semibold text-slate-100">
                    {decodeResult.metrics.detectedFormat || decodeResult.metrics.inputFormat}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Resolution</dt>
                  <dd className="mt-0.5 font-mono text-sm font-semibold text-cyan-300 tabular-nums">
                    {decodeResult.metrics.width > 0
                      ? `${decodeResult.metrics.width} × ${decodeResult.metrics.height}`
                      : decodeResult.metrics.inputFormat}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Message Size</dt>
                  <dd className="mt-0.5 font-mono text-sm font-semibold text-emerald-300 tabular-nums">
                    {decodeResult.metrics.messageBytes.toLocaleString()} B
                  </dd>
                </div>
              </dl>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
