const CHUNK_THRESHOLD_BYTES = 3 * 1024 * 1024; // 3 MB
const CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB per chunk

export interface ApiErrorPayload {
  error?: string;
  passwordRequired?: boolean;
}

export async function parseJsonSafe<T>(res: Response): Promise<T> {
  const raw = await res.text();
  let parsed: unknown = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      const cleanSnippet = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (!res.ok) {
        throw new Error(
          cleanSnippet
            ? `Server error (${res.status}): ${cleanSnippet.slice(0, 140)}`
            : `Server error (${res.status}).`,
        );
      }
      throw new Error('Server returned an unexpected non-JSON response.');
    }
  }

  if (!res.ok) {
    const errObj = (parsed ?? {}) as ApiErrorPayload;
    const err = new Error(errObj.error || `Request failed (${res.status}).`) as Error & {
      passwordRequired?: boolean;
    };
    err.passwordRequired = Boolean(errObj.passwordRequired);
    throw err;
  }

  return parsed as T;
}

export async function uploadAndProcessImage<T>(
  endpoint: string,
  file: File,
  extraFields: Record<string, string>,
  allowJpeg: boolean,
  onProgress?: (statusText: string) => void,
): Promise<T> {
  if (file.size <= CHUNK_THRESHOLD_BYTES) {
    const formData = new FormData();
    formData.append('image', file);
    for (const [key, val] of Object.entries(extraFields)) {
      formData.append(key, val);
    }
    const res = await fetch(endpoint, { method: 'POST', body: formData });
    return parseJsonSafe<T>(res);
  }

  onProgress?.('Initializing large file upload...');
  const initRes = await fetch('/api/upload/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: file.name,
      totalSize: file.size,
      allowJpeg,
    }),
  });
  const { uploadId } = await parseJsonSafe<{ uploadId: string }>(initRes);

  const totalChunks = Math.ceil(file.size / CHUNK_SIZE_BYTES);
  for (let idx = 0; idx < totalChunks; idx++) {
    const start = idx * CHUNK_SIZE_BYTES;
    const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
    const slice = file.slice(start, end);

    const chunkForm = new FormData();
    chunkForm.append('uploadId', uploadId);
    chunkForm.append('chunk', slice, `chunk_${idx}.bin`);

    const pct = Math.round(((idx + 1) / totalChunks) * 100);
    onProgress?.(`Uploading image (${pct}%)...`);

    const chunkRes = await fetch('/api/upload/chunk', {
      method: 'POST',
      body: chunkForm,
    });
    await parseJsonSafe<{ receivedBytes: number }>(chunkRes);
  }

  onProgress?.('Processing uploaded image...');
  const processRes = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      uploadId,
      ...extraFields,
    }),
  });
  return parseJsonSafe<T>(processRes);
}
