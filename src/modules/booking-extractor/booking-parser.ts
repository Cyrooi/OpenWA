import { BookingStatus, ParsedBooking } from './booking.types';

/** City / airport name -> IATA code. Lower-case keys; longest match wins. */
export const CITY_TO_IATA: Record<string, string> = {
  chennai: 'MAA',
  madras: 'MAA',
  ahmedabad: 'AMD',
  ahmdebad: 'AMD',
  ahemdabad: 'AMD',
  amdavad: 'AMD',
  delhi: 'DEL',
  'new delhi': 'DEL',
  mumbai: 'BOM',
  bombay: 'BOM',
  bengaluru: 'BLR',
  bangalore: 'BLR',
  banglore: 'BLR',
  bengluru: 'BLR',
  hyderabad: 'HYD',
  hydrabad: 'HYD',
  kolkata: 'CCU',
  kolkatta: 'CCU',
  calcutta: 'CCU',
  chenai: 'MAA',
  jaipur: 'JAI',
  kochi: 'COK',
  cochin: 'COK',
  goa: 'GOI',
  pune: 'PNQ',
  coimbatore: 'CJB',
  madurai: 'IXM',
  trichy: 'TRZ',
  tiruchirappalli: 'TRZ',
  trivandrum: 'TRV',
  thiruvananthapuram: 'TRV',
  calicut: 'CCJ',
  kozhikode: 'CCJ',
  mangalore: 'IXE',
  mysore: 'MYQ',
  varanasi: 'VNS',
  lucknow: 'LKO',
  indore: 'IDR',
  nagpur: 'NAG',
  surat: 'STV',
  vadodara: 'BDQ',
  baroda: 'BDQ',
  rajkot: 'RAJ',
  bhopal: 'BHO',
  patna: 'PAT',
  guwahati: 'GAU',
  bhubaneswar: 'BBI',
  chandigarh: 'IXC',
  amritsar: 'ATQ',
  srinagar: 'SXR',
  jammu: 'IXJ',
  dehradun: 'DED',
  visakhapatnam: 'VTZ',
  vizag: 'VTZ',
  vijayawada: 'VGA',
  tirupati: 'TIR',
  hubli: 'HBX',
  belgaum: 'IXG',
  agartala: 'IXA',
  imphal: 'IMF',
  ranchi: 'IXR',
  raipur: 'RPR',
  udaipur: 'UDR',
  jodhpur: 'JDH',
  portblair: 'IXZ',
  'port blair': 'IXZ',
  andaman: 'IXZ',
  kullu: 'KUU',
  manali: 'KUU',
  dubai: 'DXB',
  'abu dhabi': 'AUH',
  sharjah: 'SHJ',
  doha: 'DOH',
  muscat: 'MCT',
  kuwait: 'KWI',
  riyadh: 'RUH',
  jeddah: 'JED',
  dammam: 'DMM',
  bahrain: 'BAH',
  singapore: 'SIN',
  'kuala lumpur': 'KUL',
  bangkok: 'BKK',
  colombo: 'CMB',
  male: 'MLE',
  maldives: 'MLE',
  kathmandu: 'KTM',
  dhaka: 'DAC',
  hongkong: 'HKG',
  'hong kong': 'HKG',
  tokyo: 'HND',
  haneda: 'HND',
  narita: 'NRT',
  kansai: 'KIX',
  osaka: 'KIX',
  seoul: 'ICN',
  beijing: 'PEK',
  shanghai: 'PVG',
  guangzhou: 'CAN',
  jakarta: 'CGK',
  bali: 'DPS',
  denpasar: 'DPS',
  manila: 'MNL',
  hanoi: 'HAN',
  'ho chi minh': 'SGN',
  saigon: 'SGN',
  london: 'LHR',
  heathrow: 'LHR',
  paris: 'CDG',
  toulouse: 'TLS',
  frankfurt: 'FRA',
  munich: 'MUC',
  amsterdam: 'AMS',
  zurich: 'ZRH',
  rome: 'FCO',
  milan: 'MXP',
  madrid: 'MAD',
  barcelona: 'BCN',
  vienna: 'VIE',
  istanbul: 'IST',
  athens: 'ATH',
  'new york': 'JFK',
  newark: 'EWR',
  chicago: 'ORD',
  'san francisco': 'SFO',
  'los angeles': 'LAX',
  toronto: 'YYZ',
  vancouver: 'YVR',
  sydney: 'SYD',
  melbourne: 'MEL',
  perth: 'PER',
  auckland: 'AKL',
  mauritius: 'MRU',
  nairobi: 'NBO',
  johannesburg: 'JNB',
  cairo: 'CAI',
  leh: 'IXL',
  bagdogra: 'IXB',
  kannur: 'CNN',
  pondicherry: 'PNY',
  puducherry: 'PNY',
  shirdi: 'SAG',
  aurangabad: 'IXU',
  jabalpur: 'JBP',
  gaya: 'GAY',
  gorakhpur: 'GOP',
  kanpur: 'KNU',
  tuticorin: 'TCR',
  salem: 'SXV',
  kashmir: 'SXR',
  phuket: 'HKT',
  krabi: 'KBV',
  pattaya: 'UTP',
  'chiang mai': 'CNX',
  'da nang': 'DAD',
  'phu quoc': 'PQC',
  'siem reap': 'REP',
  'phnom penh': 'PNH',
  langkawi: 'LGK',
  penang: 'PEN',
  almaty: 'ALA',
  tashkent: 'TAS',
  baku: 'GYD',
  tbilisi: 'TBS',
  medina: 'MED',
  madinah: 'MED',
  gatwick: 'LGW',
  manchester: 'MAN',
  birmingham: 'BHX',
  edinburgh: 'EDI',
  dublin: 'DUB',
  lisbon: 'LIS',
  prague: 'PRG',
  budapest: 'BUD',
  brussels: 'BRU',
  geneva: 'GVA',
  nice: 'NCE',
  venice: 'VCE',
  taipei: 'TPE',
};

const KNOWN_CODES = new Set(Object.values(CITY_TO_IATA));
const CODE_TO_CITY: Record<string, string> = {};
for (const [city, code] of Object.entries(CITY_TO_IATA)) {
  if (!CODE_TO_CITY[code]) CODE_TO_CITY[code] = city; // first entry per code is the canonical name
}
const title = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase());

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};
const MONTH_RE = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join('|');

function iso(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 10);
}

function inferYear(month: number, day: number, ref: Date, explicitYear?: number): string | null {
  if (explicitYear) return iso(explicitYear < 100 ? 2000 + explicitYear : explicitYear, month, day);
  let year = ref.getUTCFullYear();
  let candidate = iso(year, month, day);
  // A travel date well in the past almost always means next year (e.g. "1 jan" sent in December).
  if (candidate && Date.parse(candidate) < ref.getTime() - 30 * 24 * 3600 * 1000) {
    year += 1;
    candidate = iso(year, month, day);
  }
  return candidate;
}

/** All travel dates mentioned, in order, as ISO yyyy-mm-dd. */
export function extractDates(text: string, ref: Date): string[] {
  const found: Array<{ index: number; value: string }> = [];
  const push = (index: number, value: string | null) => {
    if (value) found.push({ index, value });
  };
  const lower = text.toLowerCase();
  const consumed: Array<[number, number]> = [];
  const overlaps = (start: number, end: number) => consumed.some(([s, e]) => start < e && end > s);

  // Range: "25th to 27th dec", "dec 25th to 27th", "25 dec to 27 dec", "25/12 to 27/12"
  const rangeRe = new RegExp(
    `(?:(${MONTH_RE})\\.?\\s*)?(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:(${MONTH_RE})\\.?)?\\s*(?:to|-|–|—)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:(${MONTH_RE})\\.?)?\\s*(\\d{4})?`,
    'g',
  );
  for (const m of lower.matchAll(rangeRe)) {
    const monthName = m[3] || m[5] || m[1];
    if (!monthName) continue;
    const month = MONTHS[monthName];
    const year = m[6] ? Number(m[6]) : undefined;
    push(m.index, inferYear(month, Number(m[2]), ref, year));
    push(m.index + 1, inferYear(month, Number(m[4]), ref, year));
    consumed.push([m.index, m.index + m[0].length]);
  }

  // "2027 January 22nd" / "January 22nd 2027" / "22nd january 2027" / "25 DEC" / "return feb 15th"
  const patterns: Array<{ re: RegExp; pick: (m: RegExpMatchArray) => [number, number, number | undefined] }> = [
    {
      re: new RegExp(`(\\d{4})\\s+(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?`, 'g'),
      pick: m => [Number(m[3]), MONTHS[m[2]], Number(m[1])],
    },
    {
      re: new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s*(${MONTH_RE})\\.?(?:\\s*,?\\s*(\\d{4}))?`, 'g'),
      pick: m => [Number(m[1]), MONTHS[m[2]], m[3] ? Number(m[3]) : undefined],
    },
    {
      re: new RegExp(`(${MONTH_RE})\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?`, 'g'),
      pick: m => [Number(m[2]), MONTHS[m[1]], m[3] ? Number(m[3]) : undefined],
    },
    {
      // Numeric d/m, d-m-y, d.m.y — day first (Indian convention). Not part of a phone number.
      re: /(?<!\d)(\d{1,2})[/\-.](\d{1,2})(?:[/.-](\d{2,4}))?(?!\d)/g,
      pick: m => [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined],
    },
  ];
  for (const { re, pick } of patterns) {
    for (const m of lower.matchAll(re)) {
      if (overlaps(m.index, m.index + m[0].length)) continue;
      const [day, month, year] = pick(m);
      if (month > 12 || day > 31) continue;
      push(m.index, inferYear(month, day, ref, year));
      consumed.push([m.index, m.index + m[0].length]);
    }
  }

  found.sort((a, b) => a.index - b.index);
  const out: string[] = [];
  for (const f of found) if (!out.includes(f.value)) out.push(f.value);
  if (out.length === 0) {
    if (/\b(today|tonight)\b/.test(lower)) out.push(ref.toISOString().slice(0, 10));
    else if (/\btomorrow\b|\btmrw\b/.test(lower)) {
      out.push(new Date(ref.getTime() + 24 * 3600 * 1000).toISOString().slice(0, 10));
    }
  }
  return out;
}

/** Route like "Chennai (MAA) -> Ahmedabad (AMD)" from city names and/or IATA codes. */
export function extractRoute(text: string): string {
  const hits: Array<{ index: number; code: string }> = [];
  const lower = text.toLowerCase();
  for (const [city, code] of Object.entries(CITY_TO_IATA)) {
    const re = new RegExp(`(?<![a-z])${city.replace(/ /g, '\\s+')}(?![a-z])`, 'g');
    for (const m of lower.matchAll(re)) hits.push({ index: m.index, code });
  }
  // Standalone known IATA codes (AMD-MAA, "Amd maa", MAA to CDG). Original case or lower both ok
  // because the code must be in the known set; skip codes already covered by a city-name hit.
  for (const m of text.matchAll(/(?<![A-Za-z])([A-Za-z]{3})(?![A-Za-z])/g)) {
    const code = m[1].toUpperCase();
    if (KNOWN_CODES.has(code)) hits.push({ index: m.index, code });
  }
  hits.sort((a, b) => a.index - b.index);
  const codes: string[] = [];
  for (const h of hits) {
    if (codes[codes.length - 1] !== h.code) codes.push(h.code);
  }
  // A single stray code is not a sector; require at least two distinct points.
  if (codes.length < 2) return '';
  // Collapse repeated multi-option flight screenshots (e.g. DEL->MAA->DEL->MAA->DEL->MAA) to DEL->MAA.
  const uniqueCodes = new Set(codes);
  if (codes.length > 3 && uniqueCodes.size === 2) {
    return [codes[0], codes[1]].map(c => `${title(CODE_TO_CITY[c] || c)} (${c})`).join(' -> ');
  }
  return codes.slice(0, 6).map(c => `${title(CODE_TO_CITY[c] || c)} (${c})`).join(' -> ');
}

export function extractPhone(text: string): string {
  const intl = text.match(/\+\d{1,3}[\s-]?\d{4,5}[\s-]?\d{4,6}/);
  const indian = text.match(/(?<!\d)(?:\+?91[\s-]?)?([6-9]\d{4})[\s-]?(\d{5})(?!\d)/);
  if (indian) return `+91 ${indian[1]} ${indian[2]}`;
  if (intl) return intl[0].replace(/[\s-]/g, ' ').trim();
  return '';
}

export function extractPax(text: string): number | null {
  const adultsChildren = text.match(/(\d{1,2})\s*(?:adults?|adt|a)\s*(?:\+|and|,)?\s*(\d{1,2})\s*(?:children|child|chd|c)\b/i);
  if (adultsChildren) {
    const sum = Number(adultsChildren[1]) + Number(adultsChildren[2]);
    if (sum > 0 && sum <= 500) return sum;
  }
  const m =
    text.match(/(\d{1,3})\s*(?:pax|passengers?|travellers?|travelers?|adults?|adt|persons?|people|members?|seats?|tickets?)\b/i) ||
    text.match(/\bpax\s*[:-]?\s*(\d{1,3})\b/i) ||
    text.match(/(?:^|\s)[x*]\s*(\d{1,2})(?=\s|$|[,.])/i);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 && n <= 500 ? n : null;
}

const ACK_PATTERNS: Array<{ status: BookingStatus; re: RegExp }> = [
  {
    status: 'Ticket Issued',
    re: /\b(ticket|tickets|pnr)\s+(issued|done|booked|confirmed|generated)\b|\bissued\s+(the\s+)?ticket\b/,
  },
  {
    status: 'Fare Given',
    re: /\b(fare|fares|rate|rates|price|prices|quote|quotation|cost)\s+(given|shared|sent|updated)\b|\bgiven\s+(the\s+)?(fare|fares|rates?|price)\b/,
  },
  { status: 'Spoken', re: /\b(spoken|spoke|called|calling|talked|discussed|call\s+done)\b/ },
  { status: 'Forwarded', re: /^(?:forwarded|fwded|fwd|shared\s+in\s+group|forwarded\s+to\s+team)\b/ },
  {
    status: 'OK / Acknowledged',
    re: /^(ok|okay|okk|ok\s+sir|okay\s+sir|ok\s+mam|ok\s+maam|ok\s+ji|noted|done|yes|yes\s+myself|myself|checking|will\s+check|working\s+on\s+it|on\s+it|sure|fine|alright|received|acknowledged)\b/,
  },
];

/** Status if this message is an acknowledgement/update, else null. */
export function classifyAck(text: string): BookingStatus | null {
  const clean = text
    .toLowerCase()
    .replace(/@\S+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  const words = clean.split(' ').length;
  for (const { status, re } of ACK_PATTERNS) {
    if (re.test(clean) && (words <= 10 || status !== 'OK / Acknowledged')) return status;
  }
  if (words <= 5 && /\b(ok|okay|okk|noted|checking|acknowledged)\b/.test(clean)) {
    return 'OK / Acknowledged';
  }
  return null;
}

const PROMO_PATTERNS: RegExp[] = [
  /\bgreetings\s+from\b/i,
  /\b(deal\s+on|today'?s?\s+deal|flash\s+(?:sale|deal)|fixed\s+departure|series\s+fare|special\s+offer|best\s+deals?|limited\s+seats?)\b/i,
  /\blive\s+pnr\b.*\binstant\s+ticket\b/i,
  /\b(utr\s*(?:no|number)?|neft|rtgs|imps|payment\s+(?:done|received|slip|screenshot)|gpay|phonepe|paytm)\b/i,
];

/** True for travel-agent deal broadcasts / fare sheets, which should not be extracted as client queries. */
export function isPromotionalMessage(text: string): boolean {
  if (PROMO_PATTERNS.some(re => re.test(text))) return true;
  const priceSlashMatches = text.match(/(?:@\s*\d{3,6}\s*\/-|\b\d{3,6}\s*\/-)/g);
  return (priceSlashMatches?.length ?? 0) >= 3;
}

const PORTAL_OR_INTERNAL_PATTERNS: RegExp[] = [
  /\bretrieve\s+another\s+booking\b/i,
  /\bcontinuously\s+checking\s+the\s+status\s+of\s+your\s+pay[mr]ent\b/i,
  /\bnot\s+make\s+multiple\s+payment/i,
  /\bbank\s+will\s+automatically\s+refund\s+money\b/i,
  /\bneed\s+help\s+with\s+your\s+booking\b/i,
  /\bwithin\s+24\s+hours\s+of\s+issuance\b/i,
  /\bdgca\s+guidelines\b/i,
  /\bunable\s+to\s+operate\s+the\s+group\b/i,
  /\bapproved\s+adult\s+fare\b/i,
  /\bkindly\s+confi(?:rm)?\s+the\s+cancel+ation\b/i,
];

/** True for airline portal status pages or internal airline/DGCA email screenshots, not client queries. */
export function isPortalOrInternalNotice(text: string): boolean {
  return PORTAL_OR_INTERNAL_PATTERNS.some(re => re.test(text));
}

/** True for day-by-day holiday/sightseeing tour itineraries (not flight-booking queries). */
export function isTourItinerary(text: string): boolean {
  const hasDayHeader = /^\s*\*?day\s+\d+\s*[-–—:]/im.test(text);
  const hasOvernightStay = /\bovernight\s+stay\s+(?:in|at)\b/i.test(text);
  const hasSightseeing =
    /\b(?:panoramic\s+(?:night\s+)?tour|night\s+tour|city\s+tour|guided\s+tour|sightseeing|meeting\s+point|open[- ]top[,\s]+double[- ]decker\s+bus)\b/i.test(
      text,
    );
  const hasFlightAsk = /\b(?:flight|flights|ticket|tickets|fare|fares|pnr|ticketing\s+team)\b/i.test(text);
  return hasDayHeader || hasOvernightStay || (hasSightseeing && !hasFlightAsk);
}

const QUERY_KEYWORDS =
  /\b(price|fare|fares|ticket|tickets|flight|flights|booking|book|quote|quotation|refund|reissue|reschedule|charges|cancellation|date\s+change|wheelchair|wheal\s*chair|boarding\s+pass|sector|sectors|pax|passenger|passengers|travel|call|call him|call her|please call|pls call|kya price|rate|rates|availability|available|direct|via|ticketing\s+team|domestic\s+ticketing|international\s+ticketing)\b/i;

/** Stronger service/ask keywords required when a message has only a date and no route, phone, pax, or team tag. */
const EXPLICIT_SERVICE_KEYWORDS =
  /\b(price|fare|fares|ticket|tickets|booking|quote|quotation|refund|reissue|reschedule|charges|cancellation|date\s+change|wheelchair|wheal\s*chair|boarding\s+pass|kya price|rate|rates)\b/i;

const NEGATIVE_AVAILABILITY_CHATTER =
  /\b(?:no\s+(?:flights?|seats?|options?|availability|direct\s+flights?)|not\s+(?:available|showing|operating)|sold\s+out|flights?\s+not\s+available|no\s+flights?\s+showing)\b/i;

export function extractTeamTag(text: string): string {
  const tags: string[] = [];
  if (/\bdomestic\s+ticketing(?:\s+team)?\b/i.test(text)) tags.push('Domestic Ticketing Team');
  if (/\binternational\s+ticketing(?:\s+team)?\b/i.test(text)) tags.push('International Ticketing Team');
  if (tags.length === 0 && /(?:^|\s)@?ticketing\s+team\b/i.test(text)) tags.push('Ticketing Team');
  if (/(?:^|\s)@?holidays?\s+team\b/i.test(text)) tags.push('Holidays Team');
  if (/(?:^|\s)@?visas?\s+team\b/i.test(text)) tags.push('Visa Team');
  return tags.join(', ');
}

export function isNonTicketingTeamOnly(text: string): boolean {
  const hasHolidaysOrVisa = /(?:^|\s)@?(?:holidays?|visas?)\s+team\b/i.test(text);
  const hasTicketing =
    /\b(?:domestic|international)\s+ticketing(?:\s+team)?\b/i.test(text) ||
    /(?:^|\s)@?ticketing\s+team\b/i.test(text);
  return hasHolidaysOrVisa && !hasTicketing;
}

export function parseBookingText(text: string, ref: Date): ParsedBooking {
  if (
    isPromotionalMessage(text) ||
    isNonTicketingTeamOnly(text) ||
    isTourItinerary(text) ||
    isPortalOrInternalNotice(text)
  ) {
    return { route: '', travelDate: '', returnDate: '', clientContact: '', pax: null, teamTag: '', isQuery: false, ackStatus: null };
  }
  const route = extractRoute(text);
  const dates = extractDates(text, ref);
  const clientContact = extractPhone(text);
  const pax = extractPax(text);
  const teamTag = extractTeamTag(text);
  const ackStatus = classifyAck(text);
  const hasKeyword = QUERY_KEYWORDS.test(text);
  const hasServiceKeyword = EXPLICIT_SERVICE_KEYWORDS.test(text);
  const isAvailabilityChatter = NEGATIVE_AVAILABILITY_CHATTER.test(text);
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  const isStandaloneContact = clientContact !== '' && wordCount <= 6;
  const isQuery =
    !ackStatus &&
    (route !== '' ||
      teamTag !== '' ||
      isStandaloneContact ||
      (!isAvailabilityChatter && dates.length > 0 && hasServiceKeyword) ||
      (clientContact !== '' && hasKeyword) ||
      (pax !== null && hasKeyword));
  return {
    route,
    travelDate: dates[0] || '',
    returnDate: dates[1] || '',
    clientContact,
    pax,
    teamTag,
    isQuery,
    ackStatus,
  };
}
