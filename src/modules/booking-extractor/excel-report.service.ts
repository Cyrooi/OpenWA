import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { BookingRow, BookingStatus } from './booking.types';

export const REPORT_COLUMNS: Array<{
  header: string;
  width: number;
  value: (r: BookingRow, i: number, tz: string) => string | number;
}> = [
  { header: 'S.No', width: 6, value: (_r, i) => i + 1 },
  { header: 'Date', width: 12, value: (r, _i, tz) => formatDate(r.timestamp, tz) },
  { header: 'Time', width: 10, value: (r, _i, tz) => formatTime(r.timestamp, tz) },
  { header: 'Group Name', width: 26, value: r => r.groupName },
  { header: 'Query Sent By', width: 22, value: r => r.querySentBy },
  { header: 'Client Contact', width: 18, value: r => r.clientContact },
  { header: 'Flight Sector / Route', width: 34, value: r => r.route },
  { header: 'Travel Date', width: 13, value: r => r.travelDate },
  { header: 'Return Date', width: 13, value: r => r.returnDate },
  { header: 'Pax', width: 7, value: r => r.pax ?? '' },
  { header: 'Query Details', width: 46, value: r => r.queryDetails },
  { header: 'Image / OCR Text', width: 46, value: r => r.ocrText },
  { header: 'Attachment', width: 24, value: r => r.attachment },
  { header: 'Attended By', width: 22, value: r => r.attendedBy },
  { header: 'Status', width: 18, value: r => r.status },
  { header: 'Response Time', width: 14, value: r => (r.responseMinutes === null ? '' : `${r.responseMinutes} min`) },
  { header: 'Group Query', width: 13, value: r => (r.pax !== null && r.pax > 10 ? 'Yes' : 'No') },
  { header: 'Team Mentioned', width: 24, value: r => r.teamTag || '' },
  { header: 'Attended Time', width: 14, value: (r, _i, tz) => (r.respondedAt ? formatTime(r.respondedAt, tz) : '') },
];

const STATUS_FILL: Record<BookingStatus, string> = {
  'Ticket Issued': 'C6EFCE',
  'Fare Given': 'DDEBF7',
  Spoken: 'E4DFEC',
  Forwarded: 'D9E1F2',
  'OK / Acknowledged': 'FFEB9C',
  Pending: 'FFC7CE',
};

export function formatDate(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(iso),
  );
}
export function formatTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone, hour: '2-digit', minute: '2-digit', hour12: true }).format(
    new Date(iso),
  );
}

@Injectable()
export class ExcelReportService {
  async generate(rows: BookingRow[], dateIso: string, timeZone = 'Asia/Kolkata'): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'OpenWA Booking Extractor';
    const ws = wb.addWorksheet('Booking Queries');
    ws.mergeCells(1, 1, 1, REPORT_COLUMNS.length);
    const titleCell = ws.getCell(1, 1);
    titleCell.value = `Roundtrip — WhatsApp Booking Queries — ${dateIso}`;
    titleCell.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2A44' } };
    titleCell.alignment = { vertical: 'middle' };
    ws.getRow(1).height = 26;

    const headerRow = ws.addRow(REPORT_COLUMNS.map(c => c.header));
    headerRow.eachCell(cell => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0E7C7B' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = { bottom: { style: 'thin' } };
    });
    ws.columns = REPORT_COLUMNS.map(c => ({ width: c.width }));
    ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: REPORT_COLUMNS.length } };
    ws.views = [{ state: 'frozen', ySplit: 2 }];

    rows.forEach((row, i) => {
      const excelRow = ws.addRow(REPORT_COLUMNS.map(c => c.value(row, i, timeZone)));
      excelRow.alignment = { vertical: 'top', wrapText: true };
      if (i % 2 === 1) {
        excelRow.eachCell(cell => {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F6FA' } };
        });
      }
      const statusCell = excelRow.getCell(REPORT_COLUMNS.findIndex(c => c.header === 'Status') + 1);
      statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${STATUS_FILL[row.status]}` } };
      statusCell.font = { bold: true };
      statusCell.alignment = { horizontal: 'center', vertical: 'top', wrapText: true };
    });
    if (rows.length === 0) ws.addRow(['No booking queries recorded for this date.']);

    const summary = wb.addWorksheet('Summary');
    summary.columns = [{ width: 34 }, { width: 14 }];
    const addSection = (title: string, counts: Map<string, number>) => {
      const t = summary.addRow([title]);
      t.font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
      t.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2A44' } };
      for (const [k, v] of [...counts.entries()].sort((a, b) => b[1] - a[1])) summary.addRow([k, v]);
      summary.addRow([]);
    };
    const byStatus = new Map<string, number>();
    const byAttendant = new Map<string, number>();
    const byGroup = new Map<string, number>();
    for (const r of rows) {
      byStatus.set(r.status, (byStatus.get(r.status) || 0) + 1);
      byAttendant.set(r.attendedBy || '(nobody yet)', (byAttendant.get(r.attendedBy || '(nobody yet)') || 0) + 1);
      byGroup.set(r.groupName, (byGroup.get(r.groupName) || 0) + 1);
    }
    summary.addRow([`Total queries on ${dateIso}`, rows.length]).font = { bold: true };
    summary.addRow([]);
    addSection('By Status', byStatus);
    addSection('By Attended By', byAttendant);
    addSection('By Group', byGroup);

    const buffer = await wb.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }
}
