import { Injectable, OnModuleDestroy } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { BookingRow, BookingStatus } from './booking.types';

interface StoreShape {
  rows: BookingRow[];
  lastDailyReportDate: string;
}

const STATUS_RANK: Record<BookingStatus, number> = {
  Pending: 0,
  Forwarded: 1,
  'OK / Acknowledged': 1,
  Spoken: 2,
  'Fare Given': 3,
  'Ticket Issued': 4,
};

/**
 * JSON-file store for extracted booking rows. Deliberately not a TypeORM entity: this feature is
 * opt-in and self-contained, so it must not force a database migration on every OpenWA install.
 * Writes are debounced, serialized, and atomic (tmp file + rename) with synchronous flush on shutdown.
 */
@Injectable()
export class BookingStoreService implements OnModuleDestroy {
  private data: StoreShape = { rows: [], lastDailyReportDate: '' };
  private loaded = false;
  private dirty = false;
  private flushTimer: NodeJS.Timeout | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly filePath: string = process.env.BOOKING_EXTRACTOR_STORE_PATH || './data/booking-extractor.json',
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.writeChain.catch(() => undefined);
    this.flushSync();
  }

  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (this.filePath === ':memory:') return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<StoreShape>;
      this.data = {
        rows: Array.isArray(parsed.rows) ? parsed.rows : [],
        lastDailyReportDate: parsed.lastDailyReportDate || '',
      };
    } catch {
      this.data = { rows: [], lastDailyReportDate: '' };
    }
  }

  private save(): void {
    if (this.filePath === ':memory:') return;
    this.dirty = true;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushAsync();
    }, 250);
    this.flushTimer.unref?.();
  }

  /** Persist pending changes asynchronously without blocking the event loop. */
  flushAsync(): Promise<void> {
    if (this.filePath === ':memory:' || !this.dirty) return this.writeChain;
    this.dirty = false;
    const payload = JSON.stringify(this.data, null, 2);
    const target = this.filePath;
    const tmp = `${target}.tmp`;
    this.writeChain = this.writeChain
      .then(async () => {
        await fs.promises.mkdir(path.dirname(path.resolve(target)), { recursive: true });
        await fs.promises.writeFile(tmp, payload);
        await fs.promises.rename(tmp, target);
      })
      .catch(() => undefined);
    return this.writeChain;
  }

  /** Synchronous flush for process shutdown. */
  flushSync(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.filePath === ':memory:' || !this.dirty) return;
    this.dirty = false;
    fs.mkdirSync(path.dirname(path.resolve(this.filePath)), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.filePath);
  }

  /**
   * Insert a query row. Returns false when the message id was already recorded, or when an open/recent
   * row already exists with the same client contact, route, and travel date.
   */
  addQuery(row: BookingRow, retentionDays = 30, dedupeWindowMinutes = 720): boolean {
    this.load();
    if (this.data.rows.some(r => r.id === row.id)) return false;
    if (row.clientContact) {
      const normPhone = row.clientContact.replace(/\D/g, '');
      const rowTime = Date.parse(row.timestamp);
      const dup = this.data.rows.find(r => {
        if (!r.clientContact) return false;
        if (r.clientContact.replace(/\D/g, '') !== normPhone) return false;
        if (r.route !== row.route || r.travelDate !== row.travelDate) return false;
        return Math.abs(rowTime - Date.parse(r.timestamp)) <= dedupeWindowMinutes * 60_000;
      });
      if (dup) return false;
    }
    this.data.rows.push(row);
    this.pruneOlderThan(retentionDays, false);
    this.save();
    return true;
  }

  /** Remove rows older than `retentionDays` (no-op when <= 0). */
  pruneOlderThan(retentionDays: number, persist = true): number {
    if (!retentionDays || retentionDays <= 0) return 0;
    this.load();
    const cutoff = Date.now() - retentionDays * 24 * 3600 * 1000;
    const before = this.data.rows.length;
    this.data.rows = this.data.rows.filter(r => Date.parse(r.timestamp) >= cutoff);
    const removed = before - this.data.rows.length;
    if (removed > 0 && persist) this.save();
    return removed;
  }

  /** Backfill human-readable group names for rows still showing a raw JID. */
  updateGroupNames(nameByChatId: Map<string, string>): number {
    if (nameByChatId.size === 0) return 0;
    this.load();
    let updated = 0;
    for (const row of this.data.rows) {
      if (!row.groupName || row.groupName.endsWith('@g.us')) {
        const resolved = nameByChatId.get(row.chatId);
        if (resolved && resolved !== row.groupName) {
          row.groupName = resolved;
          updated += 1;
        }
      }
    }
    if (updated > 0) this.save();
    return updated;
  }

  /**
   * Attach an acknowledgement/update to a query. Quoted-reply id wins; otherwise the nearest
   * preceding still-pending query in the same chat inside the window, then (for a stronger
   * status) the most recent already-acknowledged query in the window.
   */
  applyAck(opts: {
    chatId: string;
    quotedMessageId?: string;
    status: BookingStatus;
    attendedBy: string;
    at: Date;
    windowMinutes: number;
  }): BookingRow | null {
    this.load();
    let row: BookingRow | undefined;
    if (opts.quotedMessageId) {
      row = this.data.rows.find(r => r.id === opts.quotedMessageId && r.chatId === opts.chatId);
    }
    if (!row) {
      const windowStart = opts.at.getTime() - opts.windowMinutes * 60_000;
      const inWindow = this.data.rows
        .filter(
          r =>
            r.chatId === opts.chatId &&
            Date.parse(r.timestamp) <= opts.at.getTime() &&
            Date.parse(r.timestamp) >= windowStart,
        )
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
      row =
        inWindow.find(r => r.status === 'Pending' && r.querySentBy !== opts.attendedBy) ||
        inWindow.find(r => STATUS_RANK[opts.status] > STATUS_RANK[r.status]);
    }
    if (!row) return null;
    return this.applyStatus(row, opts.status, opts.attendedBy, opts.at);
  }

  /**
   * Find an open query from another sender in the same chat that a fare/ticket image reply belongs to.
   */
  findQueryForMediaReply(opts: {
    chatId: string;
    quotedMessageId?: string;
    route: string;
    sender: string;
    at: Date;
    windowMinutes: number;
  }): BookingRow | null {
    this.load();
    if (opts.quotedMessageId) {
      const quoted = this.data.rows.find(
        r => r.id === opts.quotedMessageId && r.chatId === opts.chatId && r.querySentBy !== opts.sender,
      );
      if (quoted) return quoted;
    }
    const windowStart = opts.at.getTime() - opts.windowMinutes * 60_000;
    const candidates = this.data.rows
      .filter(
        r =>
          r.chatId === opts.chatId &&
          r.querySentBy !== opts.sender &&
          Date.parse(r.timestamp) <= opts.at.getTime() &&
          Date.parse(r.timestamp) >= windowStart &&
          r.status !== 'Ticket Issued',
      )
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    if (candidates.length === 0) return null;

    const replyCodes = new Set((opts.route.match(/\(([A-Z]{3})\)/g) || []).map(s => s.slice(1, 4)));
    if (replyCodes.size > 0) {
      const routeMatch = candidates.find(r => {
        const qCodes = (r.route.match(/\(([A-Z]{3})\)/g) || []).map(s => s.slice(1, 4));
        return qCodes.some(c => replyCodes.has(c));
      });
      if (routeMatch) return routeMatch;
    }
    return candidates.find(r => r.status === 'Pending' || r.status === 'Forwarded') || candidates[0] || null;
  }

  /**
   * Find an open query across any chat whose clientContact matches the given 10-digit phone number.
   */
  findQueryByClientContact(opts: {
    clientContactDigits: string;
    route: string;
    at: Date;
    windowMinutes: number;
  }): BookingRow | null {
    if (!opts.clientContactDigits) return null;
    this.load();
    const windowStart = opts.at.getTime() - opts.windowMinutes * 60_000;
    const candidates = this.data.rows
      .filter(r => {
        const digits = (r.clientContact || '').replace(/\D/g, '').slice(-10);
        if (!digits || digits !== opts.clientContactDigits) return false;
        const ts = Date.parse(r.timestamp);
        return ts <= opts.at.getTime() && ts >= windowStart && r.status !== 'Ticket Issued';
      })
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    if (candidates.length === 0) return null;

    const replyCodes = new Set((opts.route.match(/\(([A-Z]{3})\)/g) || []).map(s => s.slice(1, 4)));
    if (replyCodes.size > 0) {
      const routeMatch = candidates.find(r => {
        const qCodes = (r.route.match(/\(([A-Z]{3})\)/g) || []).map(s => s.slice(1, 4));
        return qCodes.some(c => replyCodes.has(c));
      });
      if (routeMatch) return routeMatch;
    }
    return candidates.find(r => r.status === 'Pending' || r.status === 'Forwarded') || candidates[0] || null;
  }

  /** Backfill missing route/dates/OCR on an existing query from a follow-up fare quote. */
  enrichMissingFields(
    row: BookingRow,
    patch: { route?: string; travelDate?: string; returnDate?: string; ocrText?: string },
  ): void {
    this.load();
    let changed = false;
    if (!row.route && patch.route) {
      row.route = patch.route;
      changed = true;
    }
    if (!row.travelDate && patch.travelDate) {
      row.travelDate = patch.travelDate;
      changed = true;
    }
    if (!row.returnDate && patch.returnDate) {
      row.returnDate = patch.returnDate;
      changed = true;
    }
    if (!row.ocrText && patch.ocrText) {
      row.ocrText = patch.ocrText;
      changed = true;
    }
    if (changed) this.save();
  }

  applyStatus(
    row: BookingRow,
    status: BookingStatus,
    attendedBy: string,
    at: Date,
    attachment?: string,
  ): BookingRow {
    this.load();
    const alreadyAttended = row.status !== 'Pending' && row.status !== 'Forwarded' && Boolean(row.attendedBy);
    if (STATUS_RANK[status] > STATUS_RANK[row.status] || (!alreadyAttended && STATUS_RANK[status] >= STATUS_RANK[row.status])) {
      row.status = status;
      if (!alreadyAttended) {
        row.attendedBy = attendedBy;
        row.respondedAt = at.toISOString();
        row.responseMinutes = Math.max(0, Math.round((at.getTime() - Date.parse(row.timestamp)) / 60_000));
      }
      if (attachment && !row.attachment) row.attachment = attachment;
      this.save();
    }
    return row;
  }

  rowsForDate(dateIso: string, timeZone: string): BookingRow[] {
    this.load();
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    return this.data.rows
      .filter(r => fmt.format(new Date(r.timestamp)) === dateIso)
      .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  }

  allRows(): BookingRow[] {
    this.load();
    return [...this.data.rows];
  }

  getLastDailyReportDate(): string {
    this.load();
    return this.data.lastDailyReportDate;
  }

  setLastDailyReportDate(dateIso: string): void {
    this.load();
    this.data.lastDailyReportDate = dateIso;
    this.save();
  }
}
