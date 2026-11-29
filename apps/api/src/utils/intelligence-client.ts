import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { ServiceUnavailableError } from './errors.js';

interface RequestOptions {
  retries?: number;
  requestId?: string;
}

export class IntelligenceClient {
  private readonly baseUrl = env.INTELLIGENCE_SERVICE_URL.replace(/\/$/, '');
  private readonly token = env.INTELLIGENCE_INTERNAL_TOKEN;
  private readonly timeoutMs = env.INTELLIGENCE_TIMEOUT_MS;

  async post<TReq, TRes>(path: string, body: TReq, opts: RequestOptions = {}): Promise<TRes> {
    const retries = opts.retries ?? 2;
    let lastError: unknown;

    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetch(`${this.baseUrl}${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Internal-Service-Token': this.token,
            ...(opts.requestId ? { 'X-Request-Id': opts.requestId } : {}),
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (res.status >= 500 && attempt < retries) {
          await new Promise((r) => setTimeout(r, 150 * 2 ** attempt));
          continue;
        }

        if (!res.ok) {
          const text = await res.text();
          logger.warn({ status: res.status, path, text }, 'Intelligence service returned error');
          throw new ServiceUnavailableError(`Intelligence service error (${res.status})`);
        }

        return (await res.json()) as TRes;
      } catch (err) {
        lastError = err;
        if (err instanceof ServiceUnavailableError) {
          if (attempt >= retries) throw err;
        } else if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 150 * 2 ** attempt));
          continue;
        }
      }
    }

    logger.error({ err: lastError, path }, 'Intelligence service unreachable');
    throw new ServiceUnavailableError('Intelligence service is currently unavailable');
  }
}

export const intelligenceClient = new IntelligenceClient();
