import { Injectable, OnModuleDestroy } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { createLogger } from '../../common/services/logger.service';

/** Recognizer seam so tests can mock OCR without loading tesseract.js. */
export type OcrRecognizer = (image: Buffer) => Promise<string>;
/** PDF text extractor seam so tests can mock PDF parsing without loading unpdf. */
export type PdfExtractor = (pdf: Buffer) => Promise<string>;

interface TesseractWorker {
  recognize: (img: Buffer) => Promise<{ data: { text: string } }>;
  terminate: () => Promise<void>;
}

const WORKER_IDLE_MS = 60_000;

@Injectable()
export class OcrService implements OnModuleDestroy {
  private readonly logger = createLogger('OcrService');
  private workerPromise: Promise<TesseractWorker> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly recognizer?: OcrRecognizer,
    private readonly pdfExtractor?: PdfExtractor,
  ) {}

  async onModuleDestroy(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.workerPromise) {
      const wp = this.workerPromise;
      this.workerPromise = null;
      const w = await wp.catch(() => null);
      await w?.terminate().catch(() => undefined);
    }
  }

  private scheduleIdleTerminate(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      void this.onModuleDestroy();
    }, WORKER_IDLE_MS);
    this.idleTimer.unref?.();
  }

  private async getWorker(): Promise<TesseractWorker> {
    if (!this.workerPromise) {
      this.workerPromise = (async () => {
        const cachePath = path.resolve(process.env.BOOKING_OCR_CACHE_DIR || './data');
        fs.mkdirSync(cachePath, { recursive: true });
        const tesseract = (await import('tesseract.js')) as unknown as {
          createWorker: (lang: string, oem?: number, opts?: { cachePath?: string }) => Promise<TesseractWorker>;
        };
        return tesseract.createWorker('eng', 1, { cachePath });
      })();
    }
    return this.workerPromise;
  }

  private async preprocessForOcr(image: Buffer): Promise<Buffer> {
    try {
      const sharpMod = (await import('sharp')) as unknown as {
        default?: (input: Buffer) => {
          metadata: () => Promise<{ width?: number }>;
          grayscale: () => {
            stats: () => Promise<{ channels: Array<{ mean: number }> }>;
            resize: (opts: { width: number }) => unknown;
            negate: () => unknown;
            normalize: () => { png: () => { toBuffer: () => Promise<Buffer> } };
          };
        };
      };
      const sharpFn = sharpMod.default || (sharpMod as unknown as NonNullable<typeof sharpMod.default>);
      if (typeof sharpFn !== 'function') return image;
      const meta = await sharpFn(image).metadata();
      const stats = await sharpFn(image).grayscale().stats();
      let pipe = sharpFn(image).grayscale() as unknown as {
        resize: (opts: { width: number }) => unknown;
        negate: () => unknown;
        normalize: () => { png: () => { toBuffer: () => Promise<Buffer> } };
      };
      if ((meta.width || 0) > 0 && (meta.width || 0) < 1800) {
        pipe = pipe.resize({ width: Math.min(2400, (meta.width || 800) * 2) }) as typeof pipe;
      }
      if ((stats.channels?.[0]?.mean ?? 255) < 128) {
        pipe = pipe.negate() as typeof pipe;
      }
      return await pipe.normalize().png().toBuffer();
    } catch {
      return image;
    }
  }

  private recognizeWithDefaultWorker(image: Buffer): Promise<string> {
    const run = this.queue.then(async () => {
      const [worker, prepared] = await Promise.all([this.getWorker(), this.preprocessForOcr(image)]);
      try {
        const { data } = await worker.recognize(prepared);
        return data.text || '';
      } finally {
        this.scheduleIdleTerminate();
      }
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async extractPdfWithDefault(pdf: Buffer): Promise<string> {
    const { extractText, getDocumentProxy } = (await import('unpdf')) as unknown as {
      getDocumentProxy: (data: Uint8Array) => Promise<{
        loadingTask?: { destroy?: () => Promise<void> };
        destroy?: () => Promise<void>;
      }>;
      extractText: (proxy: unknown, opts: { mergePages: boolean }) => Promise<{ text: string }>;
    };
    const proxy = await getDocumentProxy(new Uint8Array(pdf));
    try {
      const { text } = await extractText(proxy, { mergePages: true });
      return text || '';
    } finally {
      await proxy.loadingTask?.destroy?.().catch(() => undefined);
    }
  }

  /** Extract text from a PDF attachment; never throws — returns '' on failure. */
  async extractPdfText(base64: string, timeoutMs = 30_000): Promise<string> {
    let timer: NodeJS.Timeout | null = null;
    try {
      const buffer = Buffer.from(base64, 'base64');
      if (buffer.length === 0) return '';
      const extract = this.pdfExtractor ? this.pdfExtractor(buffer) : this.extractPdfWithDefault(buffer);
      const text = await Promise.race([
        extract,
        new Promise<string>((_, reject) => {
          timer = setTimeout(() => reject(new Error('PDF extract timeout')), timeoutMs);
          timer.unref?.();
        }),
      ]);
      return text.replace(/\s+\n/g, '\n').trim();
    } catch (err) {
      this.logger.warn(`PDF text extraction failed, continuing without PDF text: ${String(err)}`);
      return '';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** OCR an image; never throws — a failure returns '' so message handling is never blocked. */
  async extractText(base64: string, timeoutMs = 60_000): Promise<string> {
    let timer: NodeJS.Timeout | null = null;
    try {
      const buffer = Buffer.from(base64, 'base64');
      if (buffer.length === 0) return '';
      const recognize = this.recognizer ? this.recognizer(buffer) : this.recognizeWithDefaultWorker(buffer);
      const text = await Promise.race([
        recognize,
        new Promise<string>((_, reject) => {
          timer = setTimeout(() => reject(new Error('OCR timeout')), timeoutMs);
          timer.unref?.();
        }),
      ]);
      return text.replace(/\s+\n/g, '\n').trim();
    } catch (err) {
      this.logger.warn(`OCR failed, continuing without image text: ${String(err)}`);
      return '';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
