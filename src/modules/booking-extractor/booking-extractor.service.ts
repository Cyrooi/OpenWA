import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { MoreThanOrEqual, Repository } from 'typeorm';
import { createLogger } from '../../common/services/logger.service';
import { HookManager } from '../../core/hooks/hook-manager.service';
import { Message, MessageDirection } from '../message/entities/message.entity';
import { SessionService } from '../session/session.service';
import {
  parseBookingText,
  classifyAck,
  extractPhone,
  isPromotionalMessage,
  isNonTicketingTeamOnly,
  isTourItinerary,
  isPortalOrInternalNotice,
} from './booking-parser';
import { BookingStoreService } from './booking-store.service';
import { ExcelReportService, formatDate } from './excel-report.service';
import { EmailReportService } from './email-report.service';
import { LlmParserService } from './llm-parser.service';
import { OcrService } from './ocr.service';
import { BookingIncomingMessage, BookingRow, BookingStatus } from './booking.types';

export interface BookingExtractorConfig {
  enabled: boolean;
  /** chatId -> display group name; a bare name entry matches payload chat/group name. */
  groups: Map<string, string>;
  /** chatIds or group names to exclude even when BOOKING_EXTRACTOR_GROUPS=* is set. */
  excludedGroups?: Set<string>;
  /** When true alongside BOOKING_EXTRACTOR_GROUPS=*, also extract queries from 1-on-1 Direct Chats (DMs). */
  includeDms?: boolean;
  timeZone: string;
  reportTime: string; // HH:MM in timeZone
  ackWindowMinutes: number;
  ocrEnabled: boolean;
  retentionDays?: number;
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
    includeDms: env.BOOKING_EXTRACTOR_INCLUDE_DMS === 'true',
    timeZone: env.BOOKING_REPORT_TIMEZONE || 'Asia/Kolkata',
    reportTime: env.BOOKING_REPORT_TIME || '20:00',
    ackWindowMinutes: Number(env.BOOKING_ACK_WINDOW_MINUTES || 2880),
    ocrEnabled: env.BOOKING_OCR_ENABLED !== 'false',
    retentionDays: Number(env.BOOKING_RETENTION_DAYS || 30),
  };
}

@Injectable()
export class BookingExtractorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = createLogger('BookingExtractorService');
  private hookId: string | null = null;
  private sentHookId: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private syncTimer: NodeJS.Timeout | null = null;
  private startupSyncTimer: NodeJS.Timeout | null = null;
  private syncing = false;
  private readonly seenMessageIds = new Set<string>();
  private readonly groupNameCache = new Map<string, string>();
  private groupCacheAt = 0;
  readonly config: BookingExtractorConfig;

  constructor(
    private readonly hooks: HookManager,
    private readonly store: BookingStoreService,
    private readonly excel: ExcelReportService,
    private readonly email: EmailReportService,
    private readonly ocr: OcrService,
    @Optional() @Inject('BOOKING_EXTRACTOR_CONFIG') config?: BookingExtractorConfig,
    @Optional() private readonly sessions?: SessionService,
    @Optional() private readonly llm?: LlmParserService,
    @Optional() @InjectRepository(Message, 'data') private readonly messageRepo?: Repository<Message>,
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
    for (const r of this.store.allRows()) this.seenMessageIds.add(r.id);
    this.hookId = this.hooks.register('booking-extractor', 'message:received', async ctx => {
      try {
        const msg = ctx.data as BookingIncomingMessage;
        if (msg?.id) this.seenMessageIds.add(msg.id);
        await this.handleMessage(msg, ctx.sessionId || '');
      } catch (err) {
        this.logger.error(`Booking extractor failed on a message: ${String(err)}`);
      }
      return { continue: true };
    });
    this.sentHookId = this.hooks.register('booking-extractor-sent', 'message:sent', async ctx => {
      try {
        const msg = ctx.data as BookingIncomingMessage;
        if (msg?.id) this.seenMessageIds.add(msg.id);
        await this.handleOutgoingMessage(msg, ctx.sessionId || '');
      } catch (err) {
        this.logger.error(`Booking extractor failed on an outgoing message: ${String(err)}`);
      }
      return { continue: true };
    });
    this.timer = setInterval(() => void this.maybeSendDailyReport(), 60_000);
    this.timer.unref?.();
    if (this.messageRepo) {
      this.startupSyncTimer = setTimeout(() => void this.syncRecentMessages(), 8_000);
      this.startupSyncTimer.unref?.();
      this.syncTimer = setInterval(() => void this.syncRecentMessages(), 30_000);
      this.syncTimer.unref?.();
    }
    this.logger.log(
      `Booking extractor watching ${this.config.groups.size} chat(s); polling every 30s; daily report at ${this.config.reportTime} ${this.config.timeZone}`,
    );
  }

  onModuleDestroy(): void {
    if (this.hookId) this.hooks.unregister(this.hookId);
    if (this.sentHookId) this.hooks.unregister(this.sentHookId);
    if (this.timer) clearInterval(this.timer);
    if (this.syncTimer) clearInterval(this.syncTimer);
    if (this.startupSyncTimer) clearTimeout(this.startupSyncTimer);
  }

  /** Pull recent inbound messages from the DB every 30s so restarts/reconnects never miss queries. */
  async syncRecentMessages(lookbackSeconds = 6 * 3600): Promise<number> {
    if (!this.config.enabled || !this.messageRepo || this.syncing) return 0;
    this.syncing = true;
    let processed = 0;
    try {
      const since = Math.floor(Date.now() / 1000) - lookbackSeconds;
      const rows = await this.messageRepo.find({
        where: { timestamp: MoreThanOrEqual(since) },
        order: { timestamp: 'ASC' },
        take: 500,
      });
      for (const m of rows) {
        const msgId = m.waMessageId || m.id;
        if (this.seenMessageIds.has(msgId)) continue;
        this.seenMessageIds.add(msgId);
        if (this.seenMessageIds.size > 5000) {
          const dropCount = this.seenMessageIds.size - 2500;
          let dropped = 0;
          for (const id of this.seenMessageIds) {
            this.seenMessageIds.delete(id);
            if (++dropped >= dropCount) break;
          }
        }
        const meta = (m.metadata || {}) as {
          isForwarded?: boolean;
          forwardingScore?: number;
          quotedMessage?: { id: string; body: string };
          notifyName?: string;
          pushName?: string;
          media?: { mimetype?: string; filename?: string; data?: string };
        };
        let mediaData = meta.media?.data;
        const isPdfRow =
          m.type === 'document' &&
          Boolean(
            m.mediaMimetype?.toLowerCase().includes('pdf') ||
            meta.media?.filename?.toLowerCase().endsWith('.pdf') ||
            m.mediaPath?.toLowerCase().endsWith('.pdf'),
          );
        if (!mediaData && (m.type === 'image' || isPdfRow) && m.mediaPath) {
          try {
            const st = fs.statSync(m.mediaPath);
            if (st.isFile() && st.size > 0 && st.size <= 10 * 1024 * 1024) {
              mediaData = fs.readFileSync(m.mediaPath).toString('base64');
            }
          } catch {
            // Remote storage key or missing file; continue without OCR data.
          }
        }
        const mediaFilename = meta.media?.filename || (m.mediaPath ? path.basename(m.mediaPath) : undefined);
        const mediaMimetype = meta.media?.mimetype || m.mediaMimetype || undefined;
        const incoming: BookingIncomingMessage = {
          id: msgId,
          chatId: m.chatId,
          from: m.from,
          author: m.author || undefined,
          body: m.body || undefined,
          type: m.type,
          timestamp: Number(m.timestamp || Math.floor(Date.now() / 1000)),
          isGroup: m.chatId.endsWith('@g.us'),
          chatName: m.chatName || undefined,
          contact: meta.notifyName || meta.pushName ? { pushName: meta.notifyName || meta.pushName } : undefined,
          isForwarded: meta.isForwarded,
          forwardingScore: meta.forwardingScore,
          quotedMessage: meta.quotedMessage,
          media:
            mediaFilename || mediaMimetype || mediaData
              ? { mimetype: mediaMimetype, filename: mediaFilename, data: mediaData }
              : undefined,
        };
        if (m.direction === MessageDirection.OUTGOING) {
          await this.handleOutgoingMessage(incoming, m.sessionId);
        } else {
          await this.handleMessage(incoming, m.sessionId);
        }
        processed += 1;
      }
    } catch (err) {
      this.logger.warn(`30s message sync error: ${String(err)}`);
    } finally {
      this.syncing = false;
    }
    return processed;
  }

  private async resolveGroupName(chatId: string, sessionId: string, payloadName?: string): Promise<string> {
    if (payloadName && !payloadName.endsWith('@g.us')) {
      this.groupNameCache.set(chatId, payloadName);
      return payloadName;
    }
    const cached = this.groupNameCache.get(chatId);
    if (cached) return cached;
    await this.refreshGroupCache(sessionId);
    return this.groupNameCache.get(chatId) || chatId;
  }

  private async refreshGroupCache(sessionId?: string): Promise<void> {
    if (!this.sessions || !sessionId) return;
    if (Date.now() - this.groupCacheAt < 10 * 60_000 && this.groupNameCache.size > 0) return;
    this.groupCacheAt = Date.now();
    try {
      const list = await this.sessions.listGroups(sessionId);
      for (const g of list) {
        if (g.id && g.name) this.groupNameCache.set(g.id, g.name.trim());
      }
      this.store.updateGroupNames(this.groupNameCache);
    } catch {
      // Session may still be starting; keep existing cache and retry later.
    }
  }

  private isExcluded(msg: BookingIncomingMessage, resolvedName?: string): boolean {
    const excluded = this.config.excludedGroups;
    if (!excluded || excluded.size === 0) return false;
    if (excluded.has(msg.chatId)) return true;
    const payloadName = (resolvedName || msg.groupName || msg.chatName || '').trim().toLowerCase();
    if (!payloadName) return false;
    for (const entry of excluded) {
      if (entry.toLowerCase() === payloadName) return true;
    }
    return false;
  }

  /** Display name for an allowlisted chat, or null when the chat is not tracked. */
  private trackedName(msg: BookingIncomingMessage, resolvedName?: string): string | null {
    if (this.isExcluded(msg, resolvedName)) return null;
    if (this.config.groups.has(msg.chatId)) return this.config.groups.get(msg.chatId) as string;
    const payloadName = resolvedName || msg.groupName || msg.chatName;
    if (payloadName && this.config.groups.has(payloadName)) return payloadName;
    if (this.config.groups.has('*')) {
      const isGroup = msg.isGroup || msg.chatId.endsWith('@g.us');
      if (isGroup) return payloadName || msg.chatId;
      if (this.config.includeDms) return payloadName || this.senderName(msg) || 'Direct chat';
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
    const isGroup = msg.isGroup || msg.chatId.endsWith('@g.us');
    const resolvedName = isGroup
      ? await this.resolveGroupName(msg.chatId, sessionId, msg.groupName || msg.chatName)
      : undefined;
    const tracked = this.trackedName(msg, resolvedName);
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
    const isPdfDoc =
      msg.type === 'document' &&
      Boolean(msg.media?.mimetype?.toLowerCase().includes('pdf') || msg.media?.filename?.toLowerCase().endsWith('.pdf'));
    if (this.config.ocrEnabled && msg.media?.data) {
      if (msg.type === 'image') ocrText = await this.ocr.extractText(msg.media.data);
      else if (isPdfDoc) ocrText = await this.ocr.extractPdfText(msg.media.data);
    }
    const combined = [body, ocrText].filter(Boolean).join('\n');
    if (!combined && !msg.media?.filename) return null;
    if (
      isPromotionalMessage(combined) ||
      isNonTicketingTeamOnly(combined) ||
      isTourItinerary(combined) ||
      isPortalOrInternalNotice(combined)
    ) {
      return null;
    }
    const parsed = parseBookingText(combined, at);
    const attachment = msg.media?.filename || '';

    // A fare/itinerary/ticket screenshot or Roundtrip ticket PDF (e.g. RT24HL0045.pdf) sent in reply
    // to an open query from another sender counts as attendance (Fare Given / Ticket Issued).
    const isMedia = msg.type === 'image' || msg.type === 'document';
    const isRtTicketPdf = /\bRT\d+[A-Z0-9]*\.pdf\b/i.test(attachment);
    const askingPrice = /\?|\b(cost|kya price|pls|please|need|looking|check|rate\s*\?|fare\s*\?)\b/i.test(body);
    const looksLikeQuoteOrTicket =
      isRtTicketPdf ||
      /\b(baggage|terminal|cabin|check-?in|non-?stop|duration|arrival|departure|economy|pnr|e-?ticket|booking\s*ref|total\s*fare|net\s*fare|fare\s*type|airline|full\s*schedule|schedule\s*for|inr)\b/i.test(
        combined,
      ) ||
      /₹/.test(combined);
    const mediaStatus: BookingStatus =
      isRtTicketPdf || /\b(pnr|e-?ticket|ticket\s*issued|confirmed)\b/i.test(combined)
        ? 'Ticket Issued'
        : 'Fare Given';
    if (isMedia && !askingPrice && (looksLikeQuoteOrTicket || Boolean(msg.quotedMessage?.id) || Boolean(parsed.route))) {
      const target = this.store.findQueryForMediaReply({
        chatId: msg.chatId,
        quotedMessageId: msg.quotedMessage?.id,
        route: parsed.route,
        sender,
        at,
        windowMinutes: this.config.ackWindowMinutes,
      });
      if (target) {
        this.store.enrichMissingFields(target, {
          route: parsed.route,
          travelDate: parsed.travelDate,
          returnDate: parsed.returnDate,
          ocrText,
        });
        return this.store.applyStatus(target, mediaStatus, sender, at, attachment || undefined);
      }
      if (looksLikeQuoteOrTicket && (parsed.route || isRtTicketPdf || /₹|\b(total\s*fare|net\s*fare|inr|pnr)\b/i.test(combined))) {
        const llmPatch = await this.llm?.enrich(combined, at, parsed);
        const quoteRow: BookingRow = {
          id: msg.id,
          sessionId,
          chatId: msg.chatId,
          groupName: isGroup ? tracked : tracked && tracked !== msg.chatId ? `Direct: ${tracked}` : 'Direct chat',
          timestamp: at.toISOString(),
          querySentBy: sender,
          clientContact: llmPatch?.clientContact || parsed.clientContact,
          route: llmPatch?.route || parsed.route,
          travelDate: llmPatch?.travelDate || parsed.travelDate,
          returnDate: llmPatch?.returnDate || parsed.returnDate,
          pax: llmPatch?.pax ?? parsed.pax,
          teamTag: parsed.teamTag || '',
          queryDetails: combined.slice(0, 1500),
          ocrText,
          attachment,
          attendedBy: sender,
          status: mediaStatus,
          respondedAt: at.toISOString(),
          responseMinutes: 0,
        };
        return this.store.addQuery(quoteRow, this.config.retentionDays ?? 30, this.config.ackWindowMinutes)
          ? quoteRow
          : null;
      }
    }

    // An image/document in a tracked group with a price/quote caption is a query even if OCR found no route.
    const mediaQuery = Boolean(attachment || ocrText) && /\b(price|fare|quote|ticket|booking|cost)\b/i.test(body);
    if (!parsed.isQuery && !mediaQuery) return null;

    const llmPatch = await this.llm?.enrich(combined, at, parsed);
    const isFwd = !askingPrice && Boolean(msg.isForwarded || (msg.forwardingScore ?? 0) > 0);
    const row: BookingRow = {
      id: msg.id,
      sessionId,
      chatId: msg.chatId,
      groupName: isGroup ? tracked : tracked && tracked !== msg.chatId ? `Direct: ${tracked}` : 'Direct chat',
      timestamp: at.toISOString(),
      querySentBy: sender,
      clientContact: llmPatch?.clientContact || parsed.clientContact,
      route: llmPatch?.route || parsed.route,
      travelDate: llmPatch?.travelDate || parsed.travelDate,
      returnDate: llmPatch?.returnDate || parsed.returnDate,
      pax: llmPatch?.pax ?? parsed.pax,
      teamTag: parsed.teamTag || '',
      queryDetails: combined.slice(0, 1500),
      ocrText,
      attachment,
      attendedBy: isFwd ? sender : '',
      status: isFwd ? 'Forwarded' : 'Pending',
      respondedAt: isFwd ? at.toISOString() : '',
      responseMinutes: isFwd ? 0 : null,
    };
    return this.store.addQuery(row, this.config.retentionDays ?? 30, this.config.ackWindowMinutes) ? row : null;
  }

  /**
   * Handle outbound fare quotes / ticket PDFs sent by our own account (in a group or 1-on-1 DM).
   * Matches any open query in the same chat or across chats by client phone number, marks it
   * `Fare Given` / `Ticket Issued` (backfilling missing route/date), or records a `Fare Given` row.
   */
  async handleOutgoingMessage(msg: BookingIncomingMessage, sessionId: string): Promise<BookingRow | null> {
    if (!this.config.enabled || !msg || !msg.chatId || msg.type === 'revoked') return null;
    const at = new Date((msg.timestamp || Date.now() / 1000) * 1000);
    const body = (msg.body || '').trim();
    const attachment = msg.media?.filename || '';

    let ocrText = '';
    const isPdfDoc =
      msg.type === 'document' &&
      Boolean(msg.media?.mimetype?.toLowerCase().includes('pdf') || msg.media?.filename?.toLowerCase().endsWith('.pdf'));
    if (this.config.ocrEnabled && msg.media?.data) {
      if (msg.type === 'image') ocrText = await this.ocr.extractText(msg.media.data);
      else if (isPdfDoc) ocrText = await this.ocr.extractPdfText(msg.media.data);
    }
    const combined = [body, ocrText].filter(Boolean).join('\n');
    if (!combined && !attachment) return null;
    if (isPortalOrInternalNotice(combined) || isTourItinerary(combined)) return null;

    const isRtTicketPdf = /\bRT\d+[A-Z0-9]*\.pdf\b/i.test(attachment);
    const looksLikeFareOrTicket =
      isRtTicketPdf ||
      /\b(normal\s+fare|special\s+fare|cancellation\s+charges|baggage|terminal|cabin|check-?in|non-?stop|duration|arrival|departure|economy|pnr|e-?ticket|booking\s*ref|total\s*fare|inr)\b/i.test(
        combined,
      ) ||
      /₹/.test(combined);
    if (!looksLikeFareOrTicket) return null;

    const parsed = parseBookingText(combined, at);
    const status: BookingStatus =
      isRtTicketPdf || /\b(pnr|e-?ticket|ticket\s*issued|confirmed)\b/i.test(combined)
        ? 'Ticket Issued'
        : 'Fare Given';

    const isGroup = msg.isGroup || msg.chatId.endsWith('@g.us');
    const dmRaw = !isGroup ? msg.chatId.replace(/@.*$/, '') : '';
    const dmPhone = dmRaw ? extractPhone(dmRaw) : '';
    const dmDigits = dmRaw.replace(/\D/g, '').slice(-10);

    const sameChatTarget = this.store.findQueryForMediaReply({
      chatId: msg.chatId,
      quotedMessageId: msg.quotedMessage?.id,
      route: parsed.route,
      sender: '__self__',
      at,
      windowMinutes: this.config.ackWindowMinutes,
    });
    const crossChatTarget =
      !sameChatTarget && dmDigits.length === 10
        ? this.store.findQueryByClientContact({
            clientContactDigits: dmDigits,
            route: parsed.route,
            at,
            windowMinutes: this.config.ackWindowMinutes,
          })
        : null;
    const target = sameChatTarget || crossChatTarget;
    if (target) {
      this.store.enrichMissingFields(target, {
        route: parsed.route,
        travelDate: parsed.travelDate,
        returnDate: parsed.returnDate,
        ocrText,
      });
      return this.store.applyStatus(target, status, 'Self / Team', at, attachment || undefined);
    }

    const resolvedName = isGroup
      ? await this.resolveGroupName(msg.chatId, sessionId, msg.groupName || msg.chatName)
      : msg.chatName || dmPhone || 'Direct chat';
    const tracked = this.trackedName(msg, resolvedName);
    if (isGroup && tracked === null) return null;

    const row: BookingRow = {
      id: msg.id,
      sessionId,
      chatId: msg.chatId,
      groupName: isGroup ? tracked || resolvedName : msg.chatName ? `Direct: ${msg.chatName}` : 'Direct chat',
      timestamp: at.toISOString(),
      querySentBy: msg.chatName || dmPhone || 'Direct',
      clientContact: dmPhone || parsed.clientContact,
      route: parsed.route,
      travelDate: parsed.travelDate,
      returnDate: parsed.returnDate,
      pax: parsed.pax,
      teamTag: parsed.teamTag || '',
      queryDetails: body,
      ocrText,
      attachment,
      attendedBy: 'Self / Team',
      status,
      respondedAt: at.toISOString(),
      responseMinutes: 0,
    };
    return this.store.addQuery(row, this.config.retentionDays ?? 30, this.config.ackWindowMinutes) ? row : null;
  }

  async rowsForDate(dateIso?: string): Promise<{ dateIso: string; rows: BookingRow[] }> {
    const date = dateIso || formatDate(new Date().toISOString(), this.config.timeZone);
    const rows = this.store.rowsForDate(date, this.config.timeZone);
    const missingNames = rows.some(r => !r.groupName || r.groupName.endsWith('@g.us'));
    if (missingNames) {
      const firstSession = rows.find(r => r.sessionId)?.sessionId;
      if (firstSession) {
        this.groupCacheAt = 0;
        await this.refreshGroupCache(firstSession);
      }
      return { dateIso: date, rows: this.store.rowsForDate(date, this.config.timeZone) };
    }
    return { dateIso: date, rows };
  }

  async generateReport(dateIso?: string): Promise<{ dateIso: string; rows: BookingRow[]; excel: Buffer }> {
    const { dateIso: date, rows } = await this.rowsForDate(dateIso);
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
      includeDms: Boolean(this.config.includeDms),
      timeZone: this.config.timeZone,
      reportTime: this.config.reportTime,
      ocrEnabled: this.config.ocrEnabled,
      totalRows: this.store.allRows().length,
      lastDailyReportDate: this.store.getLastDailyReportDate(),
    };
  }
}
