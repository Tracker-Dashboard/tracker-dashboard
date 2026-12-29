import { BrowserChallengeError } from './browserRuntimeApi.js';
import { getDb, getJsonSetting, setJsonSetting, trackerInstanceGuard } from './db.js';

export const engines = ['browser', 'flaresolverr', 'trawl'] as const;
export type CollectionEngine = typeof engines[number];
export type EngineChoice = CollectionEngine | 'auto';

export function isEngineChoice(value: unknown): value is EngineChoice {
  return value === 'auto' || engines.some(engine => value === engine);
}

export function getCollectionEngine(id: string): EngineChoice {
  const value = getJsonSetting<unknown>('collection_engine.' + id, 'auto');
  return isEngineChoice(value) ? value : 'auto';
}

export function setCollectionEngine(id: string, value: EngineChoice): void {
  setJsonSetting('collection_engine.' + id, value);
}

// Seules des catégories fixes sont persistées, jamais les messages des services.
function failureReason(error: unknown): string {
  if (error instanceof BrowserChallengeError) return 'challenge';
  const message = (error instanceof Error ? error.message : String(error)).replace(/https?:\/\/\S+/gi, '');
  if (/timeout|timed out|aborted|délai dépassé/i.test(message)) return 'timeout';
  if (/session (?:navigateur )?non authentifiée/i.test(message)) return 'auth';
  if (/turnstile|captcha|cloudflare|challenge|anti-bot/i.test(message)) return 'challenge';
  if (/authentifi|identifiants? (?:incorrect|invalide)|credentials|cookie refusé|session expirée|login|2FA/i.test(message)) return 'auth';
  if (/donnée extraite|sélecteur|regex|attendue en JSON/i.test(message)) return 'extraction';
  if (/identifiant de session|réponse invalide|incompatible|HTTP 404/i.test(message)) return 'protocol';
  if (/fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|injoignable|indisponible|network|proxy/i.test(message)) return 'network';
  if (/HTTP \d{3}/i.test(message)) return 'http';
  return 'other';
}

export interface CollectionOptions {
  signal?: AbortSignal;
  preview?: boolean;
  isCurrent?: () => boolean;
}

// Le délai global peut expirer avant la réponse du service. Compter une seule
// issue par tentative, même si une réponse arrive après la fin du rafraîchissement.
export async function measureEngine<T>(
  id: string, engine: CollectionEngine, options: CollectionOptions, request: () => Promise<T>,
): Promise<T> {
  const { signal, preview } = options;
  signal?.throwIfAborted();
  if (preview) return request();
  const isCurrent = options.isCurrent ?? trackerInstanceGuard(id);
  const start = performance.now();
  function record(outcome: string): void {
    if (!isCurrent()) return;
    const ms = Math.round(performance.now() - start);
    try {
      getDb().prepare(`
        INSERT INTO collection_metrics (tracker_id, engine, outcome, attempts, duration_ms)
        SELECT ?, ?, ?, 1, ? WHERE EXISTS (SELECT 1 FROM tracker_configs WHERE tracker_id = ?)
        ON CONFLICT(tracker_id, engine, outcome) DO UPDATE SET
          attempts = attempts + 1, duration_ms = duration_ms + excluded.duration_ms
      `).run(id, engine, outcome, ms, id);
    } catch {
      // Un problème d'écriture des mesures ne doit pas invalider une collecte.
      console.warn('Mesures de collecte indisponibles');
    }
  }
  const timedOut = () => record('timeout');
  signal?.addEventListener('abort', timedOut, { once: true });
  try {
    const result = await request();
    signal?.throwIfAborted();
    record('ok');
    return result;
  } catch (error) {
    if (!signal?.aborted) record(failureReason(error));
    throw error;
  } finally {
    signal?.removeEventListener('abort', timedOut);
  }
}

export function collectionMetrics(id?: string) {
  const rows = getDb().prepare(`
    SELECT engine, outcome, SUM(attempts) AS attempts, SUM(duration_ms) AS duration
    FROM collection_metrics ${id === undefined ? '' : 'WHERE tracker_id = ?'}
    GROUP BY engine, outcome
  `).all(...(id === undefined ? [] : [id]));
  return engines.map(engine => {
    let attempts = 0, successes = 0, duration = 0;
    const failures: Record<string, number> = {};
    for (const row of rows) {
      if (row.engine !== engine) continue;
      attempts += Number(row.attempts);
      duration += Number(row.duration);
      if (row.outcome === 'ok') successes = Number(row.attempts);
      else failures[String(row.outcome)] = Number(row.attempts);
    }
    return { engine, attempts, successes, averageMs: attempts ? Math.round(duration / attempts) : null, failures };
  });
}
