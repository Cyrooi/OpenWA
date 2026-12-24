import { classifyAck, extractDates, extractPax, extractPhone, extractRoute, parseBookingText } from './booking-parser';

const REF = new Date('2026-12-23T12:00:00Z');

describe('extractRoute', () => {
  it('city names', () => {
    expect(extractRoute('Chennai to Ahmedabad, 3 pax')).toBe('Chennai (MAA) -> Ahmedabad (AMD)');
  });
  it('IATA pair with dash', () => {
    expect(extractRoute('AMD-MAA fare please')).toBe('Ahmedabad (AMD) -> Chennai (MAA)');
  });
  it('bare codes, mixed case', () => {
    expect(extractRoute('Amd maa 25 dec')).toBe('Ahmedabad (AMD) -> Chennai (MAA)');
  });
  it('multi-city with and', () => {
    expect(extractRoute('Chennai to Paris and Toulouse (france)')).toBe(
      'Chennai (MAA) -> Paris (CDG) -> Toulouse (TLS)',
    );
  });
  it('single city is not a sector', () => {
    expect(extractRoute('Chennai office meeting')).toBe('');
  });
});

describe('extractDates', () => {
  it('25 DEC', () => expect(extractDates('travel 25 DEC', REF)).toEqual(['2026-12-25']));
  it('23/12 numeric day-first', () => expect(extractDates('on 23/12', REF)).toEqual(['2026-12-23']));
  it('25th to 27th with month after', () =>
    expect(extractDates('25th to 27th Dec', REF)).toEqual(['2026-12-25', '2026-12-27']));
  it('31st dec or 1 jan rolls into next year', () =>
    expect(extractDates('31st dec or 1 jan', REF)).toEqual(['2026-12-31', '2027-01-01']));
  it('2027 January 22nd / return feb 15th', () =>
    expect(extractDates('2027 January 22nd, return feb 15th', REF)).toEqual(['2027-01-22', '2027-02-15']));
  it('does not read a phone number as a date', () => expect(extractDates('call +91 90000 00001', REF)).toEqual([]));
});

describe('phone and pax', () => {
  it('indian mobile formats', () => {
    expect(extractPhone('client +91 90000 00001 pls call')).toBe('+91 90000 00001');
    expect(extractPhone('contact 9000000002')).toBe('+91 90000 00002');
  });
  it('pax variants', () => {
    expect(extractPax('3 pax via or direct')).toBe(3);
    expect(extractPax('3 travellers')).toBe(3);
    expect(extractPax('pax: 20')).toBe(20);
    expect(extractPax('no count here')).toBeNull();
  });
});

describe('classifyAck', () => {
  it.each([
    ['ok', 'OK / Acknowledged'],
    ['ok sir', 'OK / Acknowledged'],
    ['Okay', 'OK / Acknowledged'],
    ['spoken', 'Spoken'],
    ['fare given', 'Fare Given'],
    ['already rates given', 'Fare Given'],
    ['ticket issued', 'Ticket Issued'],
    ['yes myself', 'OK / Acknowledged'],
    ['checking', 'OK / Acknowledged'],
  ])('%s -> %s', (text, status) => expect(classifyAck(text)).toBe(status));

  it('a real query is not an ack', () => {
    expect(classifyAck('Chennai to Jaipur 25 dec fare please')).toBeNull();
  });
});

describe('parseBookingText', () => {
  it('full group query', () => {
    const p = parseBookingText('Chennai to Jaipur 25 DEC 3 pax client +91 90000 00001 via or direct kya price h', REF);
    expect(p.isQuery).toBe(true);
    expect(p.route).toBe('Chennai (MAA) -> Jaipur (JAI)');
    expect(p.travelDate).toBe('2026-12-25');
    expect(p.clientContact).toBe('+91 90000 00001');
    expect(p.pax).toBe(3);
  });
  it('casual chat is not a query', () => {
    expect(parseBookingText('good morning everyone', REF).isQuery).toBe(false);
  });
  it('ack is not a query', () => {
    const p = parseBookingText('ok sir', REF);
    expect(p.isQuery).toBe(false);
    expect(p.ackStatus).toBe('OK / Acknowledged');
  });
  it('handles shorthand dates, xN pax, adults+children, and expanded cities', () => {
    const p = parseBookingText('Bagdogra to Phuket 25dec x 4 fare', REF);
    expect(p.isQuery).toBe(true);
    expect(p.route).toBe('Bagdogra (IXB) -> Phuket (HKT)');
    expect(p.travelDate).toBe('2026-12-25');
    expect(p.pax).toBe(4);

    const p2 = parseBookingText('Chennai to Dubai tomorrow 2 adults 1 child ticket', REF);
    expect(p2.travelDate).toBe('2026-12-24');
    expect(p2.pax).toBe(3);
  });
  it('ignores forwarded promotional deal broadcasts', () => {
    const promo = `GREETINGS FROM KRISHNA TRAVELS
DEAL ON 24 DECEMBER - 11:50
https://krishnatravels.com/
BANGALORE - JODHPUR
6E INDIGO 06.30 - 09.00
08, 09, 10, 12 JAN @9191/-
13 JAN @9444/-
11 JAN @9450/-
Live PNR - Live Booking - Instant Ticket
Call & WhatsApp 963 963 4010`;
    expect(parseBookingText(promo, REF).isQuery).toBe(false);
  });
  it('captures ticketing team mentions with queries', () => {
    const p1 = parseBookingText('9442626871\nDomestic ticketing team pls call', REF);
    expect(p1.isQuery).toBe(true);
    expect(p1.teamTag).toBe('Domestic Ticketing Team');
    expect(p1.clientContact).toBe('+91 94426 26871');

    const p2 = parseBookingText('7200569916- @ticketing team, pls call', REF);
    expect(p2.isQuery).toBe(true);
    expect(p2.teamTag).toBe('Ticketing Team');

    const p3 = parseBookingText('International ticketing team please check DEL-LHR', REF);
    expect(p3.isQuery).toBe(true);
    expect(p3.teamTag).toBe('International Ticketing Team');
  });
  it('classifies tagged ok, fares given, and spoken replies', () => {
    expect(parseBookingText('@Seenu ok', REF).ackStatus).toBe('OK / Acknowledged');
    expect(parseBookingText('fares given', REF).ackStatus).toBe('Fare Given');
    expect(parseBookingText('call done', REF).ackStatus).toBe('Spoken');
  });
  it('skips holiday/visa-only team tags but keeps when ticketing is also mentioned', () => {
    expect(parseBookingText('MAA DXB MAA 03Jan - 4Jan @holiday team pls call', REF).isQuery).toBe(false);
    expect(parseBookingText('USA visa needed @visa team', REF).isQuery).toBe(false);

    const all3 = parseBookingText('MAA DXB 03Jan @ticketing team @holiday team @visa team', REF);
    expect(all3.isQuery).toBe(true);
    expect(all3.teamTag).toBe('Ticketing Team, Holidays Team, Visa Team');
  });
  it('collapses repeated multi-option OCR routes and skips payment receipts', () => {
    const p = parseBookingText('DEL MAA\nDEL MAA\nDEL MAA\nDEL MAA fare', REF);
    expect(p.route).toBe('Delhi (DEL) -> Chennai (MAA)');
    expect(parseBookingText('Payment done UTR 123456789 DEL MAA', REF).isQuery).toBe(false);

    const typo = parseBookingText('Need 3rd jan Ahmdebad to chennai 2 tickets', REF);
    expect(typo.isQuery).toBe(true);
    expect(typo.route).toBe('Ahmedabad (AMD) -> Chennai (MAA)');
    expect(typo.pax).toBe(2);
  });
});
