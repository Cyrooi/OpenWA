# Booking Extractor (Roundtrip)

Opt-in module that watches specific WhatsApp groups/chats, extracts flight-booking queries,
tracks who attended each query, and emails a neat Excel report at the end of the day
(default recipient `backoffice@roundtrip.in`).

> Note: `chatnoir-eu/chatnoir-warc-dl` was checked and **not** integrated — it is a WARC
> web-archive/GPU pipeline, unrelated to WhatsApp. Image-to-text here uses OCR (tesseract.js).

## What it extracts

Per query: date, time, **group name**, who sent the query, client contact number mentioned,
flight sector/route (city names and IATA codes), travel date, return date, pax, query details,
image OCR text, attachment name, who attended, status
(`Pending`, `OK / Acknowledged`, `Spoken`, `Fare Given`, `Ticket Issued`) and response time.

Attended/status matching: a quoted reply to the query wins; otherwise a short acknowledgement
(`ok`, `ok sir`, `spoken`, `fare given`, `rates given`, `ticket issued`, `yes myself`, `checking`…)
in the same chat is linked to the nearest preceding pending query within
`BOOKING_ACK_WINDOW_MINUTES` (default 12 hours). Image itineraries are OCR'd and the same
extraction runs over the image text plus caption. Document names (e.g. a tour-quote PDF) are
recorded in the Attachment column.

Only chats in the allowlist are read (or all WhatsApp groups when `BOOKING_EXTRACTOR_GROUPS=*`, minus any groups listed in `BOOKING_EXTRACTOR_EXCLUDE_GROUPS`). With an empty allowlist, nothing is extracted.

## Setup (Windows, existing clone at `E:\Ahmed Projects\OpenWA`)

1. Copy the changed files over your clone (keep folder structure), then:
   `npm install`
2. In `.env` set:

   ```env
   AUTO_START_SESSIONS=true
   ENGINE_TYPE=baileys
   BOOKING_EXTRACTOR_ENABLED=true
   # chatId=Display Name, comma-separated, or * to track all WhatsApp groups (excluding personal DMs).
   BOOKING_EXTRACTOR_GROUPS=*
   # Optional: comma-separated chatIds (@g.us) or group names to exclude even when BOOKING_EXTRACTOR_GROUPS=*
   BOOKING_EXTRACTOR_EXCLUDE_GROUPS=
   BOOKING_REPORT_TIME=22:00
   BOOKING_REPORT_TIMEZONE=Asia/Kolkata
   BOOKING_REPORT_TO=backoffice@roundtrip.in
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=reports@your-domain.example
   # For Gmail / Google Workspace with 2-Step Verification, use a 16-character App Password (no spaces).
   SMTP_PASS=your-16-char-app-password
   BOOKING_REPORT_FROM=Chat Extractor <reports@your-domain.example>
   ```

   Keep SMTP credentials only in this local `.env` — never in chat or in git. `docker-compose.yml` forwards all `BOOKING_*` and `SMTP_*` variables to `openwa-api`.

3. Build and start OpenWA as usual (`npm run build`, then your normal start command),
   link a **dedicated** WhatsApp number (unofficial gateway = ban risk; do not use your main
   personal/business number), and make sure that number is a member of the tracked groups.
4. **Test first with a test group**: add only a test group to `BOOKING_EXTRACTOR_GROUPS`,
   send a sample query + an `ok` reply + an itinerary image, then check the report before
   adding real groups or relying on the daily email.

## Manual report / send (admin API key)

- `GET /api/booking-extractor/status` — returns `enabled`, `trackedChats`, `excludedChats`, `timeZone`, `reportTime`, `ocrEnabled`, `totalRows`, `lastDailyReportDate`
- `GET /api/booking-extractor/report?date=2026-12-23` — download Excel
- `POST /api/booking-extractor/send` with `{ "date": "2026-12-23" }` — email it now

These require an ADMIN, unscoped API key.

## Storage

Rows are kept in a JSON store (`BOOKING_EXTRACTOR_STORE_PATH`, default
`./data/booking-extractor.json`), deduped by WhatsApp message id, so the daily report survives
restarts. Back this file up with the rest of `data/`; it contains client contact numbers, so
treat it as private business data.

## Limits to know

- Group display names come from your `chatId=Name` mapping (the inbound payload does not carry
  the group subject), so keep the mapping updated if a group is renamed.
- OCR quality depends on image clarity; the raw OCR text is kept in the Excel so a human can
  verify. PDF attachment _contents_ are not parsed — only the file name and caption.
- Extraction is rule-based (sectors, dates, phones, pax, status phrases). Unusual formats may
  land as `Pending` with the full message in Query Details for manual follow-up.
