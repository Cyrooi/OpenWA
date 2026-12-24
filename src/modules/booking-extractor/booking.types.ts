export type BookingStatus = 'Pending' | 'Forwarded' | 'OK / Acknowledged' | 'Spoken' | 'Fare Given' | 'Ticket Issued';

export interface BookingRow {
  /** WhatsApp message id of the query (dedupe key). */
  id: string;
  sessionId: string;
  chatId: string;
  groupName: string;
  /** ISO timestamp of the query message. */
  timestamp: string;
  querySentBy: string;
  clientContact: string;
  route: string;
  travelDate: string;
  returnDate: string;
  pax: number | null;
  teamTag?: string;
  queryDetails: string;
  ocrText: string;
  attachment: string;
  attendedBy: string;
  status: BookingStatus;
  respondedAt: string;
  responseMinutes: number | null;
}

export interface ParsedBooking {
  route: string;
  travelDate: string;
  returnDate: string;
  clientContact: string;
  pax: number | null;
  teamTag?: string;
  isQuery: boolean;
  ackStatus: BookingStatus | null;
}

/** Minimal shape of an inbound message this module needs (subset of IncomingMessage). */
export interface BookingIncomingMessage {
  id: string;
  chatId: string;
  from: string;
  author?: string;
  body?: string;
  type?: string;
  timestamp: number;
  fromMe?: boolean;
  isGroup?: boolean;
  isForwarded?: boolean;
  forwardingScore?: number;
  contact?: { name?: string; pushName?: string; shortName?: string; verifiedName?: string; number?: string };
  senderPhone?: string | null;
  media?: { mimetype?: string; filename?: string; data?: string; omitted?: boolean };
  quotedMessage?: { id: string; body: string };
  /** Some payloads carry a display name for the chat; used when present. */
  chatName?: string;
  groupName?: string;
}
