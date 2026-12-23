// Cheerio Select 2 et CSS Select 5 attendent encore isTag dans DomUtils.
// Restaurer cet export de DomHandler tant que ces deux dépendances en ont besoin.
import { appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const entry = require.resolve('domutils');
if (typeof (await import('domutils')).isTag !== 'function') {
  const local = createRequire(entry);
  if (typeof local('domhandler').isTag !== 'function') throw new Error('DomHandler sans isTag');
  appendFileSync(entry, "\nexport { isTag } from 'domhandler';\n");
}
