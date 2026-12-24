import { Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequireRole, RequireUnscopedKey } from '../auth/decorators/auth.decorators';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { BookingExtractorService } from './booking-extractor.service';

/**
 * Admin-only booking report endpoints. Cross-session data (client contacts), so these require an
 * ADMIN, unscoped API key — the same fence as the global stats routes.
 */
@ApiTags('booking-extractor')
@Controller('booking-extractor')
@RequireRole(ApiKeyRole.ADMIN)
@RequireUnscopedKey()
export class BookingExtractorController {
  constructor(private readonly extractor: BookingExtractorService) {}

  @Get('status')
  @ApiOperation({ summary: 'Booking extractor status (enabled, tracked chats, schedule)' })
  @ApiResponse({ status: 200, description: 'Extractor status.' })
  status(): Record<string, unknown> {
    return this.extractor.status();
  }

  @Get('rows')
  @ApiOperation({ summary: 'List extracted booking rows for a date (yyyy-mm-dd, default today)' })
  @ApiResponse({ status: 200, description: 'Extracted rows.' })
  async rows(@Query('date') date: string | undefined): Promise<{ dateIso: string; rows: unknown[] }> {
    return this.extractor.rowsForDate(date || undefined);
  }

  @Get('report')
  @ApiOperation({ summary: 'Download the booking report Excel for a date (yyyy-mm-dd, default today)' })
  @ApiResponse({ status: 200, description: 'Excel report.' })
  async download(@Query('date') date: string | undefined, @Res() res: Response): Promise<void> {
    const { dateIso, excel } = await this.extractor.generateReport(date || undefined);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Roundtrip-Booking-Report-${dateIso}.xlsx"`);
    res.send(excel);
  }

  @Post('send')
  @ApiOperation({ summary: 'Email the booking report now (default recipient backoffice@roundtrip.in)' })
  @ApiResponse({ status: 201, description: 'Report emailed.' })
  async send(@Body() body: { date?: string }): Promise<{ dateIso: string; rows: number }> {
    return this.extractor.sendReport(body?.date || undefined);
  }
}
