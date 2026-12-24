import { Module } from '@nestjs/common';
import { SessionModule } from '../session/session.module';
import { BookingExtractorController } from './booking-extractor.controller';
import { BookingExtractorService } from './booking-extractor.service';
import { BookingStoreService } from './booking-store.service';
import { EmailReportService } from './email-report.service';
import { ExcelReportService } from './excel-report.service';
import { LlmParserService } from './llm-parser.service';
import { OcrService } from './ocr.service';

/**
 * Opt-in WhatsApp booking-query extractor (BOOKING_EXTRACTOR_ENABLED=true). Listens on the global
 * `message:received` hook; imports SessionModule one-directionally to resolve group display names.
 */
@Module({
  imports: [SessionModule],
  controllers: [BookingExtractorController],
  providers: [
    { provide: BookingStoreService, useFactory: () => new BookingStoreService() },
    { provide: OcrService, useFactory: () => new OcrService() },
    { provide: LlmParserService, useFactory: () => new LlmParserService() },
    { provide: EmailReportService, useFactory: () => new EmailReportService() },
    ExcelReportService,
    BookingExtractorService,
  ],
  exports: [BookingExtractorService],
})
export class BookingExtractorModule {}
