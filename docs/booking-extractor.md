# Booking Extractor (Roundtrip)

Opt-in module that watches specific WhatsApp groups/chats, extracts flight-booking queries,
tracks who attended each query, and emails a neat Excel report at the end of the day
(default recipient `backoffice@roundtrip.in`).

> Note: `chatnoir-eu/chatnoir-warc-dl` was checked and **not** integrated — it is a WARC
> web-archive/GPU pipeline, unrelated to WhatsApp. Image-to-text here uses OCR (tesseract.js).

## What it extracts

Per query: date, time, **group name** (auto-resolved from WhatsApp), who sent the query, client contact number mentioned,
flight sector/route (city names and IATA codes, with multi-option OCR collapse), travel date, return date, pax, query details,
image OCR text, attachment name, who attended, status
(`Pending`, `Forwarded`, `OK / Acknowledged`, `Spoken`, `Fare Given`, `Ticket Issued`), response time, **Group Query** (`Yes` when `pax > 10`), and **Team Mentioned** (`Domestic Ticketing Team`, `International Ticketing Team`, `Ticketing Team`).

Key extraction & attendance rules:
- **30-second DB sync:** In addition to real-time `message:received` hooks, polls OpenWA's `messages` table every 30s so restarts/reconnects never miss queries.
- **Smart attendance:** Quoted replies, short text replies (`@name ok`, `fares given`, `call done`, `forwarded`), fare/itinerary screenshots (`Fare Given`), and `RT*.pdf` ticket attachments (`Ticket Issued`) automatically update the matching query while preserving the first attendant.
- **Noise filtering & dedupe:** Skips forwarded promotional deal blasts, payment/UTR receipts, and Holiday/Visa-only tags (unless a ticketing team is also mentioned); deduplicates repeated queries with the same client contact + sector + date.
- **Optional LLM fallback:** Set `BOOKING_LLM_ENABLED=true` to enrich missing `route`/`travelDate`/`pax` via an OpenAI-compatible endpoint (fails open if unavailable).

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
   # Optional: set true to also extract queries from 1-on-1 Direct Chats (DMs) when BOOKING_EXTRACTOR_GROUPS=*
   BOOKING_EXTRACTOR_INCLUDE_DMS=false
   # Optional: comma-separated chatIds (@g.us) or group names to exclude even when BOOKING_EXTRACTOR_GROUPS=*
   BOOKING_EXTRACTOR_EXCLUDE_GROUPS=
   # Optional: keep extracted rows for N days (default 30; 0 = keep all)
   BOOKING_RETENTION_DAYS=30
   # Optional: LLM fallback when regex misses route/date/pax
   BOOKING_LLM_ENABLED=false
   BOOKING_LLM_URL=http://host.docker.internal:3001/v1/chat/completions
   BOOKING_LLM_MODEL=gpt-4o-mini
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

- **Dashboard UI:** Open `/booking-reports` in the OpenWA dashboard (`http://localhost:2785/booking-reports`) to view/filter queries, download Excel, or send the email report.
- `GET /api/booking-extractor/status` — returns `enabled`, `trackedChats`, `excludedChats`, `timeZone`, `reportTime`, `ocrEnabled`, `totalRows`, `lastDailyReportDate`
- `GET /api/booking-extractor/rows?date=2026-12-23` — list extracted rows for a date (auto-backfills group names)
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
  verify. PDF attachment text is extracted via `unpdf` when inline/local PDF data is available;
  scanned/image-only PDFs still fall back to file name and caption.
- Extraction is rule-based (sectors, dates, phones, pax, status phrases). Unusual formats may
  land as `Pending` with the full message in Query Details for manual follow-up.
