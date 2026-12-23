import { Module } from '@nestjs/common';
import { BookingExtractorController } from './booking-extractor.controller';
import { BookingExtractorService } from './booking-extractor.service';
import { BookingStoreService } from './booking-store.service';
import { EmailReportService } from './email-report.service';
import { ExcelReportService } from './excel-report.service';
import { OcrService } from './ocr.service';

/**
 * Opt-in WhatsApp booking-query extractor (BOOKING_EXTRACTOR_ENABLED=true). Listens on the global
 * `message:received` hook, so it needs no feature-module imports and cannot create a DI cycle.
 */
@Module({
  controllers: [BookingExtractorController],
  providers: [
    { provide: BookingStoreService, useFactory: () => new BookingStoreService() },
    { provide: OcrService, useFactory: () => new OcrService() },
    { provide: EmailReportService, useFactory: () => new EmailReportService() },
    ExcelReportService,
    BookingExtractorService,
  ],
  exports: [BookingExtractorService],
})
export class BookingExtractorModule {}
