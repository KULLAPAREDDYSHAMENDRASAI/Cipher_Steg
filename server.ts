import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { OVERHEAD_PLAIN_BYTES } from './src/server/encryption.ts';
import {
  PasswordRequiredError,
  decodeStegoImage,
  encodeStegoImage,
  inspectImage,
} from './src/server/steganography.ts';

const PORT = 3000;
const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_CHUNK_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB per chunk
const SESSION_TTL_MS = 10 * 60 * 1000; // 10 minutes
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface DashboardStats {
  totalEncoded: number;
  totalDecoded: number;
  maxCapacityObservedBytes: number;
  supportedFormats: string[];
  maxUploadMb: number;
  overheadBytes: number;
}

interface UploadSession {
  filePath: string;
  totalSize: number;
  receivedBytes: number;
  allowJpeg: boolean;
  createdAt: number;
}

interface EncodedResultEntry {
  filePath: string;
  createdAt: number;
}

const stats: DashboardStats = {
  totalEncoded: 0,
  totalDecoded: 0,
  maxCapacityObservedBytes: 0,
  supportedFormats: ['PNG', 'BMP'],
  maxUploadMb: 50,
  overheadBytes: OVERHEAD_PLAIN_BYTES,
};

const uploadSessions = new Map<string, UploadSession>();
const encodedResults = new Map<string, EncodedResultEntry>();

function isConfinedPath(targetPath: string): boolean {
  const resolved = path.resolve(targetPath);
  return resolved.startsWith(UPLOADS_DIR + path.sep);
}

async function safeDeleteFile(filePath: string | undefined): Promise<void> {
  if (!filePath) return;
  const resolved = path.resolve(filePath);
  if (!isConfinedPath(resolved)) return;
  await fs.unlink(resolved).catch(() => undefined);
}

async function ensureUploadsDir(): Promise<void> {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const entries = await fs.readdir(UPLOADS_DIR);
  await Promise.all(
    entries
      .filter((name) => name !== '.gitkeep')
      .map((name) => safeDeleteFile(path.resolve(UPLOADS_DIR, name))),
  );
}

async function cleanupExpiredEntries(): Promise<void> {
  const now = Date.now();
  for (const [id, session] of uploadSessions.entries()) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      uploadSessions.delete(id);
      await safeDeleteFile(session.filePath);
    }
  }
  for (const [id, result] of encodedResults.entries()) {
    if (now - result.createdAt > SESSION_TTL_MS) {
      encodedResults.delete(id);
      await safeDeleteFile(result.filePath);
    }
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt =
      ext === '.png' || ext === '.bmp' || ext === '.jpg' || ext === '.jpeg'
        ? ext
        : '.bin';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.png' || ext === '.bmp') {
      cb(null, true);
      return;
    }
    cb(new Error('Unsupported file type. Only PNG and BMP images are allowed.'));
  },
});

const uploadForDecode = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.png' || ext === '.bmp' || ext === '.jpg' || ext === '.jpeg') {
      cb(null, true);
      return;
    }
    cb(new Error('Unsupported file type. Upload a PNG, BMP, or JPEG image.'));
  },
});

const uploadChunk = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_CHUNK_SIZE_BYTES,
    files: 1,
  },
});

function runUpload(
  req: express.Request,
  res: express.Response,
  multerInstance = upload,
): Promise<Express.Multer.File> {
  return new Promise((resolve, reject) => {
    multerInstance.single('image')(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          reject(new Error('Uploaded image exceeds the 50 MB size limit.'));
          return;
        }
        reject(err instanceof Error ? err : new Error('Failed to process uploaded file.'));
        return;
      }
      if (!req.file) {
        reject(new Error('Please upload an image file.'));
        return;
      }
      resolve(req.file);
    });
  });
}

function runChunkUpload(
  req: express.Request,
  res: express.Response,
): Promise<Express.Multer.File> {
  return new Promise((resolve, reject) => {
    uploadChunk.single('chunk')(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          reject(new Error('Upload chunk exceeds 5 MB limit.'));
          return;
        }
        reject(err instanceof Error ? err : new Error('Failed to receive upload chunk.'));
        return;
      }
      if (!req.file) {
        reject(new Error('Missing file chunk.'));
        return;
      }
      resolve(req.file);
    });
  });
}

async function resolveInputFile(
  req: express.Request,
  res: express.Response,
  allowJpeg: boolean,
): Promise<{ filePath: string; fileSizeBytes: number }> {
  const contentType = req.headers['content-type'] ?? '';
  if (contentType.includes('application/json')) {
    const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId : '';
    if (!UUID_REGEX.test(uploadId)) {
      throw new Error('Invalid upload session ID.');
    }
    const session = uploadSessions.get(uploadId);
    if (!session) {
      throw new Error('Upload session expired or not found. Please upload the image again.');
    }
    if (!allowJpeg && session.allowJpeg) {
      throw new Error('Unsupported file type. Only PNG and BMP images are allowed.');
    }
    uploadSessions.delete(uploadId);
    return { filePath: session.filePath, fileSizeBytes: session.receivedBytes };
  }

  const uploadedFile = await runUpload(req, res, allowJpeg ? uploadForDecode : upload);
  return { filePath: uploadedFile.path, fileSizeBytes: uploadedFile.size };
}

async function startServer() {
  await ensureUploadsDir();
  const cleanupTimer = setInterval(() => {
    void cleanupExpiredEntries();
  }, 60_000);
  cleanupTimer.unref();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/stats', (_req, res) => {
    res.json(stats);
  });

  app.post('/api/upload/init', async (req, res) => {
    try {
      const filename = typeof req.body?.filename === 'string' ? req.body.filename : '';
      const totalSize = Number(req.body?.totalSize ?? 0);
      const allowJpeg = Boolean(req.body?.allowJpeg);

      const ext = path.extname(filename).toLowerCase();
      const allowed = allowJpeg
        ? new Set(['.png', '.bmp', '.jpg', '.jpeg'])
        : new Set(['.png', '.bmp']);

      if (!allowed.has(ext)) {
        res.status(400).json({
          error: allowJpeg
            ? 'Unsupported file type. Upload a PNG, BMP, or JPEG image.'
            : 'Unsupported file type. Only PNG and BMP images are allowed.',
        });
        return;
      }

      if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > MAX_FILE_SIZE_BYTES) {
        res.status(400).json({
          error: 'Image size must be between 1 byte and 50 MB.',
        });
        return;
      }

      const uploadId = crypto.randomUUID();
      const filePath = path.resolve(UPLOADS_DIR, `${uploadId}${ext}`);
      if (!isConfinedPath(filePath)) {
        res.status(400).json({ error: 'Invalid upload path.' });
        return;
      }

      await fs.writeFile(filePath, Buffer.alloc(0));
      uploadSessions.set(uploadId, {
        filePath,
        totalSize,
        receivedBytes: 0,
        allowJpeg,
        createdAt: Date.now(),
      });

      res.json({ uploadId });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to initialize upload.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/upload/chunk', async (req, res) => {
    try {
      const chunkFile = await runChunkUpload(req, res);
      const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId : '';
      if (!UUID_REGEX.test(uploadId)) {
        res.status(400).json({ error: 'Invalid upload session ID.' });
        return;
      }

      const session = uploadSessions.get(uploadId);
      if (!session) {
        res.status(404).json({ error: 'Upload session not found or expired.' });
        return;
      }

      const nextSize = session.receivedBytes + chunkFile.buffer.length;
      if (nextSize > MAX_FILE_SIZE_BYTES) {
        uploadSessions.delete(uploadId);
        await safeDeleteFile(session.filePath);
        res.status(400).json({ error: 'Uploaded image exceeds the 50 MB size limit.' });
        return;
      }

      await fs.appendFile(session.filePath, chunkFile.buffer);
      session.receivedBytes = nextSize;
      res.json({ receivedBytes: nextSize });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Chunk upload failed.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/inspect', async (req, res) => {
    let targetPath: string | undefined;
    try {
      const resolved = await resolveInputFile(req, res, false);
      targetPath = resolved.filePath;
      const buffer = await fs.readFile(targetPath);
      const info = inspectImage(buffer);
      if (info.maxMessageBytes > stats.maxCapacityObservedBytes) {
        stats.maxCapacityObservedBytes = info.maxMessageBytes;
      }
      res.json({
        ...info,
        fileSizeBytes: resolved.fileSizeBytes,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to inspect image.';
      res.status(400).json({ error: message });
    } finally {
      await safeDeleteFile(targetPath);
    }
  });

  app.post('/api/encode', async (req, res) => {
    let targetPath: string | undefined;
    try {
      const resolved = await resolveInputFile(req, res, false);
      targetPath = resolved.filePath;
      const secretMessage = typeof req.body?.message === 'string' ? req.body.message : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      const buffer = await fs.readFile(targetPath);
      const result = await encodeStegoImage(buffer, secretMessage, password);

      const resultId = crypto.randomUUID();
      const resultPath = path.resolve(UPLOADS_DIR, `result-${resultId}.png`);
      if (!isConfinedPath(resultPath)) {
        throw new Error('Invalid result path.');
      }
      await fs.writeFile(resultPath, result.encodedPng);
      encodedResults.set(resultId, {
        filePath: resultPath,
        createdAt: Date.now(),
      });

      stats.totalEncoded += 1;
      if (result.maxMessageBytes > stats.maxCapacityObservedBytes) {
        stats.maxCapacityObservedBytes = result.maxMessageBytes;
      }

      res.json({
        encodedImageUrl: `/api/result/${resultId}`,
        encodedImageId: resultId,
        metrics: {
          width: result.width,
          height: result.height,
          inputFormat: result.inputFormat,
          totalCapacityBytes: result.totalCapacityBytes,
          maxMessageBytes: result.maxMessageBytes,
          messageBytes: result.messageBytes,
          packetBytes: result.packetBytes,
          bitsEmbedded: result.bitsEmbedded,
          bitsModified: result.bitsModified,
          totalChannels: result.totalChannels,
          modificationRatePercent: result.modificationRatePercent,
          mse: result.mse,
          psnrDb: result.psnrDb,
          encodedPngBytes: result.encodedPng.length,
        },
        dashboardStats: stats,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Encoding failed.';
      res.status(400).json({ error: message });
    } finally {
      await safeDeleteFile(targetPath);
    }
  });

  app.get('/api/result/:id', (req, res) => {
    const id = req.params.id ?? '';
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ error: 'Invalid result identifier.' });
      return;
    }

    const entry = encodedResults.get(id);
    if (!entry || !isConfinedPath(entry.filePath)) {
      res.status(404).json({ error: 'Encoded image has expired. Please encode again.' });
      return;
    }

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    if (req.query.download === '1') {
      const rawName = typeof req.query.name === 'string' ? req.query.name : 'encoded_stego.png';
      const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    }

    const stream = fsSync.createReadStream(entry.filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(404).json({ error: 'Encoded image file is no longer available.' });
      }
    });
    stream.pipe(res);
  });

  app.post('/api/decode', async (req, res) => {
    let targetPath: string | undefined;
    try {
      const resolved = await resolveInputFile(req, res, true);
      targetPath = resolved.filePath;
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      const buffer = await fs.readFile(targetPath);
      const result = await decodeStegoImage(buffer, password);

      stats.totalDecoded += 1;

      res.json({
        message: result.message,
        metrics: {
          width: result.width,
          height: result.height,
          inputFormat: result.inputFormat,
          payloadBytes: result.payloadBytes,
          messageBytes: result.messageBytes,
          detectedFormat: result.detectedFormat,
        },
        dashboardStats: stats,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Decoding failed.';
      const passwordRequired = error instanceof PasswordRequiredError;
      res.status(400).json({ error: message, passwordRequired });
    } finally {
      await safeDeleteFile(targetPath);
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('/{*splat}', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CipherSteg server listening on http://localhost:${PORT}`);
  });
}

startServer();
