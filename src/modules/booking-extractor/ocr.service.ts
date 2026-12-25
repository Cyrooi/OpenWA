import { Injectable, OnModuleDestroy } from '@nestjs/common';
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
        const tesseract = (await import('tesseract.js')) as unknown as {
          createWorker: (lang: string) => Promise<TesseractWorker>;
        };
        return tesseract.createWorker('eng');
      })();
    }
    return this.workerPromise;
  }

  private recognizeWithDefaultWorker(image: Buffer): Promise<string> {
    const run = this.queue.then(async () => {
      const worker = await this.getWorker();
      try {
        const { data } = await worker.recognize(image);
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
