import ExcelJS from 'exceljs';
import { BookingExtractorService, BookingExtractorConfig } from './booking-extractor.service';
import { BookingStoreService } from './booking-store.service';
import { ExcelReportService } from './excel-report.service';
import { EmailReportService } from './email-report.service';
import { OcrService } from './ocr.service';
import { BookingIncomingMessage } from './booking.types';

const GROUP_ID = '120207000000000000@g.us';
const config: BookingExtractorConfig = {
  enabled: true,
  groups: new Map([[GROUP_ID, 'RT Test Operations']]),
  timeZone: 'Asia/Kolkata',
  reportTime: '20:00',
  ackWindowMinutes: 720,
  ocrEnabled: true,
};

function makeService(ocrText = '', configOverride?: Partial<BookingExtractorConfig>) {
  const store = new BookingStoreService(':memory:');
  const sent: unknown[] = [];
  const email = new EmailReportService(() => ({
    sendMail: (opts: unknown) => {
      sent.push(opts);
      return Promise.resolve({});
    },
  }));
  const svc = new BookingExtractorService(
    { register: jest.fn(), unregister: jest.fn() } as never,
    store,
    new ExcelReportService(),
    email,
    new OcrService(() => Promise.resolve(ocrText)),
    { ...config, ...configOverride },
  );
  return { svc, store, sent };
}

const base = (over: Partial<BookingIncomingMessage>): BookingIncomingMessage => ({
  id: 'm1',
  chatId: GROUP_ID,
  from: GROUP_ID,
  author: '919000000010@c.us',
  body: '',
  type: 'text',
  timestamp: Date.parse('2026-12-23T10:00:00+05:30') / 1000,
  isGroup: true,
  contact: { name: 'Test Sender' },
  ...over,
});

describe('BookingExtractorService', () => {
  it('extracts a group query and links an ok reply by quote', async () => {
    const { svc, store } = makeService();
    const row = await svc.handleMessage(
      base({ body: 'Chennai to Ahmedabad 25 DEC 3 pax client +91 90000 00001 kya price h' }),
      's1',
    );
    expect(row?.groupName).toBe('RT Test Operations');
    expect(row?.route).toContain('MAA');
    expect(row?.status).toBe('Pending');

    const acked = await svc.handleMessage(
      base({
        id: 'm2',
        body: 'ok sir',
        timestamp: Date.parse('2026-12-23T10:20:00+05:30') / 1000,
        contact: { name: 'Test Attendant' },
        quotedMessage: { id: 'm1', body: 'query' },
      }),
      's1',
    );
    expect(acked?.status).toBe('OK / Acknowledged');
    expect(acked?.attendedBy).toBe('Test Attendant');
    expect(acked?.responseMinutes).toBe(20);
    expect(store.allRows()).toHaveLength(1);
  });

  it('fallback ack matches nearest pending query; a later query does not steal it', async () => {
    const { svc, store } = makeService();
    await svc.handleMessage(base({ id: 'q1', body: 'Chennai to Jaipur 26 dec 2 pax fare' }), 's1');
    await svc.handleMessage(
      base({
        id: 'a1',
        body: 'spoken',
        contact: { name: 'Attendant A' },
        timestamp: Date.parse('2026-12-23T10:30:00+05:30') / 1000,
      }),
      's1',
    );
    await svc.handleMessage(
      base({
        id: 'q2',
        body: 'Delhi to Goa 27 dec 4 pax fare',
        timestamp: Date.parse('2026-12-23T11:00:00+05:30') / 1000,
      }),
      's1',
    );
    const rows = store.allRows();
    expect(rows.find(r => r.id === 'q1')?.status).toBe('Spoken');
    expect(rows.find(r => r.id === 'q2')?.status).toBe('Pending');
  });

  it('ignores chats outside the allowlist and dedupes message ids', async () => {
    const { svc, store } = makeService();
    expect(
      await svc.handleMessage(
        base({ chatId: '919000000099@c.us', isGroup: false, body: 'Chennai to Delhi 25 dec fare' }),
        's1',
      ),
    ).toBeNull();
    const msg = base({ body: 'Chennai to Delhi 25 dec fare' });
    expect(await svc.handleMessage(msg, 's1')).not.toBeNull();
    expect(await svc.handleMessage(msg, 's1')).toBeNull();
    expect(store.allRows()).toHaveLength(1);
  });

  it('tracks all group chats when BOOKING_EXTRACTOR_GROUPS is *', async () => {
    const { svc } = makeService('', { groups: new Map([['*', '*']]) });
    expect(
      await svc.handleMessage(
        base({ chatId: '919000000099@c.us', isGroup: false, body: 'Chennai to Delhi 25 dec fare' }),
        's1',
      ),
    ).toBeNull();
    const row = await svc.handleMessage(
      base({ chatId: '120363000000000001@g.us', groupName: 'Any Group', body: 'Chennai to Delhi 25 dec fare' }),
      's1',
    );
    expect(row?.groupName).toBe('Any Group');
  });

  it('tracks 1-on-1 direct chats (DMs) when includeDms is enabled with *', async () => {
    const { svc } = makeService('', {
      groups: new Map([['*', '*']]),
      includeDms: true,
    });
    const dm1 = await svc.handleMessage(
      base({
        id: 'dm1',
        chatId: '919000000099@c.us',
        isGroup: false,
        contact: { pushName: 'Manan Bhaiya' },
        body: 'Chennai Mumbai 21st 22nd 23rd best 3 flights bhej',
      }),
      's1',
    );
    expect(dm1).not.toBeNull();
    expect(dm1?.groupName).toBe('Direct: Manan Bhaiya');
    expect(dm1?.route).toBe('Chennai (MAA) -> Mumbai (BOM)');

    const dm2 = await svc.handleMessage(
      base({
        id: 'dm2',
        chatId: '919003059999@c.us',
        isGroup: false,
        from: '919003059999@c.us',
        author: undefined,
        contact: undefined,
        body: 'need rates for chennai to colombo feb 11th ( Srilankan) and rerurn colombo to udaipur (14th feb)',
      }),
      's1',
    );
    expect(dm2).not.toBeNull();
    expect(dm2?.route).toBe('Chennai (MAA) -> Colombo (CMB) -> Udaipur (UDR)');
    expect(dm2?.travelDate).toBe('2027-02-11');
    expect(dm2?.returnDate).toBe('2027-02-14');
  });

  it('marks group query as Fare Given and backfills route when outgoing DM fare is sent to client number', async () => {
    const { svc, store } = makeService(
      'Chennai - Chennai Airport (MAA) to Ahmedabad - Ahmedabad Airport (AMD)\n26 Dec 2026 Economy',
      { ocrEnabled: true },
    );

    // 1. Someone drops client number in the tracked group
    const groupQuery = await svc.handleMessage(
      base({
        id: 'g-phone-1',
        chatId: GROUP_ID,
        body: '+91 98410 10077',
      }),
      's1',
    );
    expect(groupQuery?.status).toBe('Pending');
    expect(groupQuery?.clientContact).toBe('+91 98410 10077');

    // 2. Our own account sends the fare screenshot in 1-on-1 DM to +91 98410 10077
    const updated = await svc.handleOutgoingMessage(
      base({
        id: 'dm-out-1',
        chatId: '919841010077@c.us',
        isGroup: false,
        type: 'image',
        body: 'Normal Fare Indigo Cancellation Charges:\nBefore 24 hours of departure: INR 4600',
        media: { data: 'base64img', mimetype: 'image/jpeg' },
      }),
      's1',
    );
    expect(updated?.id).toBe('g-phone-1');
    expect(updated?.status).toBe('Fare Given');
    expect(updated?.route).toBe('Chennai (MAA) -> Ahmedabad (AMD)');
    expect(store.allRows()).toHaveLength(1);
  });

  it('records standalone outgoing DM fare quote as Fare Given when no prior query exists', async () => {
    const { svc, store } = makeService(
      'Chennai - Chennai Airport (MAA) to Ahmedabad - Ahmedabad Airport (AMD)\n26 Dec 2026',
      { ocrEnabled: true },
    );

    const row = await svc.handleOutgoingMessage(
      base({
        id: 'dm-out-2',
        chatId: '919841010077@c.us',
        isGroup: false,
        type: 'image',
        body: 'Normal Fare Indigo Cancellation Charges:\nINR 4600',
        media: { data: 'base64img', mimetype: 'image/jpeg' },
      }),
      's1',
    );
    expect(row?.status).toBe('Fare Given');
    expect(row?.clientContact).toBe('+91 98410 10077');
    expect(row?.route).toBe('Chennai (MAA) -> Ahmedabad (AMD)');
    expect(store.allRows()).toHaveLength(1);
  });

  it('skips groups listed in excludedGroups even when BOOKING_EXTRACTOR_GROUPS is *', async () => {
    const { svc } = makeService('', {
      groups: new Map([['*', '*']]),
      excludedGroups: new Set(['120363000000000002@g.us', 'Skip Me Group']),
    });
    expect(
      await svc.handleMessage(
        base({ id: 'ex1', chatId: '120363000000000002@g.us', groupName: 'Some Group', body: 'Chennai to Delhi 25 dec fare' }),
        's1',
      ),
    ).toBeNull();
    expect(
      await svc.handleMessage(
        base({ id: 'ex2', chatId: '120363000000000003@g.us', groupName: 'skip me group', body: 'Chennai to Delhi 25 dec fare' }),
        's1',
      ),
    ).toBeNull();
    const kept = await svc.handleMessage(
      base({ id: 'keep1', chatId: '120363000000000004@g.us', groupName: 'Keep Group', body: 'Chennai to Delhi 25 dec fare' }),
      's1',
    );
    expect(kept?.groupName).toBe('Keep Group');
  });

  it('OCR itinerary image becomes a query with route/dates/pax from image text', async () => {
    const { svc } = makeService('Multi-city 18 May 2027 Chennai to Kansai, return 1 Jun 2027, 3 travellers');
    const row = await svc.handleMessage(
      base({
        id: 'img1',
        type: 'image',
        body: 'Price for this?',
        media: { mimetype: 'image/jpeg', data: Buffer.from('fake').toString('base64') },
      }),
      's1',
    );
    expect(row?.route).toContain('KIX');
    expect(row?.pax).toBe(3);
    expect(row?.ocrText).toContain('Kansai');
  });

  it('document attachment name is captured', async () => {
    const { svc } = makeService();
    const row = await svc.handleMessage(
      base({
        id: 'doc1',
        type: 'document',
        body: 'Manali tour quote 27 dec 2 pax Chennai to Delhi',
        media: { mimetype: 'application/pdf', filename: 'Sample-Tour-Quote.pdf' },
      }),
      's1',
    );
    expect(row?.attachment).toBe('Sample-Tour-Quote.pdf');
  });

  it('generates a readable Excel report and emails it via mocked transport', async () => {
    const { svc, sent } = makeService();
    await svc.handleMessage(base({ body: 'Chennai to Ahmedabad 25 DEC 3 pax client +91 90000 00001' }), 's1');
    const { dateIso, rows, excel } = await svc.generateReport('2026-12-23');
    expect(dateIso).toBe('2026-12-23');
    expect(rows).toHaveLength(1);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(excel as never);
    const ws = wb.getWorksheet('Booking Queries');
    expect(ws).toBeDefined();
    expect(ws?.getCell(2, 4).value).toBe('Group Name');
    expect(ws?.getCell(3, 4).value).toBe('RT Test Operations');
    expect(ws?.getCell(3, 15).value).toBe('Pending');
    expect(ws?.getCell(2, 17).value).toBe('Group Query');
    expect(ws?.getCell(3, 17).value).toBe('No');
    expect(wb.getWorksheet('Summary')).toBeDefined();

    process.env.SMTP_HOST = 'smtp.example.invalid';
    process.env.SMTP_USER = 'reports@example.invalid';
    try {
      const result = await svc.sendReport('2026-12-23');
      expect(result.rows).toBe(1);
    } finally {
      delete process.env.SMTP_HOST;
      delete process.env.SMTP_USER;
    }
    const mail = sent[0] as { to: string; attachments: Array<{ filename: string }> };
    expect(mail.to).toBe('backoffice@roundtrip.in');
    expect(mail.attachments[0].filename).toBe('Roundtrip-Booking-Report-2026-12-23.xlsx');
  });

  it('resolves group display names from SessionService and prunes old rows', async () => {
    const store = new BookingStoreService(':memory:');
    const email = new EmailReportService(() => ({ sendMail: () => Promise.resolve({}) }));
    const mockSessions = {
      listGroups: jest.fn().mockResolvedValue([{ id: '120363999@g.us', name: 'Resolved VIP Group' }]),
    };
    const mockLlm = {
      enrich: jest.fn().mockResolvedValue({ pax: 4 }),
    };
    const svc = new BookingExtractorService(
      { register: jest.fn(), unregister: jest.fn() } as never,
      store,
      new ExcelReportService(),
      email,
      new OcrService(() => Promise.resolve('')),
      { ...config, groups: new Map([['*', '*']]), retentionDays: 30 },
      mockSessions as never,
      mockLlm as never,
    );
    const row = await svc.handleMessage(
      base({ id: 'res1', chatId: '120363999@g.us', body: 'Chennai to Delhi 25dec fare' }),
      's1',
    );
    expect(row?.groupName).toBe('Resolved VIP Group');
    expect(row?.pax).toBe(4);

    // Old row (> 30 days) is pruned
    store.addQuery(
      {
        ...(row as NonNullable<typeof row>),
        id: 'old1',
        timestamp: '2026-01-01T00:00:00.000Z',
      },
      30,
    );
    expect(store.allRows().some(r => r.id === 'old1')).toBe(false);
  });

  it('marks a pending query as Fare Given when another sender replies with an itinerary/fare image', async () => {
    const store = new BookingStoreService(':memory:');
    const email = new EmailReportService(() => ({ sendMail: () => Promise.resolve({}) }));
    const ocrTexts = [
      'SXR - DEL Akasa Air 7078',
      'Srinagar Airport (SXR) to Delhi (DEL) Arrival 18:10 Baggage 15kg Terminal 1',
    ];
    const svc = new BookingExtractorService(
      { register: jest.fn(), unregister: jest.fn() } as never,
      store,
      new ExcelReportService(),
      email,
      new OcrService(() => Promise.resolve(ocrTexts.shift() || '')),
      config,
    );

    const q = await svc.handleMessage(
      base({
        id: 'q-akasa',
        type: 'image',
        body: 'Cost for Akasha',
        contact: { name: 'Seenu Alavandhar' },
        media: { mimetype: 'image/jpeg', data: 'ZmFrZQ==' },
        timestamp: Date.parse('2026-12-23T16:39:00+05:30') / 1000,
      }),
      's1',
    );
    expect(q?.status).toBe('Pending');

    const reply = await svc.handleMessage(
      base({
        id: 'r-bala',
        type: 'image',
        body: '',
        contact: { name: 'RT Bala Ticketing' },
        media: { mimetype: 'image/jpeg', data: 'ZmFrZTI=' },
        timestamp: Date.parse('2026-12-23T16:53:00+05:30') / 1000,
      }),
      's1',
    );
    expect(reply?.status).toBe('Fare Given');
    expect(reply?.attendedBy).toBe('RT Bala Ticketing');
    expect(reply?.responseMinutes).toBe(14);
    expect(store.allRows()).toHaveLength(1);

    const ticket = await svc.handleMessage(
      base({
        id: 't-bala',
        type: 'document',
        body: '',
        contact: { name: 'RT Bala Ticketing' },
        media: { mimetype: 'application/pdf', filename: 'RT24HL0045.pdf' },
        timestamp: Date.parse('2026-12-23T17:46:00+05:30') / 1000,
      }),
      's1',
    );
    expect(ticket?.status).toBe('Ticket Issued');
    expect(ticket?.attachment).toBe('RT24HL0045.pdf');
    expect(store.allRows()).toHaveLength(1);
  });

  it('marks forwarded queries and forwarded replies as Forwarded', async () => {
    const { svc, store } = makeService();
    const fwd = await svc.handleMessage(
      base({
        id: 'fwd1',
        isForwarded: true,
        body: 'Chennai to Delhi 28 dec 2 pax fare',
        contact: { name: 'Team Member' },
      }),
      's1',
    );
    expect(fwd?.status).toBe('Forwarded');
    expect(fwd?.attendedBy).toBe('Team Member');

    await svc.handleMessage(base({ id: 'q-raw', body: 'Mumbai to Dubai 29 dec fare' }), 's1');
    await svc.handleMessage(
      base({ id: 'ack-fwd', body: 'forwarded', contact: { name: 'Agent B' } }),
      's1',
    );
    expect(store.allRows().find(r => r.id === 'q-raw')?.status).toBe('Forwarded');
  });

  it('deduplicates same client contact + sector + date and preserves first attendant', async () => {
    const { svc, store } = makeService();
    await svc.handleMessage(
      base({
        id: 'dup1',
        body: 'Chennai to Delhi 28 dec 2 pax +91 98765 43210 fare',
        contact: { name: 'Sender 1' },
      }),
      's1',
    );
    await svc.handleMessage(
      base({
        id: 'dup2',
        body: 'Chennai to Delhi 28 dec 2 pax 9876543210 price',
        contact: { name: 'Sender 2' },
      }),
      's1',
    );
    expect(store.allRows()).toHaveLength(1);

    await svc.handleMessage(base({ id: 'ack1', body: 'ok', contact: { name: 'First Agent' } }), 's1');
    await svc.handleMessage(base({ id: 'ack2', body: 'fare given', contact: { name: 'Second Agent' } }), 's1');
    const row = store.allRows()[0];
    expect(row.attendedBy).toBe('First Agent');
    expect(row.status).toBe('Fare Given');
  });

  it('runs OCR on missed image queries during 30s DB sync and exposes includeDms in status', async () => {
    const store = new BookingStoreService(':memory:');
    const email = new EmailReportService(() => ({ sendMail: () => Promise.resolve({}) }));
    const mockRepo = {
      find: jest.fn().mockResolvedValue([
        {
          id: 'db-1',
          waMessageId: 'wa-img-1',
          sessionId: 's1',
          chatId: GROUP_ID,
          from: GROUP_ID,
          author: '919000000010@c.us',
          body: 'Please share fare',
          type: 'image',
          direction: 'incoming',
          timestamp: Math.floor(Date.now() / 1000) - 60,
          metadata: {
            notifyName: 'Sync Sender',
            media: { mimetype: 'image/jpeg', filename: 'route.jpg', data: 'ZmFrZQ==' },
          },
        },
      ]),
    };
    const svc = new BookingExtractorService(
      { register: jest.fn(), unregister: jest.fn() } as never,
      store,
      new ExcelReportService(),
      email,
      new OcrService(() => Promise.resolve('MAA - DEL 28 DEC 2 PAX')),
      { ...config, includeDms: true },
      undefined,
      undefined,
      mockRepo as never,
    );

    const processed = await svc.syncRecentMessages();
    expect(processed).toBe(1);
    const rows = store.allRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].ocrText).toBe('MAA - DEL 28 DEC 2 PAX');
    expect(rows[0].route).toContain('MAA');
    expect(svc.status().includeDms).toBe(true);
  });

  it('extracts route and PNR text from PDF attachments via unpdf seam', async () => {
    const store = new BookingStoreService(':memory:');
    const email = new EmailReportService(() => ({ sendMail: () => Promise.resolve({}) }));
    const svc = new BookingExtractorService(
      { register: jest.fn(), unregister: jest.fn() } as never,
      store,
      new ExcelReportService(),
      email,
      new OcrService(
        () => Promise.resolve(''),
        () => Promise.resolve('E-Ticket PNR: AB12CD Chennai (MAA) to Delhi (DEL) 29 DEC 2 pax'),
      ),
      config,
    );

    const row = await svc.handleMessage(
      base({
        id: 'pdf-1',
        type: 'document',
        body: 'Please check this ticket PDF',
        media: { mimetype: 'application/pdf', filename: 'itinerary.pdf', data: 'JVBERi0xLjQ=' },
      }),
      's1',
    );
    expect(row).not.toBeNull();
    expect(row?.attachment).toBe('itinerary.pdf');
    expect(row?.ocrText).toContain('PNR: AB12CD');
    expect(row?.route).toContain('MAA');
    expect(row?.route).toContain('DEL');
  });

  it('marks standalone fare/schedule image with sector as Fare Given instead of Pending', async () => {
    const { svc, store } = makeService(
      'Airline Departure Arrival Baggage Duration Cabin Fare Type Net Fare Srinagar (SXR) 26 Dec 2026 Delhi (DEL) 10911',
    );

    const row = await svc.handleMessage(
      base({
        id: 'fare-img-1',
        type: 'image',
        body: 'full schedule for tomorrow',
        contact: { name: 'Suresh RT' },
        media: { mimetype: 'image/jpeg', data: 'ZmFrZQ==' },
      }),
      's1',
    );
    expect(row).not.toBeNull();
    expect(row?.status).toBe('Fare Given');
    expect(row?.attendedBy).toBe('Suresh RT');
    expect(row?.route).toContain('SXR');
    expect(row?.route).toContain('DEL');
    expect(store.allRows()).toHaveLength(1);
  });

  it('pulls OCR details into queryDetails on forwarded client image ask and marks Fare Given when team replies with sector/fare image', async () => {
    const store = new BookingStoreService(':memory:');
    const email = new EmailReportService(() => ({ sendMail: () => Promise.resolve({}) }));
    const ocrTexts = [
      'IndiGo 20:15 - 21:50 SXR - DEL Direct ₹6,849 4 travellers Akasa Air 14:35 - 16:10 SXR - DEL ₹7,078',
      'Srinagar - Srinagar Airport (SXR) to Delhi (DEL) Arrival 25 Dec 2026 16:10 Baggage 15kg',
    ];
    const svc = new BookingExtractorService(
      { register: jest.fn(), unregister: jest.fn() } as never,
      store,
      new ExcelReportService(),
      email,
      new OcrService(() => Promise.resolve(ocrTexts.shift() || '')),
      config,
    );

    const q = await svc.handleMessage(
      base({
        id: 'sk-1',
        type: 'image',
        isForwarded: true,
        body: 'Cost for Akasha',
        contact: { name: 'SK Vacations' },
        media: { mimetype: 'image/jpeg', data: 'ZmFrZQ==' },
        timestamp: Date.parse('2026-12-24T16:39:00+05:30') / 1000,
      }),
      's1',
    );
    expect(q?.status).toBe('Pending');
    expect(q?.pax).toBe(4);
    expect(q?.route).toBe('Srinagar (SXR) -> Delhi (DEL)');
    expect(q?.queryDetails).toContain('Cost for Akasha');
    expect(q?.queryDetails).toContain('Akasa Air 14:35 - 16:10');

    const reply = await svc.handleMessage(
      base({
        id: 'bala-1',
        type: 'image',
        body: '',
        contact: { name: 'RT Bala Ticketing' },
        media: { mimetype: 'image/jpeg', data: 'ZmFrZTI=' },
        timestamp: Date.parse('2026-12-24T16:53:00+05:30') / 1000,
      }),
      's1',
    );
    expect(reply?.status).toBe('Fare Given');
    expect(reply?.attendedBy).toBe('RT Bala Ticketing');
    expect(reply?.travelDate).toBe('2026-12-25');
    expect(reply?.responseMinutes).toBe(14);
    expect(store.allRows()).toHaveLength(1);
  });

  it('matches late fare replies up to 48h later and records query and fare-given timings', async () => {
    const store = new BookingStoreService(':memory:');
    const email = new EmailReportService(() => ({ sendMail: () => Promise.resolve({}) }));
    const ocrTexts = [
      'Srinagar (SXR) to Delhi (DEL) 26 Dec 2026 Total Fare INR 7078',
    ];
    const svc = new BookingExtractorService(
      { register: jest.fn(), unregister: jest.fn() } as never,
      store,
      new ExcelReportService(),
      email,
      new OcrService(() => Promise.resolve(ocrTexts.shift() || '')),
      { ...config, ackWindowMinutes: 2880 },
    );

    const q = await svc.handleMessage(
      base({
        id: 'late-q1',
        body: 'Srinagar to Delhi 26 dec 2 pax fare',
        contact: { name: 'SK Vacations' },
        timestamp: Date.parse('2026-12-24T18:00:00+05:30') / 1000,
      }),
      's1',
    );
    expect(q?.status).toBe('Pending');

    const reply = await svc.handleMessage(
      base({
        id: 'late-r1',
        type: 'image',
        body: '',
        contact: { name: 'RT Bala Ticketing' },
        media: { mimetype: 'image/jpeg', data: 'ZmFrZTI=' },
        timestamp: Date.parse('2026-12-25T14:00:00+05:30') / 1000, // 20 hours later
      }),
      's1',
    );
    expect(reply?.status).toBe('Fare Given');
    expect(reply?.attendedBy).toBe('RT Bala Ticketing');
    expect(reply?.respondedAt).toBe(new Date('2026-12-25T14:00:00+05:30').toISOString());
    expect(reply?.responseMinutes).toBe(20 * 60);
    expect(store.allRows()).toHaveLength(1);
  });
});
