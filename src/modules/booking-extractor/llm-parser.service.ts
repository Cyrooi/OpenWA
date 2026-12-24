import { Injectable } from '@nestjs/common';
import { createLogger } from '../../common/services/logger.service';
import { ParsedBooking } from './booking.types';

export interface LlmParserConfig {
  enabled: boolean;
  url: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
}

export function llmConfigFromEnv(env: NodeJS.ProcessEnv = process.env): LlmParserConfig {
  return {
    enabled: env.BOOKING_LLM_ENABLED === 'true',
    url: env.BOOKING_LLM_URL || 'http://host.docker.internal:3001/v1/chat/completions',
    model: env.BOOKING_LLM_MODEL || 'gpt-4o-mini',
    apiKey: env.BOOKING_LLM_API_KEY || '',
    timeoutMs: Number(env.BOOKING_LLM_TIMEOUT_MS || 8000),
  };
}

@Injectable()
export class LlmParserService {
  private readonly logger = createLogger('LlmParserService');
  private readonly config: LlmParserConfig;

  constructor(config?: LlmParserConfig) {
    this.config = config || llmConfigFromEnv();
  }

  isEnabled(): boolean {
    return this.config.enabled && Boolean(this.config.url);
  }

  /**
   * Best-effort LLM enrichment for fields regex missed. Fails open (returns null) so a slow or
   * unavailable LLM never drops a booking query.
   */
  async enrich(text: string, ref: Date, partial: ParsedBooking): Promise<Partial<ParsedBooking> | null> {
    if (!this.isEnabled() || !text.trim()) return null;
    if (partial.route && partial.travelDate && partial.pax !== null) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`;
      const res = await fetch(this.config.url, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model: this.config.model,
          temperature: 0,
          messages: [
            {
              role: 'system',
              content:
                `Extract flight/travel booking fields relative to ${ref.toISOString().slice(0, 10)}. ` +
                'Reply ONLY with JSON: {"route":"City (CODE) -> City (CODE)","travelDate":"YYYY-MM-DD","returnDate":"YYYY-MM-DD","pax":number|null,"clientContact":""}. ' +
                'Use empty string or null for unknown fields.',
            },
            { role: 'user', content: text.slice(0, 1500) },
          ],
        }),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const raw = body.choices?.[0]?.message?.content || '';
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return null;
      const parsed = JSON.parse(jsonMatch[0]) as {
        route?: unknown;
        travelDate?: unknown;
        returnDate?: unknown;
        pax?: unknown;
        clientContact?: unknown;
      };
      const out: Partial<ParsedBooking> = {};
      if (!partial.route && typeof parsed.route === 'string' && parsed.route.trim()) {
        out.route = parsed.route.trim();
      }
      if (!partial.travelDate && typeof parsed.travelDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.travelDate)) {
        out.travelDate = parsed.travelDate;
      }
      if (!partial.returnDate && typeof parsed.returnDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.returnDate)) {
        out.returnDate = parsed.returnDate;
      }
      if (partial.pax === null && typeof parsed.pax === 'number' && Number.isFinite(parsed.pax) && parsed.pax > 0 && parsed.pax <= 500) {
        out.pax = Math.round(parsed.pax);
      }
      if (!partial.clientContact && typeof parsed.clientContact === 'string' && parsed.clientContact.trim()) {
        out.clientContact = parsed.clientContact.trim();
      }
      return Object.keys(out).length > 0 ? out : null;
    } catch (err) {
      this.logger.warn(`LLM fallback skipped: ${String(err)}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
