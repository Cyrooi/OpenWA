import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { createLogger } from '../../common/services/logger.service';
import { HookManager } from '../../core/hooks/hook-manager.service';
import { parseBookingText, classifyAck } from './booking-parser';
import { BookingStoreService } from './booking-store.service';
import { ExcelReportService, formatDate } from './excel-report.service';
import { EmailReportService } from './email-report.service';
import { OcrService } from './ocr.service';
import { BookingIncomingMessage, BookingRow } from './booking.types';

export interface BookingExtractorConfig {
  enabled: boolean;
  /** chatId -> display group name; a bare name entry matches payload chat/group name. */
  groups: Map<string, string>;
  /** chatIds or group names to exclude even when BOOKING_EXTRACTOR_GROUPS=* is set. */
  excludedGroups?: Set<string>;
  timeZone: string;
  reportTime: string; // HH:MM in timeZone
  ackWindowMinutes: number;
  ocrEnabled: boolean;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): BookingExtractorConfig {
  const groups = new Map<string, string>();
  for (const entry of (env.BOOKING_EXTRACTOR_GROUPS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)) {
    const eq = entry.indexOf('=');
    if (eq > 0) groups.set(entry.slice(0, eq).trim(), entry.slice(eq + 1).trim());
    else groups.set(entry, entry);
  }
  const excludedGroups = new Set(
    (env.BOOKING_EXTRACTOR_EXCLUDE_GROUPS || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
  );
  return {
    enabled: env.BOOKING_EXTRACTOR_ENABLED === 'true',
    groups,
    excludedGroups,
    timeZone: env.BOOKING_REPORT_TIMEZONE || 'Asia/Kolkata',
    reportTime: env.BOOKING_REPORT_TIME || '20:00',
    ackWindowMinutes: Number(env.BOOKING_ACK_WINDOW_MINUTES || 720),
    ocrEnabled: env.BOOKING_OCR_ENABLED !== 'false',
  };
}

@Injectable()
export class BookingExtractorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = createLogger('BookingExtractorService');
  private hookId: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  readonly config: BookingExtractorConfig;

  constructor(
    private readonly hooks: HookManager,
    private readonly store: BookingStoreService,
    private readonly excel: ExcelReportService,
    private readonly email: EmailReportService,
    private readonly ocr: OcrService,
    @Optional() @Inject('BOOKING_EXTRACTOR_CONFIG') config?: BookingExtractorConfig,
  ) {
    this.config = config || configFromEnv();
  }

  onModuleInit(): void {
    if (!this.config.enabled) {
      this.logger.log('Booking extractor disabled (BOOKING_EXTRACTOR_ENABLED is not "true")');
      return;
    }
    if (this.config.groups.size === 0) {
      this.logger.warn('Booking extractor enabled but BOOKING_EXTRACTOR_GROUPS is empty — extracting nothing');
    }
    this.hookId = this.hooks.register('booking-extractor', 'message:received', async ctx => {
      try {
        await this.handleMessage(ctx.data as BookingIncomingMessage, ctx.sessionId || '');
      } catch (err) {
        this.logger.error(`Booking extractor failed on a message: ${String(err)}`);
      }
      return { continue: true };
    });
    this.timer = setInterval(() => void this.maybeSendDailyReport(), 60_000);
    this.timer.unref?.();
    this.logger.log(
      `Booking extractor watching ${this.config.groups.size} chat(s); daily report at ${this.config.reportTime} ${this.config.timeZone}`,
    );
  }

  onModuleDestroy(): void {
    if (this.hookId) this.hooks.unregister(this.hookId);
    if (this.timer) clearInterval(this.timer);
  }

  private isExcluded(msg: BookingIncomingMessage): boolean {
    const excluded = this.config.excludedGroups;
    if (!excluded || excluded.size === 0) return false;
    if (excluded.has(msg.chatId)) return true;
    const payloadName = (msg.groupName || msg.chatName || '').trim().toLowerCase();
    if (!payloadName) return false;
    for (const entry of excluded) {
      if (entry.toLowerCase() === payloadName) return true;
    }
    return false;
  }

  /** Display name for an allowlisted chat, or null when the chat is not tracked. */
  private trackedName(msg: BookingIncomingMessage): string | null {
    if (this.isExcluded(msg)) return null;
    if (this.config.groups.has(msg.chatId)) return this.config.groups.get(msg.chatId) as string;
    const payloadName = msg.groupName || msg.chatName;
    if (payloadName && this.config.groups.has(payloadName)) return payloadName;
    if (this.config.groups.has('*') && (msg.isGroup || msg.chatId.endsWith('@g.us'))) {
      return payloadName || msg.chatId;
    }
    return null;
  }

  private senderName(msg: BookingIncomingMessage): string {
    return (
      msg.contact?.name ||
      msg.contact?.pushName ||
      msg.contact?.verifiedName ||
      msg.contact?.shortName ||
      (msg.author || msg.from || '').replace(/@.*$/, '') ||
      'Unknown'
    );
  }

  async handleMessage(msg: BookingIncomingMessage, sessionId: string): Promise<BookingRow | null> {
    if (!this.config.enabled || !msg || !msg.chatId || msg.type === 'revoked') return null;
    const tracked = this.trackedName(msg);
    if (tracked === null) return null;

    const at = new Date((msg.timestamp || Date.now() / 1000) * 1000);
    const body = (msg.body || '').trim();
    const sender = this.senderName(msg);

    // Acknowledgement / status update first, so "ok" never becomes a query row.
    const ackStatus = classifyAck(body);
    if (ackStatus) {
      return this.store.applyAck({
        chatId: msg.chatId,
        quotedMessageId: msg.quotedMessage?.id,
        status: ackStatus,
        attendedBy: sender,
        at,
        windowMinutes: this.config.ackWindowMinutes,
      });
    }

    let ocrText = '';
    if (this.config.ocrEnabled && msg.type === 'image' && msg.media?.data) {
      ocrText = await this.ocr.extractText(msg.media.data);
    }
    const combined = [body, ocrText].filter(Boolean).join('\n');
    if (!combined && !msg.media?.filename) return null;
    const parsed = parseBookingText(combined, at);
    const attachment = msg.media?.filename || '';
    // An image/document in a tracked group with a price/quote caption is a query even if OCR found no route.
    const mediaQuery = Boolean(attachment || ocrText) && /\b(price|fare|quote|ticket|booking)\b/i.test(body);
    if (!parsed.isQuery && !mediaQuery) return null;

    const row: BookingRow = {
      id: msg.id,
      sessionId,
      chatId: msg.chatId,
      groupName: msg.isGroup ? tracked : 'Direct chat',
      timestamp: at.toISOString(),
      querySentBy: sender,
      clientContact: parsed.clientContact,
      route: parsed.route,
      travelDate: parsed.travelDate,
      returnDate: parsed.returnDate,
      pax: parsed.pax,
      queryDetails: body,
      ocrText,
      attachment,
      attendedBy: '',
      status: 'Pending',
      respondedAt: '',
      responseMinutes: null,
    };
    return this.store.addQuery(row) ? row : null;
  }

  async generateReport(dateIso?: string): Promise<{ dateIso: string; rows: BookingRow[]; excel: Buffer }> {
    const date = dateIso || formatDate(new Date().toISOString(), this.config.timeZone);
    const rows = this.store.rowsForDate(date, this.config.timeZone);
    const excel = await this.excel.generate(rows, date, this.config.timeZone);
    return { dateIso: date, rows, excel };
  }

  async sendReport(dateIso?: string): Promise<{ dateIso: string; rows: number }> {
    const { dateIso: date, rows, excel } = await this.generateReport(dateIso);
    await this.email.sendDailyReport(date, rows, excel);
    return { dateIso: date, rows: rows.length };
  }

  /** Scheduler tick: send once per day when local time reaches the configured report time. */
  async maybeSendDailyReport(now: Date = new Date()): Promise<boolean> {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: this.config.timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);
    const today = formatDate(now.toISOString(), this.config.timeZone);
    if (parts !== this.config.reportTime || this.store.getLastDailyReportDate() === today) return false;
    try {
      await this.sendReport(today);
      this.store.setLastDailyReportDate(today);
      return true;
    } catch (err) {
      this.logger.error(`Daily booking report failed: ${String(err)}`);
      return false;
    }
  }

  status(): Record<string, unknown> {
    return {
      enabled: this.config.enabled,
      trackedChats: [...this.config.groups.entries()].map(([id, name]) => ({ id, name })),
      excludedChats: [...(this.config.excludedGroups || [])],
      timeZone: this.config.timeZone,
      reportTime: this.config.reportTime,
      ocrEnabled: this.config.ocrEnabled,
      totalRows: this.store.allRows().length,
      lastDailyReportDate: this.store.getLastDailyReportDate(),
    };
  }
}
