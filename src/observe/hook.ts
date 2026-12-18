import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { getJsonSetting, getDb } from '../db.js';
import { safe } from './compare.js';
import { sources, sql } from './store.js';
import { requireValid, digest } from './transport.js';

// A dedicated write-only credential per collector. Never accept dashboard
// cookies, credentials in query strings, or client-supplied timestamps.
export const receiveResults: RequestHandler = (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = String(req.params.id);
  const key = req.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const expected = /^[a-f0-9-]{36}$/.test(id) && key ? getJsonSetting<string>('observe.hook.' + id, '') : '';
  if (
    !key ||
    !expected ||
    !timingSafeEqual(Buffer.from(expected, 'hex'), createHash('sha256').update(key).digest()) ||
    !sources().some((s) => s.id === id && s.enabled && s.type === 'cross-seed')
  ) {
    res.sendStatus(401);
    return;
  }
  try {
    const e = req.body?.extra;
    requireValid(req.is('application/json') && e);
    if (e.event === 'TEST') {
      res.sendStatus(204);
      return;
    }
    requireValid(
      e.event === 'RESULTS' &&
        ['INJECTED', 'SAVED', 'FAILURE'].includes(e.result) &&
        Array.isArray(e.trackers) &&
        Array.isArray(e.infoHashes) &&
        e.trackers.length === e.infoHashes.length &&
        e.trackers.length > 0 &&
        e.trackers.length <= 100,
    );
    const at = Date.now();
    const items = e.trackers.map((v: unknown, i: number) => {
      const hash = e.infoHashes[i];
      requireValid(
        typeof v === 'string' &&
          v.trim() &&
          typeof hash === 'string' &&
          /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(hash),
      );
      const tracker = safe(v.trim());
      return [
        id,
        digest(JSON.stringify([hash, tracker, e.result])),
        at,
        tracker,
        e.result,
        e.paused === true ? 1 : 0,
        safe(e.decisions?.[i]),
      ];
    });
    const add = sql('INSERT INTO obs_cross VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING');
    const db = getDb();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of items) add.run(...row);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    res.sendStatus(204);
  } catch {
    res.sendStatus(400);
  }
};
