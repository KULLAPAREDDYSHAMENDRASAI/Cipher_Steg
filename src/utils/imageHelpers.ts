export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes.toLocaleString()} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getUtf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function evaluatePasswordStrength(password: string): {
  score: number;
  label: string;
  barClass: string;
  textClass: string;
} {
  if (!password) {
    return {
      score: 0,
      label: 'Required',
      barClass: 'bg-slate-700',
      textClass: 'text-slate-400',
    };
  }

  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;

  if (score <= 1) {
    return {
      score: 1,
      label: 'Weak — use 12+ characters with mixed classes',
      barClass: 'bg-rose-500',
      textClass: 'text-rose-400',
    };
  }
  if (score === 2) {
    return {
      score: 2,
      label: 'Fair — add symbols or extra length',
      barClass: 'bg-amber-400',
      textClass: 'text-amber-300',
    };
  }
  if (score === 3) {
    return {
      score: 3,
      label: 'Strong',
      barClass: 'bg-cyan-400',
      textClass: 'text-cyan-300',
    };
  }
  return {
    score: 4,
    label: 'Very strong',
    barClass: 'bg-emerald-400',
    textClass: 'text-emerald-300',
  };
}

export async function convertImageAssetToLosslessPngFile(
  assetUrl: string,
  filename: string,
): Promise<File> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Could not load sample carrier image.'));
    img.src = assetUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas context unavailable.');
  }
  ctx.drawImage(img, 0, 0);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((result) => resolve(result), 'image/png'),
  );
  if (!blob) {
    throw new Error('Failed to export lossless PNG sample.');
  }
  return new File([blob], filename, { type: 'image/png' });
}

export async function dataUrlToPngFile(dataUrl: string, filename: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], filename, { type: 'image/png' });
}

export function validateClientImageFile(
  file: File,
  allowJpeg = false,
): string | null {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const allowed = allowJpeg ? ['png', 'bmp', 'jpg', 'jpeg'] : ['png', 'bmp'];
  if (!allowed.includes(ext)) {
    return allowJpeg
      ? 'Unsupported file format. Please select a PNG, BMP, or JPEG image.'
      : 'Unsupported file format. Please select a lossless PNG or BMP image.';
  }
  if (file.size === 0) {
    return 'The selected file is empty.';
  }
  if (file.size > 50 * 1024 * 1024) {
    return 'Image exceeds the 50 MB maximum file size.';
  }
  return null;
}
