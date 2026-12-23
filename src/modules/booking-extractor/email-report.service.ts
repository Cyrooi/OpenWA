import { Injectable } from '@nestjs/common';
import { createLogger } from '../../common/services/logger.service';
import * as nodemailer from 'nodemailer';
import { BookingRow } from './booking.types';

export interface MailTransport {
  sendMail: (opts: nodemailer.SendMailOptions) => Promise<unknown>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  to: string;
}

export function smtpConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SmtpConfig {
  return {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT || 587),
    secure: env.SMTP_SECURE === 'true',
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.BOOKING_REPORT_FROM || env.SMTP_USER || '',
    to: env.BOOKING_REPORT_TO || 'backoffice@roundtrip.in',
  };
}

@Injectable()
export class EmailReportService {
  private readonly logger = createLogger('EmailReportService');

  /** Transport factory seam for tests; default builds a real SMTP transport from env. */
  constructor(
    private readonly transportFactory: (cfg: SmtpConfig) => MailTransport = cfg =>
      nodemailer.createTransport({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
      }),
  ) {}

  async sendDailyReport(
    dateIso: string,
    rows: BookingRow[],
    excel: Buffer,
    cfg: SmtpConfig = smtpConfigFromEnv(),
  ): Promise<void> {
    if (!cfg.host || !cfg.from) {
      throw new Error('SMTP is not configured: set SMTP_HOST and SMTP_USER/BOOKING_REPORT_FROM in .env');
    }
    const byStatus = new Map<string, number>();
    for (const r of rows) byStatus.set(r.status, (byStatus.get(r.status) || 0) + 1);
    const statusLines = [...byStatus.entries()].map(([s, n]) => `<li>${escapeHtml(s)}: <b>${n}</b></li>`).join('');
    const filename = `Roundtrip-Booking-Report-${dateIso}.xlsx`;
    await this.transportFactory(cfg).sendMail({
      from: cfg.from,
      to: cfg.to,
      subject: `Roundtrip WhatsApp Booking Report — ${dateIso} (${rows.length} queries)`,
      html:
        `<p>Hello team,</p><p>Attached is the WhatsApp booking-query report for <b>${escapeHtml(dateIso)}</b>.</p>` +
        `<p>Total queries: <b>${rows.length}</b></p><ul>${statusLines}</ul>` +
        `<p>Generated automatically by OpenWA Booking Extractor.</p>`,
      attachments: [{ filename, content: excel }],
    });
    this.logger.log(`Booking report for ${dateIso} emailed to ${cfg.to} (${rows.length} rows)`);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
