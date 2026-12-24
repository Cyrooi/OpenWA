import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Message } from '../message/entities/message.entity';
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
 * `message:received` hook and also polls persisted inbound messages every 30s so nothing is missed.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Message], 'data'), SessionModule],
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
