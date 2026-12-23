import { Injectable } from '@nestjs/common';
import { createLogger } from '../../common/services/logger.service';

/** Recognizer seam so tests can mock OCR without loading tesseract.js. */
export type OcrRecognizer = (image: Buffer) => Promise<string>;

async function tesseractRecognize(image: Buffer): Promise<string> {
  // Dynamic import: tesseract.js is heavy and only needed when an image actually arrives.
  const tesseract = (await import('tesseract.js')) as unknown as {
    createWorker: (lang: string) => Promise<{
      recognize: (img: Buffer) => Promise<{ data: { text: string } }>;
      terminate: () => Promise<void>;
    }>;
  };
  const worker = await tesseract.createWorker('eng');
  try {
    const { data } = await worker.recognize(image);
    return data.text || '';
  } finally {
    await worker.terminate().catch(() => undefined);
  }
}

@Injectable()
export class OcrService {
  private readonly logger = createLogger('OcrService');

  constructor(private readonly recognizer: OcrRecognizer = tesseractRecognize) {}

  /** OCR an image; never throws — a failure returns '' so message handling is never blocked. */
  async extractText(base64: string, timeoutMs = 60_000): Promise<string> {
    try {
      const buffer = Buffer.from(base64, 'base64');
      if (buffer.length === 0) return '';
      const text = await Promise.race([
        this.recognizer(buffer),
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error('OCR timeout')), timeoutMs)),
      ]);
      return text.replace(/\s+\n/g, '\n').trim();
    } catch (err) {
      this.logger.warn(`OCR failed, continuing without image text: ${String(err)}`);
      return '';
    }
  }
}
