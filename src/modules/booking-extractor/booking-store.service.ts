import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { BookingRow, BookingStatus } from './booking.types';

interface StoreShape {
  rows: BookingRow[];
  lastDailyReportDate: string;
}

const STATUS_RANK: Record<BookingStatus, number> = {
  Pending: 0,
  'OK / Acknowledged': 1,
  Spoken: 2,
  'Fare Given': 3,
  'Ticket Issued': 4,
};

/**
 * JSON-file store for extracted booking rows. Deliberately not a TypeORM entity: this feature is
 * opt-in and self-contained, so it must not force a database migration on every OpenWA install.
 * Writes are atomic (tmp file + rename) and rows are deduped by WhatsApp message id.
 */
@Injectable()
export class BookingStoreService {
  private data: StoreShape = { rows: [], lastDailyReportDate: '' };
  private loaded = false;

  constructor(
    private readonly filePath: string = process.env.BOOKING_EXTRACTOR_STORE_PATH || './data/booking-extractor.json',
  ) {}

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
    fs.mkdirSync(path.dirname(path.resolve(this.filePath)), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.filePath);
  }

  /** Insert a query row. Returns false when the message id was already recorded. */
  addQuery(row: BookingRow, retentionDays = 30): boolean {
    this.load();
    if (this.data.rows.some(r => r.id === row.id)) return false;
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
    if (STATUS_RANK[opts.status] >= STATUS_RANK[row.status]) {
      row.status = opts.status;
      row.attendedBy = opts.attendedBy;
      row.respondedAt = opts.at.toISOString();
      row.responseMinutes = Math.max(0, Math.round((opts.at.getTime() - Date.parse(row.timestamp)) / 60_000));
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
