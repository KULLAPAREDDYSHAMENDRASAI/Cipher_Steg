import crypto from 'node:crypto';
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
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

interface DashboardStats {
  totalEncoded: number;
  totalDecoded: number;
  maxCapacityObservedBytes: number;
  supportedFormats: string[];
  maxUploadMb: number;
  overheadBytes: number;
}

const stats: DashboardStats = {
  totalEncoded: 0,
  totalDecoded: 0,
  maxCapacityObservedBytes: 0,
  supportedFormats: ['PNG', 'BMP'],
  maxUploadMb: 50,
  overheadBytes: OVERHEAD_PLAIN_BYTES,
};

async function ensureUploadsDir(): Promise<void> {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const entries = await fs.readdir(UPLOADS_DIR);
  await Promise.all(
    entries
      .filter((name) => name !== '.gitkeep')
      .map((name) => {
        const target = path.resolve(UPLOADS_DIR, name);
        if (target.startsWith(UPLOADS_DIR + path.sep)) {
          return fs.unlink(target).catch(() => undefined);
        }
        return Promise.resolve();
      }),
  );
}

async function safeDeleteFile(filePath: string | undefined): Promise<void> {
  if (!filePath) return;
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return;
  await fs.unlink(resolved).catch(() => undefined);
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

async function startServer() {
  await ensureUploadsDir();
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/stats', (_req, res) => {
    res.json(stats);
  });

  app.post('/api/inspect', async (req, res) => {
    let uploadedFile: Express.Multer.File | undefined;
    try {
      uploadedFile = await runUpload(req, res);
      const buffer = await fs.readFile(uploadedFile.path);
      const info = inspectImage(buffer);
      if (info.maxMessageBytes > stats.maxCapacityObservedBytes) {
        stats.maxCapacityObservedBytes = info.maxMessageBytes;
      }
      res.json({
        ...info,
        fileSizeBytes: uploadedFile.size,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to inspect image.';
      res.status(400).json({ error: message });
    } finally {
      await safeDeleteFile(uploadedFile?.path);
    }
  });

  app.post('/api/encode', async (req, res) => {
    let uploadedFile: Express.Multer.File | undefined;
    try {
      uploadedFile = await runUpload(req, res);
      const secretMessage = typeof req.body?.message === 'string' ? req.body.message : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      const buffer = await fs.readFile(uploadedFile.path);
      const result = await encodeStegoImage(buffer, secretMessage, password);

      stats.totalEncoded += 1;
      if (result.maxMessageBytes > stats.maxCapacityObservedBytes) {
        stats.maxCapacityObservedBytes = result.maxMessageBytes;
      }

      res.json({
        encodedImageDataUrl: `data:image/png;base64,${result.encodedPng.toString('base64')}`,
        originalImageDataUrl: `data:image/png;base64,${result.originalPng.toString('base64')}`,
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
      await safeDeleteFile(uploadedFile?.path);
    }
  });

  app.post('/api/decode', async (req, res) => {
    let uploadedFile: Express.Multer.File | undefined;
    try {
      uploadedFile = await runUpload(req, res, uploadForDecode);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      const buffer = await fs.readFile(uploadedFile.path);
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
      await safeDeleteFile(uploadedFile?.path);
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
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
