import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const cwd = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-trends-'));
try {
  process.chdir(tmp);
  const { dailyDashboardSnapshots, saveStatSnapshots } = await import('../dist/db.js');
  const day = age => new Date(Date.now() - age * 86400000).toISOString().slice(0, 10);
  const snapshot = (id, age, ratio, status = 'ok') => ({
    id, name: id, status, fields: { ratio }, lastUpdated: day(age) + 'T00:00:00.000Z',
  });
  saveStatSnapshots([
    snapshot('a', 30, 1), snapshot('a', 29, 2), snapshot('a', 0, 3),
    snapshot('a', 0, 4), snapshot('a', 0, 5, 'error'), snapshot('b', 1, 6),
    snapshot('disabled', 0, 7),
  ]);
  assert.deepEqual(dailyDashboardSnapshots([]), []);
  assert.deepEqual(dailyDashboardSnapshots(['a', 'b']), [
    { id: 'a', day: day(29), fields: { ratio: 2 } },
    { id: 'b', day: day(1), fields: { ratio: 6 } },
    { id: 'a', day: day(0), fields: { ratio: 4 } },
  ]);
  console.log('Historique compact OK');
} finally {
  process.chdir(cwd);
  fs.rmSync(tmp, { recursive: true, force: true });
}
