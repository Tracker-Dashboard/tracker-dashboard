// Local definitions describe numeric readings. No page text or HTML leaves the browser service.
export type Reading = { label: string; value: string; warning?: boolean; spanDays?: number };
type Field = {
  label: string;
  selector: string;
  contains?: string;
  optional?: boolean;
  index?: number;
  minus?: number;
  kind?: 'number' | 'date' | 'batches';
  total?: number;
  span?: number;
};
export type Layout = { route: string; cookie: string; ready: string; fields: Field[] };
export type RenderRequest = {
  host: string;
  layout: Layout;
  value: string;
  proxy: { server: string; username?: string; password?: string };
};
function valid(x: unknown): asserts x {
  if (!x) throw Error('Invalid reading');
}
function selector(x: unknown) {
  return typeof x === 'string' && /^[a-zA-Z.#][a-zA-Z0-9._# >~:+()-]{0,155}$/.test(x);
}
export function validateLayout(l: Layout) {
  valid(
    l &&
      typeof l.route === 'string' &&
      /^\/(?:[a-zA-Z0-9_/-]*)(?:#[a-zA-Z0-9_/-]+)?$/.test(l.route) &&
      !l.route.startsWith('//') &&
      l.route.length < 200,
  );
  valid(typeof l.cookie === 'string' && /^[a-zA-Z0-9_-]{1,60}$/.test(l.cookie) && selector(l.ready));
  valid(Array.isArray(l.fields) && l.fields.length > 0 && l.fields.length <= 20);
  for (const [i, f] of l.fields.entries()) {
    valid(
      f && typeof f.label === 'string' && f.label.length > 0 && f.label.length <= 48 && selector(f.selector),
    );
    valid(f.kind === undefined || ['number', 'date', 'batches'].includes(f.kind));
    valid(f.contains === undefined || (typeof f.contains === 'string' && f.contains.length <= 50));
    valid(f.optional === undefined || typeof f.optional === 'boolean');
    for (const n of [f.index, f.minus]) valid(n === undefined || (Number.isInteger(n) && n >= 0 && n < 12));
    for (const n of [f.total, f.span]) valid(n === undefined || (Number.isInteger(n) && n >= 0 && n < i));
  }
}
function parseDay(line: string) {
  const months = Array.from({ length: 12 }, (_, i) =>
    new Intl.DateTimeFormat('fr', { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2020, i, 1)),
  );
  const m = line.toLowerCase().match(/\b(\d{1,2})(?:er)?\s+([a-zéû]+)\s+(\d{4})\b/);
  valid(m);
  const month = months.indexOf(m[2]);
  const d = new Date(Date.UTC(+m[3], month, +m[1]));
  valid(month >= 0 && d.getUTCMonth() === month);
  return d;
}
export function readings(layout: Layout, rows: string[][]): Reading[] {
  const result: Reading[] = [];
  // A field can produce zero or many rows. References use the layout index.
  const numeric: Reading[] = [];
  for (const [i, f] of layout.fields.entries()) {
    const lines = rows[i].filter((t) => !f.contains || t.includes(f.contains));
    if (!lines.length && f.optional) {
      valid(f.total === undefined || numeric[f.total]?.value === '0');
      continue;
    }
    valid(lines.length > 0 && lines.length <= 50 && (f.kind === 'batches' || lines.length === 1));
    const batches: { date: Date; amount: number }[] = [];
    for (const text of lines) {
      valid(text.length <= 512);
      const nums = (text.match(/\d+/g) || []).map(Number);
      const num = (n: number) => {
        const v = nums[n];
        valid(Number.isSafeInteger(v) && v >= 0 && v <= 1e9);
        return v;
      };
      if (f.kind === 'batches') {
        batches.push({ date: parseDay(text), amount: num(f.index ?? 0) });
        continue;
      }
      if (f.kind === 'date') {
        const parts = text.match(/\b(\d{1,2})\s+([a-zéû]+)\s+[^\d]{0,5}(\d\d:\d\d)\b/i);
        if (parts)
          result.push({
            label: f.label,
            value:
              parseDay(parts[1] + ' ' + parts[2] + ' 2000')
                .toISOString()
                .slice(5, 10) +
              ' ' +
              parts[3],
          });
        continue;
      }
      const value = Math.max(0, num(f.index ?? 0) - (f.minus === undefined ? 0 : num(f.minus)));
      numeric[i] = { label: f.label, value: String(value) };
      result.push(numeric[i]);
    }
    if (batches.length) {
      batches.sort((a, b) => a.date.getTime() - b.date.getTime());
      if (f.total !== undefined) valid(batches.reduce((a, b) => a + b.amount, 0) === Number(numeric[f.total]?.value));
      if (f.span !== undefined) {
        const duration = numeric[f.span];
        const days = (batches[batches.length - 1].date.getTime() - batches[0].date.getTime()) / 86400000;
        if (duration && days > Number(duration.value)) {
          duration.warning = true;
          duration.spanDays = Math.max(duration.spanDays ?? 0, days);
        }
      }
      for (const b of batches)
        result.push({
          label: f.label + ' · ' + b.date.toISOString().slice(0, 10),
          value: String(b.amount),
        });
    }
  }
  valid(result.length && result.length <= 70);
  return result;
}
