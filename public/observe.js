(() => {
  const root = document.querySelector('#obs'),
    $ = (s) => root.querySelector(s),
    day = 86400000,
    hour = 3600000;
  const tr = (a, b) => (tdLocale().startsWith('en') ? b : a);
  const esc = (x) =>
    String(x ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const num = (n, s = '') =>
    n == null || !Number.isFinite(+n)
      ? '—'
      : (+n).toLocaleString(tdLocale(), { maximumFractionDigits: 1 }) + s;
  const date = (v, time = true) =>
    v
      ? new Date(v).toLocaleString(tdLocale(), {
          timeZone: 'UTC',
          day: '2-digit',
          month: 'short',
          ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
        })
      : '—';
  const bytes = (n) => {
    if (n == null) return '—';
    const k = Math.max(0, Math.min(4, Math.floor(Math.log2(n || 1) / 10)));
    return num(n / 1024 ** k, ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][k]);
  };
  const sum = (rows, k) => rows.reduce((v, r) => (r[k] == null ? v : (v ?? 0) + Number(r[k])), null);
  const ratio = (a, b) => (a == null || !b ? null : (100 * a) / b);
  const group = (rows, fn) => {
    const m = new Map();
    for (const r of rows) {
      const key = fn(r);
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(r);
    }
    return [...m];
  };
  const metric = (rows, k) =>
    k === 'latency'
      ? sum(rows, 'timed')
        ? sum(rows, 'ms') / sum(rows, 'timed')
        : null
      : k === 'rate'
        ? ratio(sum(rows, 'errors'), sum(rows, 'calls'))
        : k === 'yield'
          ? ratio(sum(rows, 'grabs'), sum(rows, 'searches'))
          : sum(rows, k);
  const fmt = (k, n) =>
    ['up', 'down', 'storage'].includes(k)
      ? bytes(n)
      : num(n, k === 'latency' ? ' ms' : ['yield', 'rate'].includes(k) ? ' %' : '');
  const labels = () => ({
    calls: tr('Appels', 'Calls'),
    searches: tr('Recherches', 'Searches'),
    rss: 'RSS',
    grabs: 'Grabs',
    errors: tr('Erreurs', 'Errors'),
    rate: tr('Taux d’erreur', 'Error rate'),
    latency: tr('Latence', 'Latency'),
    yield: tr('Rendement', 'Yield'),
    results: tr('Résultats', 'Results'),
    starts: tr('Débuts', 'Starts'),
    done: tr('Terminés', 'Completed'),
    failed: tr('Échecs', 'Failed'),
    seed: tr('En seed', 'Seeding'),
    down: tr('Reçu', 'Downloaded'),
    up: tr('Envoyé', 'Uploaded'),
    storage: tr('Stockage', 'Storage'),
    active: tr('Actifs', 'Active'),
    loading: tr('En cours', 'In progress'),
    error: tr('En erreur', 'In error'),
    count: tr('Éléments', 'Items'),
  });
  const tabs = () => [
    tr('Vue d’ensemble', 'Overview'),
    tr('Indexeurs', 'Indexers'),
    'Applications',
    tr('Transferts', 'Transfers'),
    tr('Comparateur', 'Compare'),
    tr('Événements', 'Events'),
    tr('Collecteurs', 'Collectors'),
    'Cross-seeding',
    ...(data?.clients?.some((c) => c.type === 'autobrr') || data?.archived?.some((c) => c.type === 'autobrr') || data?.irc?.length ? ['autobrr'] : []),
  ];
  const unknown = () => tr('Inconnu', 'Unknown'),
    empty = () =>
      `<div class="empty">${tr('Aucune donnée disponible pour cette sélection.', 'No data available for this selection.')}</div>`;
  const btn = (a, v, text, cls = '') =>
    `<button type="button" class="${cls}" data-action="${a}" data-value="${esc(v)}">${esc(text)}</button>`;
  const opt = (v, text, selected) =>
    `<option value="${esc(v)}" ${selected ? 'selected' : ''}>${esc(text)}</option>`;
  const panel = (title, body) => `<section class="panel"><h3>${esc(title)}</h3>${body}</section>`;
  const table = (heads, rows) =>
    rows.length
      ? `<div class="scroll"><table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
      : empty();
  const bar = (n, m, color = 'var(--accent)') =>
    `<div class="track"><i style="width:${m ? (100 * n) / m : 0}%;background:${color}"></i></div>`;
  let data,
    tab = 0,
    days = 7,
    range,
    offset = 0,
    filter = '',
    detail = '',
    sort = 'calls',
    dir = -1,
    term = '',
    protocol = '',
    axis = 'calls',
    run = '',
    edit = '',
    request = 0,
    timer,
    selectedApp = '',
    source = '';
  const hidden = new Set(JSON.parse(localStorage.getItem('obs.columns') || '["results","rss"]'));
  const client = (id) => data.clients.find((c) => c.id === id) || data.archived?.find((c) => c.id === id);
  let oldIndexes = new Map();
  const name = (key) =>
    data.accounts.find((a) => a.id === key)?.name ||
    data.catalog.find((c) => c.key === key)?.name ||
    data.catalog.find((c) => c.link === key)?.name ||
    oldIndexes.get(key)?.name ||
    (key === '?'
      ? tr('Multi-tracker · non attribué', 'Multiple trackers · unassigned')
      : key?.startsWith('host:')
        ? key.slice(5)
        : key?.includes(':')
          ? '#' + key.split(':').at(-1)
          : unknown());
  const link = (k) => (k ? btn('detail', k, name(k), 'link') : unknown());
  const current = () => data.rows.filter((r) => r.at >= data.from && (!source || source === r.source));
  const live = () => data.clients.filter((c) => !source || c.id === source).flatMap((c) => c.live);
  // Keep the filter key stable when the display language changes.
  const app = (r) => (r.app || '').trim() || null;
  const appLabel = (id) => {
    if (!id) return tr('Source absente', 'Missing source');
    if (/^other$/i.test(id)) return tr('Application non identifiée', 'Unidentified application');
    return id;
  };
  const appKey = (id) => ':' + (id || '');
  const net = (r) =>
    data.catalog.find((c) => c.key === r.source + ':' + r.idx)?.protocol ||
    oldIndexes.get(r.source + ':' + r.idx)?.protocol ||
    { sab: 'usenet', qbit: 'torrent' }[client(r.source)?.type] ||
    '—';
  function collectorError(code) {
    if (!code) return '';
    const retry = /^(\w+) · réessayer dans (\d+) s$/.exec(code);
    if (retry) return collectorError(retry[1]) + tr(' · réessayer dans ', ' · retry in ') + retry[2] + ' s';
    if (/^HTTP 3\d\d$/.test(code))
      return code + tr(' · Redirection refusée. Utilisez l’URL finale du service.', ' · Redirect refused. Use the final service URL.');
    if (/^HTTP 40[13]$/.test(code))
      return code + tr(' · Vérifiez les identifiants et les droits API.', ' · Check credentials and API permissions.');
    if (code === 'HTTP 404')
      return code + tr(' · Vérifiez l’URL de base et son préfixe.', ' · Check the base URL and its path prefix.');
    const messages = {
      dns: tr('Nom introuvable. Vérifiez le DNS depuis Tracker Dashboard.', 'Host not found. Check DNS from Tracker Dashboard.'),
      refused: tr('Connexion refusée. Vérifiez le port et le service.', 'Connection refused. Check the port and service.'),
      unreachable: tr('Serveur inaccessible depuis Tracker Dashboard.', 'Server unreachable from Tracker Dashboard.'),
      disconnected: tr('Connexion interrompue par le serveur.', 'Connection closed by the server.'),
      timeout: tr('Délai de réponse dépassé.', 'Response timed out.'),
      tls: tr('Échec TLS. Vérifiez le certificat et l’URL HTTPS.', 'TLS failed. Check the certificate and HTTPS URL.'),
      bad_url: tr('Utilisez une URL HTTP ou HTTPS sans identifiants, paramètres ni fragment.', 'Use an HTTP or HTTPS URL without credentials, query parameters or a fragment.'),
      bad_response: tr('Réponse API inattendue. Vérifiez l’URL de base et le proxy.', 'Unexpected API response. Check the base URL and proxy.'),
      response_limit: tr('La réponse dépasse 32 Mio.', 'Response exceeds 32 MiB.'),
      secret_unavailable: tr('Identifiants illisibles. Vérifiez config/observe.key.', 'Cannot read credentials. Check config/observe.key.'),
      collect_failed: tr('Échec de la collecte. Vérifiez le service et sa configuration.', 'Collection failed. Check the service and its settings.'),
      API: tr('Dernière collecte en échec. Cliquez sur "Collecter" pour réessayer.', 'Last collection failed. Click "Collect" to retry.'),
    };
    return Object.hasOwn(messages, code) ? messages[code] : code;
  }
  async function api(action, body = {}) {
    const res = await fetch('/api/observe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TD-Observe': '1' },
      body: JSON.stringify({ action, ...body }),
    });
    const v = await res.json();
    if (!res.ok || v.ok === false)
      throw Error(
        {
          busy: tr('Collecte ou comparaison en cours. Réessayez après sa fin.', 'Collection or comparison in progress. Try again when it finishes.'),
          quota: tr('Budget quotidien atteint', 'Daily budget reached'),
          cooldown: tr('Délai entre comparaisons en cours', 'Comparison cooldown active'),
          invalid: tr(
            'Paramètres invalides ou opération déjà en cours',
            'Invalid parameters or operation in progress',
          ),
        }[v.error] ||
          collectorError(v.error || 'collect_failed'),
      );
    return v;
  }
  function period() {
    if (range) return range;
    const to =
      days === 1 ? Math.floor(Date.now() / hour) * hour + hour : Math.floor(Date.now() / day) * day + day;
    return { from: to - days * day, to };
  }
  function feedback(s) {
    if ($('#feedback')) $('#feedback').textContent = s;
  }
  async function load(message = '') {
    clearTimeout(timer);
    const id = ++request;
    if (!data) root.textContent = tr('Chargement…', 'Loading…');
    try {
      const result = await api('report', { ...period(), offset, filter });
      if (id !== request) return;
      data = result;
      oldIndexes = new Map((data.archived || []).flatMap((c) => c.indexes.map((x) => [x.key, x])));
      draw();
      feedback(message);
      if (data.runs.some((x) => x.status === 'running') && tab === 4) timer = setTimeout(() => load(), 2000);
    } catch (e) {
      if (!data) root.textContent = e.message;
      else feedback(e.message);
    }
  }
  function draw() {
    if (tab >= tabs().length) tab = 6;
    const n = data.clients.filter((c) => c.enabled).length;
    root.innerHTML = `<div class="between"><div><h2>${tr('Observabilité', 'Observability')}</h2><small>${date(data.from, days === 1)} — ${date(Math.min(Date.now(), data.to), days === 1)} · UTC · ${num(n)} ${tr('collecteurs actifs', 'active collectors')}</small></div>
 <div class="row">${[1, 7, 30, 90, 365].map((d) => btn('period', d, d === 1 ? '24 h' : d + tr(' j', ' d'), days === d && !range ? 'on' : '')).join('')}${btn('custom', '', '◷ ' + tr('Dates', 'Dates'), range ? 'on' : '')}${btn('refresh', '', '↻')}</div></div>
 <form id="dates" hidden><p>UTC</p><div class="row"><input type="date" name="from" required><input type="date" name="to" required><button>${tr('Appliquer', 'Apply')}</button></div></form>
 <div class="tabs">${tabs()
   .map((t, i) => btn('tab', i, t, i === tab ? 'on' : ''))
   .join('')}</div>
 <p role="status" id="feedback" class="notice"></p>
 <div class="stack">${data.alerts.length ? `<div class="notice">${data.alerts.map((x) => esc(x.replace(/^(Other|)(?= · burst$)/i, appLabel).replace(/ · (\w+)$/, (_, k) => ' · ' + { irc: tr('Réseau ou canal IRC à vérifier', 'Check IRC network or channel'), delayed: tr('Torrent marqué hors seed après 24 h', 'Tagged torrent not seeding after 24 h'), partial: tr('Statistiques incomplètes', 'Incomplete statistics'), failures: tr('Échecs répétés du cross-seeding', 'Repeated cross-seeding failures'), downloaded: tr('Données reçues sur des torrents marqués', 'Tagged torrents received data'), emptysearch: tr('Recherches sans résultat', 'Searches without results'), rare: tr('Usage rare', 'Rare use'), stale: tr('Collecte en retard', 'Collector overdue'), offline: tr('Suspension', 'Blocked'), errors: labels().errors, latency: labels().latency, burst: tr('Pic de requêtes', 'Request spike'), redundant: tr('Redondance', 'Redundancy'), quota: tr('Budget de comparaison', 'Comparison budget') }[k]))).join(' · ')}</div>` : ''}
 ${!data.clients.length && tab !== 6 ? panel(tr('Connecter une source', 'Connect a source'), btn('tab', 6, tabs()[6], 'cta')) : ''}
 ${data.clients.some((c) => c.enabled && (c.error || c.page)) && tab !== 6 ? `<small>${tr('Couverture partielle · historique en cours de reprise ou source indisponible', 'Partial coverage · backfill or unavailable source')} · ${btn('tab', 6, tabs()[6], 'link')}</small>` : ''}
 ${[overview, indexers, applications, transfers, compare, journal, settings, crossPanel, autobrrPanel][tab]()}</div>`;
    if (tab === 6) sourceFields($('#source-form').elements.type.value);
  }
  function kpis(rows, keys, previous = [], snapshot = false) {
    return `<div class="metrics">${keys
      .map((k) => {
        const v = metric(rows, k),
          p = metric(previous, k),
          d = p && v != null ? (100 * (v - p)) / p : null;
        return `<div class="kpi"><small>${labels()[k]}</small><strong>${fmt(k, v)}</strong>${snapshot ? '' : `<small class="${d == null ? '' : d > 0 ? 'good' : ''}">${d == null ? '—' : (d > 0 ? '+' : '') + num(d, ' %')} ${tr('vs préc.', 'vs prior')}</small>`}</div>`;
      })
      .join('')}</div>`;
  }
  function chart(rows, keys) {
    const k = keys.includes(axis) ? axis : keys[0],
      step = data.to - data.from <= 2 * day ? hour : day;
    const points = new Map(group(rows, (r) => r.at)),
      series = [];
    for (let a = data.from; a < data.to; a += step) series.push([a, metric(points.get(a) || [], k)]);
    const max = Math.max(...series.map((p) => p[1] || 0));
    const label = (a) =>
      new Date(a)
        .toISOString()
        .slice(5, step === hour ? 16 : 10)
        .replace('T', ' ');
    return `<section class="panel"><div class="between"><h3>${tr('Évolution', 'Trend')} · UTC</h3><select id="axis">${keys.map((v) => opt(v, labels()[v], k === v)).join('')}</select></div>
 <small id="plot-label">${tr('Maximum', 'Peak')} · ${fmt(k, series.some((p) => p[1] != null) ? max : null)}</small>
 <div class="chart">${series.map(([a, v]) => `<button title="${label(a)} · ${fmt(k, v)}" aria-label="${label(a)} · ${fmt(k, v)}" data-action="zoom" data-value="${a}"><i style="height:${v == null ? 0 : Math.max(0.7, max ? (100 * v) / max : 0)}%;background:${['up', 'grabs', 'latency'].includes(k) ? 'var(--sky)' : 'var(--accent)'}"></i></button>`).join('')}</div>
 <div class="between"><small>${label(data.from)}</small><small>${label(series.at(-1)[0])}</small></div></section>`;
  }
  function rank(rows, k, fn = (r) => r.link) {
    const list = group(rows, fn)
      .map(([id, a]) => [id, metric(a, k)])
      .filter((x) => x[1] != null)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    return panel(
      labels()[k] + ' · Top 6',
      list
        .map(
          ([id, n]) =>
            `<div class="between">${fn === app ? btn('app', appKey(id), appLabel(id), 'link') : link(id)}<b>${fmt(k, n)}</b></div>${bar(n, list[0][1], k === 'calls' ? 'var(--accent)' : 'var(--sky)')}`,
        )
        .join('') || empty(),
    );
  }
  function overview() {
    const r = current(),
      p = data.rows.filter((a) => a.at < data.from);
    const indexes = data.catalog.filter(
      (c) =>
        client(c.source)?.type === 'prowlarr' &&
        !c.disabled &&
        client(c.source)?.enabled &&
        !client(c.source)?.error,
    );
    return (
      kpis(r, ['calls', 'searches', 'grabs', 'done', 'rate', 'latency', 'down', 'up'], p) +
      `<div class="split">${chart(r, ['calls', 'searches', 'grabs', 'errors', 'latency', 'down', 'up'])}${rank(
        r.filter((v) => v.calls != null),
        'calls',
      )}</div>
 <div class="cards">${panel(tr('État au dernier relevé', 'Last snapshot'), `<div class="between">${tr('Indexeurs sans blocage', 'Unblocked indexers')}<b>${indexes.length ? indexes.filter((c) => !(c.until > Date.now())).length + ' / ' + indexes.length : '—'}</b></div>${bar(indexes.filter((c) => !(c.until > Date.now())).length, indexes.length)}${kpis(live(), ['seed', 'storage'], [], true)}`)}
 ${panel(
   tr('Appels par protocole', 'Calls by protocol'),
   group(
     r.filter((v) => v.calls != null),
     net,
   )
     .map(
       ([id, a]) =>
         `<div class="between">${esc(id)}<b>${num(sum(a, 'calls'))}</b></div>${bar(sum(a, 'calls'), sum(r, 'calls'), id === 'usenet' ? 'var(--violet)' : 'var(--accent)')}`,
     )
     .join('') || empty(),
 )}
 ${rank(
   r.filter((v) => v.calls != null),
   'grabs',
 )}</div>
 <small>${tr('Calculs locaux sur les intervalles observés. Un grab ne confirme pas la fin du transfert. Le tiret indique une valeur inconnue.', 'Local calculations for observed intervals. Grabs do not confirm completion. A dash means unknown.')}</small>`
    );
  }

  const keys = ['calls', 'searches', 'rss', 'grabs', 'results', 'errors', 'rate', 'latency', 'yield'];
  function matrix(rows, cols, value, display = (x) => num(x)) {
    const max = Math.max(1, ...rows.flatMap((a) => cols.map((b) => value(a, b) ?? 0)));
    return table(
      ['', ...cols.map(link)],
      rows.map((a) => [
        esc(appLabel(a)),
        ...cols.map((b) => {
          const v = value(a, b);
          return `<span style="display:block;border-radius:6px;padding:7px;background:color-mix(in srgb,var(--accent) ${v == null ? 0 : 6 + (42 * v) / max}%,transparent)" title="${esc(appLabel(a) + ' × ' + name(b))}">${display(v)}</span>`;
        }),
      ]),
    );
  }
  function idxTable() {
    const rows = current().filter((r) => r.calls != null),
      cols = keys.filter((k) => !hidden.has(k));
    const m = new Map(group(rows, (r) => r.link));
    for (const c of data.catalog) if (!m.has(c.link || c.key)) m.set(c.link || c.key, []);
    const list = [...m]
      .map(([id, a]) => {
        const cats = data.catalog.filter((c) => (c.link || c.key) === id);
        const states = cats.filter(
          (c) =>
            client(c.source)?.type === 'prowlarr' && client(c.source)?.enabled && !client(c.source)?.error,
        );
        return {
          id,
          a,
          network: cats[0]?.protocol || (a.length ? net(a[0]) : '—'),
          state: !states.length
            ? '—'
            : states.some((c) => c.disabled)
              ? tr('Désactivé', 'Disabled')
              : states.some((c) => c.until > Date.now())
                ? tr('Suspendu', 'Blocked')
                : tr('Sans blocage', 'Unblocked'),
        };
      })
      .filter(
        (x) => (!protocol || protocol === x.network) && name(x.id).toLowerCase().includes(term.toLowerCase()),
      );
    list.sort((a, b) => {
      if (sort === 'name') return dir * name(a.id).localeCompare(name(b.id));
      const x = metric(a.a, sort),
        y = metric(b.a, sort);
      return x == null ? +(y != null) : y == null ? -1 : dir * (x - y);
    });
    const heading = (k) =>
      btn(
        'sort',
        k,
        (labels()[k] || tr('Indexeur', 'Indexer')) + (sort === k ? (dir === 1 ? ' ↑' : ' ↓') : ''),
      );
    return table(
      [
        heading('name'),
        tr('Protocole', 'Protocol'),
        ...cols.map(heading),
        tr('État actuel', 'Current state'),
      ],
      list.map((x) => [link(x.id), esc(x.network), ...cols.map((k) => fmt(k, metric(x.a, k))), esc(x.state)]),
    );
  }
  function indexers() {
    const rows = current();
    if (detail) {
      const a = rows.filter((r) => r.link === detail),
        p = data.rows.filter((r) => r.at < data.from && r.link === detail);
      const acct = data.accounts.find((x) => x.id === detail),
        local = live().filter((x) => x.link === detail);
      return `<div class="between"><h2>${esc(name(detail))}</h2><div class="row">${acct ? `<a href="#/fiche/${encodeURIComponent(acct.id)}">${tr('Compte déclaré', 'Account stats')} ↗</a>` : ''}${btn('tab', 1, '← ' + tabs()[1])}</div></div>
 ${kpis(a, ['calls', 'searches', 'grabs', 'latency', 'results', 'errors', 'done', 'down', 'up'], p)}
 ${kpis(local, ['seed', 'storage', 'active', 'error'], [], true)}
 <div class="split">${chart(a, ['calls', 'latency', 'grabs', 'errors', 'down', 'up'])}${rank(
   a.filter((r) => r.calls != null),
   'calls',
   app,
 )}</div>
 ${panel(
   tr('Sources et état courant', 'Sources and current status'),
   table(
     [
       'Source',
       tr('Indexeur', 'Indexer'),
       tr('Dernière collecte', 'Last poll'),
       tr('Quota déclaré', 'Reported limit'),
       tr('Suspension', 'Blocked until'),
     ],
     data.catalog
       .filter((c) => (c.link || c.key) === detail)
       .map((c) => [
         esc(client(c.source)?.name),
         esc(c.name),
         date(client(c.source)?.last),
         num(c.limit),
         date(c.until),
       ]),
   ),
 )}
 ${panel(
   tr('Suspensions observées', 'Observed suspensions'),
   table(
     [tr('Source', 'Source'), tr('Détection', 'Detected'), tr('Fin prévue', 'Expected end')],
     data.blocks
       .filter((b) => b.link === detail)
       .map((b) => [esc(client(b.source)?.name), date(b.seen), date(b.until)]),
   ),
 )}`;
    }
    return `<section class="panel"><div class="between"><h3>${tr('Performance des indexeurs', 'Indexer performance')}</h3><div class="row"><input type="search" id="term" placeholder="${tr('Rechercher…', 'Search…')}" value="${esc(term)}"><select id="protocol">${['', 'torrent', 'usenet'].map((v) => opt(v, v || tr('Tous les protocoles', 'All protocols'), v === protocol)).join('')}</select></div></div>
 <details><summary>${tr('Colonnes', 'Columns')}</summary><div class="row">${keys.map((k) => `<label><input type="checkbox" data-col="${k}" ${hidden.has(k) ? '' : 'checked'}>${labels()[k]}</label>`).join('')}</div></details><div id="idx-table">${idxTable()}</div>
 <p>${tr('Rendement = grabs réussis pour 100 recherches. Les RSS peuvent aussi conduire à un grab. La suspension reflète le dernier état Prowlarr.', 'Yield = successful grabs per 100 searches. RSS can also trigger a grab. Blocks reflect the last Prowlarr status.')}</p></section>
 <div class="cards">${['calls', 'grabs', 'latency', 'rate']
   .map((k) =>
     rank(
       rows.filter((v) => v.calls != null),
       k,
     ),
   )
   .join('')}</div>`;
  }
  function applications() {
    const rows = current().filter((x) => x.calls > 0),
      apps = group(rows, app).sort((a, b) => sum(b[1], 'calls') - sum(a[1], 'calls')),
      cols = group(rows, (x) => x.link)
        .sort((a, b) => sum(b[1], 'calls') - sum(a[1], 'calls'))
        .map((x) => x[0]);
    const counts = new Map(
      apps.map(([a, r]) => [a, new Map(group(r, (x) => x.link).map(([k, b]) => [k, sum(b, 'calls')]))]),
    );
    const origin = (r) =>
      [...new Set(r.map((x) => client(x.source)?.name || unknown()))].map(esc).join(', ');
    const intro = panel(
      tr('D’où viennent ces noms ?', 'Where do these names come from?'),
      '<p>' +
        tr(
          'Tracker Dashboard lit l’historique de Prowlarr. Chaque nom vient de la source déclarée pour la requête ou, à défaut, du User-Agent. Un nom ne prouve pas que le logiciel est installé chez vous.',
          'Tracker Dashboard reads Prowlarr history. Each name comes from the source reported for the request or, if absent, the User-Agent. A name does not prove that the software is installed on your system.',
        ) +
        '</p>' +
        (rows.length
          ? '<small>' + tr('Collecteurs à l’origine des appels', 'Collectors reporting calls') + ' · ' + origin(rows) + '</small>'
          : '<p>' + tr(
              'Aucun appel enregistré sur cette période. Vérifiez la période et la collecte Prowlarr. Jackett fournit la liste des indexeurs uniquement.',
              'No calls recorded for this period. Check the date range and Prowlarr collection. Jackett only provides the indexer list.',
            ) + '</p>') +
        (rows.length ? '' : btn('tab', 6, tabs()[6])),
    );
    if (!rows.length && !data.clients.some((c) => c.native)) return intro;
    return (
      intro +
      panel(
        tr('Appels par application et indexeur', 'Calls by application and indexer'),
        '<p>' +
          tr(
            '"Application non identifiée" regroupe les appels classés "Other" par Prowlarr. "Source absente" indique qu’aucun nom n’a été fourni.',
            '"Unidentified application" groups calls marked "Other" by Prowlarr. "Missing source" means no name was provided.',
          ) +
          '</p>' +
          matrix(
            apps.map((x) => x[0]),
            cols,
            (a, b) => counts.get(a)?.get(b),
          ),
      ) +
      `<div class="split">${panel(
        tr('Applications déclarées', 'Reported applications'),
        '<p>' + tr(
          'Un grab réussi indique la récupération du .torrent ou du NZB. Consultez Transferts pour suivre le téléchargement.',
          'A successful grab means the .torrent or NZB was retrieved. Check Transfers for download activity.',
        ) + '</p>' + table(
          [
            'Application',
            tr('Collecteur', 'Collector'),
            labels().calls,
            labels().searches,
            'RSS',
            tr('Grabs réussis', 'Successful grabs'),
            labels().errors,
            tabs()[1],
          ],
          apps.map(([a, r]) => [
            btn('app', appKey(a), appLabel(a), appKey(a) === selectedApp ? 'on' : 'link'),
            origin(r),
            ...['calls', 'searches', 'rss', 'grabs', 'errors'].map((k) => num(sum(r, k))),
            num(new Set(r.map((x) => x.link)).size),
          ]),
        ),
      )}${rank(rows, 'calls', app)}</div>
 <h3>${esc(selectedApp ? appLabel(selectedApp.slice(1)) : tr('Toutes les applications', 'All applications'))} ${selectedApp ? btn('app', '', '×') : ''}</h3>${chart(
   rows.filter((r) => !selectedApp || appKey(app(r)) === selectedApp),
   ['calls', 'searches', 'errors', 'grabs', 'rss'],
 )}
 ${data.clients
   .filter((c) => c.native)
   .map((c) =>
     panel(
       c.name + ' · Prowlarr · ' + date(c.statsAt) + ' − 1 h',
       `<details><summary>${tabs()[1]} / User-Agents / ${tr('Hôtes pseudonymisés', 'Pseudonymous hosts')}</summary><div class="cards">${[
         'agents',
         'hosts',
       ]
         .map((k) =>
           table(
             [k, labels().calls],
             c.native[k].map((a) => [esc(k === 'agents' ? appLabel(a.name) : a.name), num(a.queries)]),
           ),
         )
         .join('')}</div>${table(
         [tabs()[1], labels().searches, labels().grabs, labels().latency],
         c.native.indexers.map((x) => [
           link(c.id + ':' + x.id),
           num(x.queries),
           num(x.grabs),
           num(x.ms, ' ms'),
         ]),
       )}</details>`,
     ),
   )
   .join('')}`
    );
  }
  function transfers() {
    const rows = current().filter((r) => r.calls == null),
      snap = live();
    const cols = ['count', 'active', 'loading', 'seed', 'error', 'storage', 'down', 'up'];
    const clients = data.clients.filter((c) => ['qbit', 'sab'].includes(c.type));
    const grouped = group(snap, (x) => x.link),
      flow = group(rows, (x) => x.link);
    return `<div class="between"><h3>${tr('Transferts observés sur la période', 'Observed transfers in period')}</h3><select id="source">${opt('', tr('Tous les clients', 'All clients'), !source)}${clients.map((c) => opt(c.id, c.name, c.id === source)).join('')}</select></div>
 ${kpis(
   rows,
   ['starts', 'done', 'failed', 'down', 'up'],
   data.rows.filter((r) => r.at < data.from && (!source || source === r.source)),
 )}
 <div class="split">${chart(rows, ['down', 'up', 'done', 'failed', 'starts'])}${rank(rows, 'down')}</div>
 ${panel(
   tr('Par client et protocole', 'By client and protocol'),
   table(
     [
       'Client',
       tr('Protocole', 'Protocol'),
       labels().starts,
       labels().done,
       labels().failed,
       labels().down,
       labels().up,
     ],
     group(rows, (r) => r.source).map(([id, r]) => [
       esc(client(id)?.name),
       esc(net(r[0])),
       ...['starts', 'done', 'failed', 'down', 'up'].map((k) => fmt(k, sum(r, k))),
     ]),
   ),
 )}
 ${panel(
   tr('Origine des téléchargements · historique brut', 'Download origin · raw history'),
   table(
     [
       'Client',
       tr('Étape', 'Stage'),
       tr('Indexeur', 'Indexer'),
       tr('Confiance', 'Confidence'),
       labels().count,
     ],
     data.origins
       .filter((o) => !source || source === o.source)
       .map((o) => [
         esc(client(o.source)?.name),
         esc(kinds()[o.kind]),
         link(o.origin),
         o.confidence === 'id' ? 'ID' : o.confidence === 'probable' ? 'Probable' : unknown(),
         num(o.n),
       ]),
   ),
 )}
 ${panel(
   tr('Volumes sur la période', 'Period totals'),
   table(
     ['Tracker', labels().done, labels().down, labels().up],
     flow.map(([id, r]) => [link(id), num(sum(r, 'done')), bytes(sum(r, 'down')), bytes(sum(r, 'up'))]),
   ),
 )}
 <h3>${tr('Dernier relevé · compteurs des clients', 'Latest snapshot · client counters')}</h3>${kpis(snap, cols, [], true)}
 ${panel(
   'BitTorrent · ' + tr('Activité de seed', 'Seed activity'),
   table(
     ['Tracker', labels().count, labels().seed, '∑ h', labels().storage, 'Ratio', '↓ / s', '↑ / s'],
     grouped
       .filter(([, a]) => sum(a, 'seed') != null)
       .map(([id, a]) => [
         link(id),
         num(sum(a, 'count')),
         num(sum(a, 'seed')),
         sum(a, 'seconds') == null ? '—' : num(sum(a, 'seconds') / 3600),
         bytes(sum(a, 'storage')),
         sum(a, 'down') && sum(a, 'up') != null ? num(sum(a, 'up') / sum(a, 'down')) : '—',
         bytes(sum(a, 'ds')),
         bytes(sum(a, 'us')),
       ]),
   ),
 )}
 ${panel(
   tr('Catégories et tags', 'Categories and tags'),
   table(
     ['Client', tr('Catégorie', 'Category'), 'Tags', labels().count, labels().storage],
     snap.map((x) => [
       esc(client(x.source)?.name),
       esc(x.category || '—'),
       esc(x.tags || '—'),
       num(x.count),
       bytes(x.storage),
     ]),
   ),
 )}
 ${clients
   .filter((c) => c.type === 'sab' && (!source || source === c.id))
   .map((c) =>
     panel(
       c.name + ' · ' + bytes(c.speed) + '/s',
       table(
         [tr('Fournisseur Usenet', 'Usenet provider'), tr('Jour', 'Day'), 'Total'],
         (c.providers || []).map((x) => [esc(x.name), bytes(x.day), bytes(x.total)]),
       ),
     ),
   )
   .join('')}`;
  }
  const kinds = () => ({
    search: labels().searches,
    rss: 'RSS',
    grab: 'Grab',
    auth: 'Auth',
    info: 'Info',
    start: labels().starts,
    done: labels().done,
    failed: labels().failed,
    error: labels().error,
    seed: 'Seed',
  });
  function journal() {
    return `<section class="panel"><div class="between"><h3>${tabs()[5]}</h3><select id="filter">${opt('', tr('Tous', 'All'), !filter)}${Object.entries(
      kinds(),
    )
      .map(([k, v]) => opt(k, v, k === filter))
      .join('')}</select></div>
 ${table(
   [
     'Date',
     tr('Étape', 'Stage'),
     'Source',
     'Tracker',
     tr('Origine du grab', 'Grab origin'),
     tr('Titre / application', 'Title / application'),
     tr('Hôte', 'Host'),
     'Cache',
     tr('Catégorie', 'Category'),
     labels().results,
     'ms',
     'HTTP / API',
   ],
   data.events
     .slice(0, 100)
     .map((e) => [
       date(e.at),
       esc(kinds()[e.kind]) + (e.details.ok === false ? ' ⚠' : ''),
       esc(client(e.source)?.name),
       link(e.link),
       e.exact
         ? link(e.exact) + ' · ID'
         : e.probable
           ? link(e.probable) + ' · ' + tr('Probable', 'Probable')
           : unknown(),
       [e.title, 'app' in e.details && appLabel(app(e.details))].filter(Boolean).map(esc).join(' · ') || '—',
       esc(e.details.host || '—'),
       e.details.cached == null ? '—' : e.details.cached ? tr('Oui', 'Yes') : tr('Non', 'No'),
       esc(e.details.category || '—'),
       num(e.details.results),
       num(e.details.ms),
       esc(e.details.code || '—'),
     ]),
 )}
 <div class="between">${offset ? btn('page', offset - 100, '←') : ''}<small>${num(offset + 1)} — ${num(offset + Math.min(100, data.events.length))}</small>${data.events.length > 100 ? btn('page', offset + 100, '→') : ''}</div></section>`;
  }

  function compare() {
    const cats = data.catalog.filter(
      (c) => client(c.source)?.enabled && !c.disabled && !(c.until > Date.now()),
    );
    const running = data.runs.some((r) => r.status === 'running');
    const r = data.runs.find((x) => x.id === run) || data.runs[0];
    const state = {
      running: tr('En cours', 'Running'),
      error: tr('Échec', 'Failed'),
      cancelled: tr('Annulé', 'Cancelled'),
      interrupted: tr('Interrompu', 'Interrupted'),
      ok: 'OK',
    };
    return (
      panel(
        tr('Complémentarité', 'Complementarity'),
        `<p>${tr('Recherche active sur 2 à 6 indexeurs. Chaque requête peut consommer du quota. Cache de 6 h.', 'Active search across 2–6 indexers. Each request can consume quota. Results cached for 6 h.')}</p>
 <form id="compare" class="stack"><div class="row"><input name="query" placeholder="${tr('Titre à rechercher', 'Search title')}" minlength="3" maxlength="100" required><input name="cat" inputmode="numeric" pattern="[0-9]{0,6}" placeholder="${tr('Catégorie Torznab', 'Torznab category')}">
 ${running ? btn('cancel', '', tr('Annuler', 'Cancel')) : `<button class="cta">${tr('Lancer la comparaison', 'Run comparison')}</button>`}</div>
 <div class="row">${cats.map((c) => `<label class="tag" title="${esc(client(c.source).name)}"><input name="keys" type="checkbox" value="${esc(c.key)}">${esc(c.name)} · ${num(data.budgets.find((b) => b.id === c.key)?.n ?? 0)}/${num(data.options.limits[c.key] || 5)}</label>`).join('')}</div></form>`,
      ) +
      (data.runs.length
        ? `<div class="row">${data.runs.map((x) => btn('run', x.id, date(x.at) + ' · ' + x.data.query + ' · ' + state[x.status], r === x ? 'on' : '')).join('')}</div>`
        : '') +
      (r?.status === 'ok' ? comparison(r) : '')
    );
  }
  function comparison(r) {
    const { keys, groups, times } = r.data;
    const has = (g, k) => g.entries.some((e) => e.source === k);
    const totals = keys
      .map((k) => {
        const all = groups.filter((g) => has(g, k)),
          unique = all.filter((g) => g.entries.length === 1).length;
        return { k, n: all.length, unique, common: all.length - unique };
      })
      .sort((a, b) => b.unique - a.unique);
    const maximum = Math.max(1, ...totals.map((t) => t.n));
    const exact = groups.filter((g) => g.confidence === 1).length,
      probable = groups.filter((g) => g.confidence && g.confidence < 1).length;
    const sim = (a, b) =>
      ratio(
        groups.filter((g) => has(g, a) && has(g, b)).length,
        groups.filter((g) => has(g, a) || has(g, b)).length,
      );
    const venn =
      keys.length === 2
        ? `<div class="between"><b class="good">${esc(name(keys[0]))}</b><b>${esc(name(keys[1]))}</b></div><div class="venn"><div>${totals.find((t) => t.k === keys[0]).unique}</div><b>${exact + probable}</b><div>${totals.find((t) => t.k === keys[1]).unique}</div></div><p>${tr('Part des résultats en commun', 'Share of results in common')} · ${num(sim(...keys), ' %')}</p>`
        : table(
            ['%', ...keys.map(link)],
            keys.map((a) => [
              link(a),
              ...keys.map(
                (b) =>
                  `<span style="padding:6px;background:color-mix(in srgb,var(--accent) ${(sim(a, b) || 0) * 0.5}%,transparent)">${num(sim(a, b), ' %')}</span>`,
              ),
            ]),
          );
    return `<div class="split">${panel(tr('Apport marginal', 'Marginal contribution'), `<p><span class="good">● ${tr('Exclusifs', 'Exclusive')}</span> · <span style="color:var(--sky)">● ${tr('Communs', 'Shared')}</span></p>${totals.map((t) => `<div class="between">${link(t.k)}<b>${t.unique} + ${t.common} / ${t.n}</b></div><div class="track" style="height:16px"><i style="width:${(100 * t.unique) / maximum}%"></i><i style="background:var(--sky);width:${(100 * t.common) / maximum}%"></i></div>`).join('')}<small>${num(exact)} ID · ${num(probable)} ${tr('probables', 'probable')}</small>`)}
 ${panel(tr('Similarité', 'Similarity'), venn)}</div>
 ${panel(
   tr('Résultats par indexeur', 'Results by indexer'),
   table(
     [
       tabs()[1],
       labels().results,
       tr('Exclusifs', 'Exclusive'),
       tr('Communs', 'Shared'),
       tr('Redondance', 'Redundancy'),
       labels().latency,
     ],
     totals.map((t) => [
       link(t.k),
       num(t.n),
       num(t.unique),
       num(t.common),
       num(ratio(t.common, t.n), ' %'),
       num(times[t.k], ' ms'),
     ]),
   ),
 )}
 ${panel(
   tr('Durée des comparaisons · ms', 'Comparison duration · ms'),
   table(
     [
       tabs()[1],
       ...data.runs
         .slice(0, 8)
         .reverse()
         .map((v) => date(v.at)),
     ],
     keys.map((k) => [
       link(k),
       ...data.runs
         .slice(0, 8)
         .reverse()
         .map(
           (v) =>
             num(v.data.times[k]) +
             bar(
               v.data.times[k] || 0,
               Math.max(1, ...data.runs.slice(0, 8).flatMap((r) => Object.values(r.data.times))),
               'var(--sky)',
             ),
         ),
     ]),
   ),
 )}
 <div class="row">${btn('json', r.id, 'JSON') + btn('csv', r.id, 'CSV')}</div>
 ${panel(
   tr('Détail des correspondances', 'Match details'),
   table(
     [
       '#',
       tr('Correspondance', 'Match'),
       tr('Indexeur', 'Indexer'),
       tr('Titre', 'Title'),
       tr('Taille', 'Size'),
       tr('Catégorie', 'Category'),
     ],
     groups.flatMap((g, i) =>
       g.entries.map((e) => [
         i + 1,
         g.confidence === 1
           ? 'ID'
           : g.confidence
             ? tr('Probable', 'Probable') + ' · ' + num(Math.floor(g.confidence * 100), ' %')
             : tr('Exclusif', 'Exclusive'),
         link(e.source),
         esc(e.title),
         bytes(e.size),
         esc(e.category || '—'),
       ]),
     ),
   ),
 )}`;
  }
  function download(id, type) {
    const r = data.runs.find((x) => x.id === id);
    const values = r.data.groups.flatMap((g, i) =>
      g.entries.map((e) => [i + 1, g.confidence, name(e.source), e.title, e.size, e.category]),
    );
    const csv = [['group', 'confidence', 'indexer', 'title', 'bytes', 'category'], ...values]
      .map((line) =>
        line
          .map(
            (v) =>
              '"' +
              String(v ?? '')
                .replace(/^\s*[=+\-@]/, "'$&")
                .replaceAll('"', '""') +
              '"',
          )
          .join(','),
      )
      .join('\r\n');
    const url = URL.createObjectURL(
      new Blob([type === 'csv' ? csv : JSON.stringify(r.data, null, 2)], {
        type: type === 'csv' ? 'text/csv' : 'application/json',
      }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'comparison.' + type;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const field = (key, title, val = '', type = 'text', extra = '') =>
    `<label>${esc(title)}<input name="${key}" type="${type}" value="${esc(val)}" ${extra}></label>`;
  const check = (k, text, v) =>
    `<label><input type="checkbox" name="${k}" ${v ? 'checked' : ''}>${esc(text)}</label>`;
  const submit = () => `<button class="cta">${tr('Enregistrer', 'Save')}</button>`;
  function ircState(state) {
    const label = {
      disabled: tr('Désactivé', 'Disabled'),
      online: tr('Connecté', 'Connected'),
      degraded: tr('Dégradé', 'Degraded'),
      offline: tr('Déconnecté', 'Disconnected'),
      monitoring: tr('Surveillé', 'Monitored'),
      idle: tr('Non surveillé', 'Not monitored'),
      error: tr('En erreur', 'Error'),
    }[state];
    const tone = ['online', 'monitoring'].includes(state) ? 'good' : state === 'disabled' ? '' : 'warn';
    return `<span class="${tone}">${label || unknown()}</span>`;
  }

  function autobrrSnapshot(c) {
    const a = c.autobrr, title = 'autobrr · ' + c.name;
    const warning = !c.enabled ? tr('Collecteur inactif', 'Disabled collector') : collectorError(c.error);
    const header = `<div class="between"><small>${tr('Dernier relevé', 'Last snapshot')} · ${date(c.last)} UTC</small>
      ${warning ? `<b class="warn">${esc(warning)}</b>` : ''}${btn('tab', 6, tabs()[6], 'link')}</div>`;
    if (!a) return panel(title, header + `<p>${tr('Aucun relevé disponible. Activez le collecteur puis cliquez sur "Collecter".', 'No snapshot available. Enable the collector and click "Collect".')}</p>`);
    const networks = a.networks.filter((n) => n.state !== 'disabled');
    const channels = networks.flatMap((n) => n.channels.filter((ch) => ch.state !== 'disabled'));
    const connected = networks.filter((n) => n.state !== 'offline');
    const monitored = connected.flatMap((n) => n.channels.filter((ch) => ch.state === 'monitoring'));
    const missing = (scope) => `<p class="warn">${tr('Données indisponibles. Vérifiez la route et le droit', 'Data unavailable. Check the endpoint and permission')} <code>${scope}</code>.</p>`;
    const rows = a.networks.flatMap((n) => (n.channels.length ? n.channels : [null]).map((ch) => {
      const state = n.state === 'disabled' || ch?.state === 'disabled' ? 'disabled'
        : n.state === 'offline' ? 'offline' : ch?.state;
      return [
        `<b>${esc(n.name)}</b><br>${ircState(n.state)}`,
        ch ? `<b>${esc(ch.name)}</b><br>${ircState(state)}` : '',
        date(ch?.last), date(state === 'monitoring' && ch.since), date(n.since),
        num(n.errors + (ch?.errors || 0)),
      ];
    }));
    const s = a.stats;
    const irc = rows.length ? `<div class="irc-channels"><h4>IRC · ${tr('Réseaux connectés', 'Connected networks')} ${num(connected.length)}/${num(networks.length)}
        · ${tr('Canaux surveillés', 'Monitored channels')} ${num(monitored.length)}/${num(channels.length)}</h4>${table(
      [tr('Réseau', 'Network'), tr('Canal', 'Channel'), tr('Dernière annonce', 'Last announce'),
        tr('Surveillé depuis', 'Monitored since'), tr('Connecté depuis', 'Connected since'), labels().errors], rows,
    )}</div>` : `<p>${tr('Aucun réseau IRC configuré.', 'No IRC networks configured.')}</p>`;
    const releases = s ? `<h4>${tr('Historique conservé par autobrr', 'History retained by autobrr')}</h4>
      <div class="metrics">${[
        ['Releases', s.total], [tr('Retenues', 'Matched'), s.matched], [tr('Écartées', 'Filtered out'), s.filteredOut],
        [tr('Envois acceptés', 'Approved pushes'), s.approved], [tr('Envois refusés', 'Rejected pushes'), s.rejected],
        [tr('Erreurs d’envoi', 'Push errors'), s.errors],
      ].map(([label, value]) => `<div class="kpi"><small>${label}</small><strong>${num(value)}</strong></div>`).join('')}</div>` : missing('releases:read');
    const feeds = !a.feeds ? missing('feeds:read') : !a.feeds.length ? '' :
      `<h4>${tr('Flux interrogés par autobrr', 'Feeds polled by autobrr')}</h4>` + table(
        [tr('Flux', 'Feed'), 'Type', tr('État', 'Status'), tr('Dernier passage', 'Last run'), tr('Prochain passage', 'Next run')],
        a.feeds.map((f) => [esc(f.name), esc(f.type), f.enabled ? tr('Activé', 'Enabled') : ircState('disabled'),
          date(f.last), date(f.enabled && f.next)]),
      );
    return panel(title, header + irc + releases + feeds);
  }

  function autobrrPanel() {
    // Prowlarr identifies the application but cannot reliably distinguish its instances.
    const calls = data.rows.filter((r) => r.at >= data.from && r.at < data.to && r.calls && r.autobrrCall);
    const columns = ['calls', 'searches', 'rss', 'grabs', 'errors', 'latency'];
    const requests = panel(tr('Requêtes autobrr via Prowlarr · période sélectionnée', 'autobrr requests via Prowlarr · selected period'),
      (calls.length ? table(
        [tr('Collecteur', 'Collector'), tr('Indexeur', 'Indexer'), ...columns.map((k) => labels()[k])],
        group(calls, (r) => r.source + ':' + r.idx)
          .sort((a, b) => sum(b[1], 'calls') - sum(a[1], 'calls'))
          .map(([, list]) => [esc(client(list[0].source)?.name), link(list[0].link), ...columns.map((k) => fmt(k, metric(list, k)))]),
      ) : `<p>${tr('Aucun appel identifié. Vérifiez la période et le collecteur Prowlarr.', 'No identified calls. Check the period and the Prowlarr collector.')}</p>`) +
      `<small>${tr('Toutes instances confondues. Les accès directs et les annonces IRC sont exclus.', 'All instances combined. Direct access and IRC announces are excluded.')}</small>`);
    const changes = data.irc || [];
    const history = panel(tr('Changements IRC · période sélectionnée', 'IRC changes · selected period'),
      (changes.length ? table(
        ['UTC', tr('Collecteur', 'Collector'), tr('Réseau', 'Network'), tr('Canal', 'Channel'), tr('Avant', 'Before'), tr('Après', 'After')],
        changes.slice(0, 100).map((x) => [date(x.at), esc(client(x.source)?.name), esc(x.name), esc(x.channel),
          ircState(x.previous), ircState(x.state)]),
      ) : `<p>${tr('Aucun changement observé.', 'No changes observed.')}</p>`) +
      `<small>${changes.length > 100 ? tr('100 derniers changements. ', 'Latest 100 changes. ') : ''}${tr('L’heure correspond au relevé qui a détecté le changement.', 'Time of the snapshot that detected the change.')}</small>`);
    const snapshots = data.clients.filter((c) => c.type === 'autobrr').map(autobrrSnapshot).join('');
    return `<div class="stack autobrr">${snapshots}${requests}${history}</div>`;
  }

  function crossPanel() {
    const trLabel = (code, dict) => (Object.hasOwn(dict, code) ? dict[code] : esc(code) || '—');
    const tracker = tr('Tracker ou indexeur', 'Tracker or indexer'),
      added = tr('Ajouts signalés', 'Reported adds'),
      seed = tr('En seed', 'Seeding'),
      down = tr('Reçu', 'Downloaded'),
      up = tr('Envoyé', 'Uploaded');
    const clients = data.clients.filter((c) => c.type === 'qbit'),
      xs = data.clients.filter((c) => c.type === 'cross-seed'),
      qui = data.clients.filter((c) => c.type === 'qui');
    const marked = clients.flatMap((c) => c.live.filter((r) => r.origin));
    const traffic = data.traffic || [],
      hooks = data.cross || [];
    const calls = data.rows.filter(
      (r) => r.at >= data.from && r.at < data.to && /^(cross-?seed|qui)$/i.test(r.app),
    );
    const runs = qui.flatMap((c) =>
      (c.qui?.runs || [])
        .filter((r) => !r.dry && r.at >= data.from && r.at < data.to)
        .map((r) => ({ ...r, service: c.name })),
    );
    const results = runs.flatMap((r) =>
      (r.details?.items || []).map((x) => ({ ...x, service: r.service, at: r.at })),
    );
    const count = (a, k) => sum(a, k) ?? 0;
    const injected = hooks.filter((h) => h.result === 'INJECTED');
    const missing = runs.some(
      (r) =>
        !r.details ||
        r.details.partial ||
        count(
          r.details.items.filter((x) => x.kind === 'added'),
          'n',
        ) !== r.added,
    );
    const metric = (title, val, hint) =>
      `<div class="kpi"><small>${title}</small><strong>${val}</strong><small>${hint}</small></div>`;
    const now = tr('Dernier relevé', 'Last snapshot'),
      periodLabel = tr('Sur la période', 'Selected period');
    const n = count(marked, 'count'),
      seeds = count(marked, 'seed');
    const info = tr(
      'Les appels proviennent de Prowlarr. Les ajouts sont déclarés par les services. Le client confirme le seed au dernier relevé.',
      'Prowlarr reports requests. Services report adds. Clients confirm seeding at the last snapshot.',
    );
    const provider = (o) => (o === 'unknown' ? tr('Origine indéterminée', 'Unknown origin') : esc(o));
    const byId = new Map(),
      byName = new Map();
    for (const c of data.catalog) {
      const k = c.link || c.key;
      for (const label of [c.name, name(k)]) {
        const id = label.toLowerCase().trim();
        if (!byName.has(id)) byName.set(id, new Set());
        byName.get(id).add(k);
      }
    }
    function row(key, label) {
      const matches = label && byName.get(label.toLowerCase().trim());
      const id = key || (matches?.size === 1 ? [...matches][0] : 'raw:' + (label || ''));
      if (!byId.has(id)) byId.set(id, { label: id.startsWith('raw:') ? label || unknown() : name(id) });
      return byId.get(id);
    }
    function add(t, key, v) {
      if (v != null) t[key] = (t[key] ?? 0) + v;
    }
    for (const r of calls) for (const k of ['searches', 'rss', 'grabs', 'errors']) add(row(r.link), k, r[k]);
    for (const r of marked) for (const k of ['count', 'seed', 'seedBytes']) add(row(r.link), k, r[k]);
    for (const r of traffic) for (const k of ['up', 'down']) add(row(r.link), k, r[k]);
    for (const r of hooks)
      add(
        row(null, r.tracker),
        r.result === 'INJECTED' ? 'added' : r.result === 'SAVED' ? 'saved' : 'failed',
        r.n,
      );
    for (const r of results)
      add(
        row(null, r.tracker),
        r.kind === 'added' ? 'added' : ['stranded', 'failed'].includes(r.kind) ? 'failed' : 'other',
        r.n,
      );
    const reported = hooks.length || runs.length ? count(injected, 'n') + count(runs, 'added') : null;
    const failures =
      hooks.length || runs.length
        ? count(
            hooks.filter((h) => h.result === 'FAILURE'),
            'n',
          ) + count(runs, 'failed')
        : null;
    const fail = tr('Échecs', 'Failures');
    const rows = [...byId.values()].sort(
      (a, b) => (b.searches || 0) - (a.searches || 0) || (b.seed || 0) - (a.seed || 0),
    );
    const inactive = data.clients.filter(
      (c) => ['cross-seed', 'qui', 'enhanced', 'qbit'].includes(c.type) && (!c.enabled || c.error),
    );
    let out = inactive.length
      ? '<small class="warn">' +
        tr(
          'Derniers relevés conservés pour les sources arrêtées ou en erreur · ',
          'Last snapshots retained for disabled or unavailable sources · ',
        ) +
        inactive.map((c) => esc(c.name)).join(', ') +
        '</small>'
      : '';
    out += `<div class="metrics cross-summary">${[
      metric(tr('Recherches', 'Searches'), num(sum(calls, 'searches')), 'Prowlarr · ' + periodLabel),
      metric(tr('Grabs réussis', 'Successful grabs'), num(sum(calls, 'grabs')), 'Prowlarr · ' + periodLabel),
      metric(added, num(reported), periodLabel),
      metric(fail, num(failures), periodLabel),
      metric(
        seed,
        clients.some((c) => c.crossReady) ? num(seeds) + ' / ' + num(n) : '—',
        tr('Torrents marqués', 'Tagged torrents'),
      ),
      metric(
        tr('Volume en seed', 'Seeding size'),
        bytes(sum(marked, 'seedBytes')),
        tr('Volume logique actuel', 'Current logical size'),
      ),
      metric(up, bytes(sum(traffic, 'up')), periodLabel),
      metric(down, bytes(sum(traffic, 'down')), periodLabel),
    ].join('')}</div>`;
    out += panel(
      tr('Activité par tracker', 'Activity by tracker'),
      `<p>${info}</p>` +
        table(
          [
            tracker,
            tr('Recherches', 'Searches'),
            'RSS',
            'Grabs',
            tr('Erreurs API', 'API errors'),
            added,
            fail,
            seed,
            tr('Volume en seed', 'Seeding size'),
            up,
            down,
          ],
          rows.map((r) => [
            esc(r.label),
            ...['searches', 'rss', 'grabs', 'errors', 'added', 'failed'].map((k) => num(r[k])),
            r.count ? num(r.seed) + ' / ' + num(r.count) : '—',
            bytes(r.seedBytes),
            bytes(r.up),
            bytes(r.down),
          ]),
        ) +
        `<small>${tr('— Donnée non mesurée. Les ajouts ne sont pas des téléchargements. Les totaux peuvent couvrir des périodes différentes selon les sources.', '— Not measured. Adds are separate from downloads. Coverage varies by source.')}</small>` +
        (missing
          ? `<p class="warn">${tr('Détail de qui incomplet. Les totaux utilisent les résumés disponibles.', 'Partial qui details. Totals use available summaries.')}</p>`
          : ''),
    );
    const engineRows = clients.flatMap((c) => {
      const live = marked.filter((r) => r.source === c.id),
        flow = traffic.filter((r) => r.source === c.id);
      return [...new Set([...live, ...flow].map((r) => r.origin))].map((o) => {
        const m = live.filter((r) => r.origin === o),
          f = flow.filter((r) => r.origin === o);
        return [
          esc(c.name),
          provider(o),
          num(count(m, 'count')),
          num(count(m, 'seed')),
          num(count(m, 'loading')),
          num(count(m, 'error')),
          bytes(sum(m, 'seedBytes')),
          bytes(sum(f, 'up')),
          bytes(sum(f, 'down')),
          date(c.last),
        ];
      });
    });
    out += panel(
      tr('Clients et moteurs', 'Clients and engines'),
      table(
        [
          tr('Client ou moteur', 'Client or engine'),
          tr('Origine', 'Origin'),
          tr('Marqués', 'Tagged'),
          seed,
          tr('En téléchargement', 'Downloading'),
          tr('En erreur', 'Errors'),
          tr('Volume en seed', 'Seeding size'),
          up,
          down,
          now + ' UTC',
        ],
        engineRows,
      ) +
        `<small>${tr('Les tags et catégories identifient les torrents. Un marqueur partagé ne suffit pas à identifier le service. Les transferts sont mesurés entre deux relevés.', 'Tags and categories identify torrents. Shared markers cannot identify a service. Traffic uses differences between snapshots.')}</small>`,
    );
    const servers = new Map();
    for (const c of clients.filter((c) => c.dedup).sort((a, b) => a.last - b.last)) {
      const k = c.url.split('/api/engines/')[0],
        s = servers.get(k) || { names: [] };
      s.names.push(c.name);
      s.d = c.dedup;
      servers.set(k, s);
    }
    if (servers.size)
      out += panel(
        tr('Hydranos · Partage des fichiers', 'Hydranos · File sharing'),
        table(
          [
            tr('Serveur · moteurs', 'Server · engines'),
            tr('Méthode', 'Method'),
            tr('Groupes', 'Groups'),
            tr('Fichiers partagés', 'Shared files'),
            tr('Fichiers distincts', 'Distinct files'),
            tr('Non mesurés', 'Unmeasured'),
            tr('Torrents marqués', 'Tagged torrents'),
          ],
          [...servers.values()].map(({ names, d }) => [
            esc(names.join(' · ')),
            d.unavailable
              ? tr('Indisponible', 'Unavailable')
              : d.pending
                ? tr('Calcul en cours', 'Counting')
                : esc(d.method) + (d.counting ? ' ↻' : ''),
            ...[d.groups, d.shared, d.distinct, d.unknown, d.marked].map((x) => num(x)),
          ]),
        ) +
          `<small>${tr('Tous les groupes du serveur, comptés une seule fois. Un même fichier peut servir plusieurs torrents. Le volume logique ne mesure pas l’espace économisé.', 'Server-wide groups counted once. Several torrents can share a file. Logical size does not measure space saved.')}</small>`,
      );
    for (const c of xs) {
      const x = c.xs || {},
        events = hooks.filter((h) => h.source === c.id);
      out += panel(
        'cross-seed · ' + c.name,
        `<p>${now} · ${date(c.last)} UTC · ${c.hook ? tr('Webhook configuré', 'Webhook configured') : tr('Webhook à configurer', 'Webhook not configured')}</p>` +
          (x.partial
            ? `<p class="warn">${tr('Statistiques v7 incomplètes. Vérifiez la session.', 'Incomplete v7 statistics. Check the session.')}</p>`
            : '') +
          (x.matches != null
            ? table(
                [
                  tr('Correspondances', 'Matches'),
                  tr('Récentes (24 h)', 'Recent (24 h)'),
                  tr('Fichiers torrent distincts', 'Distinct torrent files'),
                  tr('Requêtes estimées', 'Estimated queries'),
                ],
                [[x.matches, x.recent, x.snatches, x.estimated].map((v) => num(v))],
              )
            : '') +
          (events.length
            ? table(
                [
                  tracker,
                  tr('Résultat', 'Outcome'),
                  tr('Décision', 'Decision'),
                  tr('Nombre', 'Count'),
                  tr('Dernière réception UTC', 'Last received UTC'),
                ],
                events.map((h) => [
                  esc(h.tracker),
                  h.result === 'INJECTED'
                    ? tr('Injecté', 'Injected') + (h.paused ? tr(' en pause', ' paused') : '')
                    : h.result === 'SAVED'
                      ? tr('Enregistré', 'Saved')
                      : fail,
                  trLabel(h.decision, {
                    MATCH: tr('Complète', 'Full'),
                    MATCH_PARTIAL: tr('Partielle', 'Partial'),
                    MATCH_SIZE_ONLY: tr('Taille seule', 'Size only'),
                  }),
                  num(h.n),
                  date(h.at),
                ]),
              )
            : `<p>${tr('Aucun événement reçu sur la période.', 'No events received in this period.')}</p>`) +
          (x.jobs?.length
            ? table(
                [
                  tr('Tâche', 'Job'),
                  tr('En cours', 'Running'),
                  tr('Dernière exécution UTC', 'Last run UTC'),
                  tr('Prochaine échéance UTC', 'Next due UTC'),
                ],
                x.jobs.map((j) => [esc(j.name), j.running ? '✓' : '—', date(j.last), date(j.next)]),
              )
            : '') +
          (x.indexers?.length
            ? `<details><summary>${tr('État des indexeurs', 'Indexer status')}</summary>${table(
                [tracker, tr('État', 'Status')],
                x.indexers.map((i) => [esc(i.name), i.enabled ? esc(i.status) : tr('Désactivé', 'Disabled')]),
              )}</details>`
            : ''),
      );
    }
    for (const c of data.clients.filter((c) => c.type === 'enhanced')) {
      const e = c.enhanced;
      out += panel(
        'Cross-Seed-Enhanced · ' + c.name,
        e
          ? table(
              [
                tr('File', 'Queue'),
                tr('En attente', 'Pending'),
                tr('Durée estimée (min)', 'Estimated time (min)'),
                tr('Indexeurs', 'Indexers'),
                tr('En pause', 'Paused'),
                'cross-seed',
              ],
              [
                [
                  e.paused ? tr('En pause', 'Paused') : tr('Active', 'Active'),
                  num(e.pending),
                  num(e.eta / 60),
                  num(e.indexers),
                  esc(e.pausedIndexers?.join(', ')) || '—',
                  esc(e.version),
                ],
              ],
            )
          : empty(),
      );
    }
    if (results.length)
      out += panel(
        tr('qui · Résultats détaillés', 'qui · Detailed results'),
        table(
          [
            'Service',
            tracker,
            tr('Résultat', 'Outcome'),
            tr('Motif', 'Reason'),
            tr('Vérification', 'Recheck'),
            tr('Données manquantes par torrent', 'Missing per torrent'),
            tr('Nombre', 'Count'),
            'UTC',
          ],
          results.map((r) => [
            esc(r.service),
            esc(r.tracker) || unknown(),
            trLabel(r.kind, {
              added: tr('Ajouté', 'Added'),
              skipped: tr('Ignoré', 'Skipped'),
              exists: tr('Déjà présent', 'Already exists'),
              failed: tr('Échec', 'Failed'),
              stranded: tr('Bloqué', 'Stranded'),
            }),
            trLabel(r.reason, {
              added: tr('Ajouté', 'Added'),
              no_match: tr('Aucune correspondance', 'No match'),
              request_failed: tr('Requête en échec', 'Request failed'),
              download_failed: tr('Téléchargement en échec', 'Download failed'),
            }),
            trLabel(r.check, {
              seeding: seed,
              checking: tr('En cours', 'Checking'),
              incomplete: tr('Incomplet', 'Incomplete'),
              resumed: tr('Reprise', 'Resumed'),
              over_budget: tr('Limite dépassée', 'Over budget'),
              mismatch: tr('Données différentes', 'Mismatch'),
              auto_resume_disabled: tr('Reprise désactivée', 'Resume disabled'),
              unavailable: tr('Indisponible', 'Unavailable'),
            }),
            bytes(r.missing),
            num(r.n),
            date(r.at),
          ]),
        ),
      );
    return (
      out +
      (qui.length ? quiPanel() : '') +
      panel(
        tr('Sources du cross-seeding', 'Cross-seeding sources'),
        tr(
          'Associez les trackers dans les collecteurs et configurez les marqueurs dans Clients BitTorrent.',
          'Map trackers in Collectors and configure markers in BitTorrent clients.',
        ) +
          ' ' +
          btn('tab', 6, tabs()[6]),
      )
    );
  }
  function quiPanel() {
    const services = data.clients.filter((c) => c.type === 'qui');
    if (!services.length)
      return panel(
        'qui',
        tr(
          'Ajoutez un collecteur qui pour lire son historique de cross-seed.',
          'Add a qui collector to read its cross-seed history.',
        ) +
          ' ' +
          btn('tab', 6, tabs()[6]),
      );
    const statuses = {
      pending: tr('En attente', 'Pending'),
      running: tr('En cours', 'Running'),
      success: tr('Succès', 'Success'),
      partial: tr('Partiel', 'Partial'),
      failed: tr('Échec', 'Failed'),
      canceled: tr('Annulé', 'Canceled'),
      unknown: unknown(),
    };
    return services
      .map((c) => {
        const runs = (c.qui?.runs || []).filter((r) => r.at >= data.from && r.at < data.to);
        const note = !c.enabled
          ? tr('Collecteur désactivé', 'Collector disabled')
          : c.error
            ? tr('Dernière collecte en échec', 'Last collection failed')
            : '';
        const history = [0, ...(c.instanceIds || [])]
          .map((id) => {
            const list = runs.filter((r) => r.instance === id);
            const liveRuns = list.filter((r) => !r.dry);
            if (!list.length) return '';
            return (
              '<h3>' +
              (id
                ? tr('Bibliothèque', 'Library') + ' #' + num(id)
                : tr('Automatisation RSS', 'RSS automation')) +
              '</h3>' +
              table(
                [
                  tr('Début UTC', 'Start UTC'),
                  tr('État', 'Status'),
                  id ? tr('Torrents traités', 'Processed torrents') : tr('Éléments RSS', 'Feed items'),
                  id
                    ? tr('Torrents avec correspondance', 'Torrents with matches')
                    : tr('Candidats', 'Candidates'),
                  tr('Ajouts', 'Added'),
                  tr('Ignorés', 'Skipped'),
                  tr('Échecs', 'Failed'),
                ],
                list
                  .map((r) => [
                    date(r.at),
                    esc(statuses[r.status]) + (r.dry ? ' · ' + tr('Simulation', 'Dry run') : ''),
                    num(r.examined),
                    num(r.matches),
                    r.dry ? '—' : num(r.added),
                    num(r.skipped),
                    num(r.failed),
                  ])
                  .concat([
                    [
                      tr('Total hors simulations', 'Total excluding dry runs'),
                      num(liveRuns.length),
                      ...['examined', 'matches', 'added', 'skipped', 'failed'].map((k) =>
                        num(sum(liveRuns, k)),
                      ),
                    ],
                  ]),
              )
            );
          })
          .join('');
        return panel(
          'qui · ' + c.name,
          `<div class="between"><span>${tr('Dernier relevé', 'Last snapshot')} · ${date(c.last)} UTC</span><a href="${esc(c.url)}/cross-seed" target="_blank" rel="noopener noreferrer">${tr('Ouvrir qui', 'Open qui')} ↗</a></div>` +
            (note ? '<p class="warn">' + esc(note) + '</p>' : '') +
            (c.qui?.truncated
              ? '<p class="warn">' +
                tr(
                  'Historique partiel, 100 exécutions maximum par liste.',
                  'Partial history, up to 100 runs per list.',
                ) +
                '</p>'
              : '') +
            (history || empty()) +
            '<small>' +
            tr(
              'Exécutions commencées sur la période et encore disponibles dans qui. Les ajouts ne garantissent pas la fin de la vérification des fichiers.',
              'Runs started in this period and still available in qui. Additions do not confirm file verification.',
            ) +
            '</small>',
        );
      })
      .join('');
  }
  const enginePath = '/api/engines/[A-Za-z0-9_\\-]+/?';
  const engineUrl = new RegExp(enginePath + '$');
  const service = (c) => (c.type === 'qbit' && engineUrl.test(c.url) ? 'hydranos' : c.type);
  function sourceFields(type) {
    const fields = $('#source-form').elements;
    const engine = type === 'hydranos';
    const hints = {
      autobrr: tr('Clé en lecture seule avec irc:read. Ajoutez releases:read et feeds:read pour les envois et les flux. En HTTP, la clé circule en clair. Préférez HTTPS.', 'Read-only key with irc:read. Add releases:read and feeds:read for pushes and feeds. HTTP sends the key in cleartext. Prefer HTTPS.'),
      prowlarr: tr('Recherches, RSS et grabs par application. Inutile d’ajouter Sonarr, Radarr ou Lidarr séparément.', 'Searches, RSS and grabs by application. No need to add Sonarr, Radarr or Lidarr separately.'),
      jackett: tr('Liste des indexeurs configurés. Jackett ne fournit pas l’historique des applications.', 'Configured indexers. Jackett does not provide application history.'),
      hydranos: tr('Une fiche par moteur. Ajoutez /api/engines/ puis l’identifiant exact du moteur à l’URL du serveur. Utilisez vos identifiants Hydranos.', 'Add one collector per engine. Append /api/engines/ and the exact engine ID to the server URL. Use your Hydranos credentials.'),
      qbit: tr('Transferts et torrents en seed via la WebUI. Pour un moteur Hydranos, choisissez Hydranos.', 'Transfers and seeding torrents via the WebUI. Select Hydranos for a Hydranos engine.'),
      sab: tr('File et historique des téléchargements Usenet.', 'Usenet download queue and history.'),
      enhanced: tr('File d’attente et indexeurs en pause. Complète le collecteur cross-seed.', 'Queue and paused indexers. Supplements the cross-seed collector.'),
    };
    const hint = $('#service-hint');
    hint.textContent = hints[type] || '';
    hint.hidden = !hint.textContent;
    fields.url.placeholder = engine ? 'http://hydranos:8199/api/engines/hoard' : type === 'autobrr' ? 'http://autobrr:7474' : '';
    if (engine) fields.url.pattern = '.+' + enginePath;
    else fields.url.removeAttribute('pattern');
    fields.user.parentElement.firstChild.textContent = engine
      ? tr('Utilisateur Hydranos', 'Hydranos username')
      : tr('Utilisateur qBittorrent', 'qBittorrent username');
    const mode = fields.authMode;
    mode.disabled = type !== 'qbit';
    mode.parentElement.style.display = mode.disabled ? 'none' : '';
    const apiKey = !mode.disabled && mode.value === 'apiKey';
    const current = client(edit);
    const retained = current?.secured && (current.authMode || 'webui') === mode.value;
    const title = apiKey ? tr('Clé API qBittorrent', 'qBittorrent API key')
      : type === 'qbit' || engine ? tr('Mot de passe WebUI', 'WebUI password')
      : type === 'autobrr' ? tr('Clé API autobrr', 'autobrr API key')
      : tr('Clé API ou session', 'API key or session');
    fields.secret.parentElement.firstChild.textContent = title + (retained ? ' · ••••••••' : '');
    fields.secret.required = (apiKey || type === 'autobrr') && !retained;
    fields.secret.placeholder = apiKey ? tr('Clé seule, sans Bearer', 'Key only, without Bearer') : '';
    if (engine) type = 'qbit';
    $('#qui-ids').hidden = type !== 'qui';
    $('#xs-help').hidden = type !== 'cross-seed';
    $('#cx-tags').style.display = type === 'qbit' ? '' : 'none';
    for (const [key, hide] of [
      ['user', type !== 'qbit' || apiKey],
      ['secret', type === 'enhanced'],
    ]) {
      fields[key].disabled = hide;
      fields[key].parentElement.style.display = hide ? 'none' : '';
    }
  }
  function confirmRemoval(c) {
    const dialog = document.createElement('dialog');
    dialog.className = 'remove-collector';
    dialog.setAttribute('aria-labelledby', 'remove-title');
    dialog.innerHTML = `<div class="stack">
      <h3 id="remove-title">${tr('Supprimer le collecteur', 'Delete collector')} · ${esc(c.name)}</h3>
      <p>${tr('La collecte s’arrêtera. Les identifiants enregistrés ici seront supprimés. Le service d’origine ne sera pas modifié.', 'Collection will stop. Credentials saved here will be deleted. The original service will be left unchanged.')}</p>
      ${c.hook ? '<p class="warn">' + tr('Le webhook sera révoqué.', 'The webhook will be revoked.') + '</p>' : ''}
      <label><input type="checkbox"> ${tr('Effacer aussi son historique (irréversible)', 'Also erase its history (permanent)')}</label>
      <small>${tr('Par défaut, les statistiques restent disponibles selon la durée de conservation.', 'By default, statistics remain available for the retention period.')}</small>
      <div class="row"><button type="button" autofocus>${tr('Annuler', 'Cancel')}</button>
      <button type="button" class="warn">${tr('Supprimer', 'Delete')}</button></div></div>`;
    root.append(dialog);
    return new Promise((resolve) => {
      const [cancel, remove] = dialog.querySelectorAll('button');
      cancel.onclick = () => dialog.close();
      remove.onclick = () => dialog.close('remove');
      dialog.onclose = () => {
        const erase = dialog.querySelector('input').checked;
        dialog.remove();
        resolve(dialog.returnValue === 'remove' ? { erase } : null);
      };
      dialog.showModal();
    });
  }
  function settings() {
    const s = data.clients.find((c) => c.id === edit) || {},
      o = data.options;
    const types = {
      prowlarr: 'Prowlarr',
      autobrr: 'autobrr',
      jackett: 'Jackett',
      qbit: 'qBittorrent',
      hydranos: 'Hydranos',
      sab: 'SABnzbd',
      qui: 'qui',
      'cross-seed': 'cross-seed',
      enhanced: 'Cross-Seed-Enhanced',
    };
    const choices = [
      ...data.accounts,
      ...data.catalog.map((x) => ({ id: x.key, name: x.name + ' · ' + client(x.source).name })),
    ];
    const hosts = [
      ...new Set(
        live()
          .flatMap((v) => v.idx.split('|'))
          .filter((h) => h && !h.startsWith('account:')),
      ),
    ];
    const associations = [...data.catalog, ...hosts.map((h) => ({ key: 'host:' + h, name: h }))];
    return `<div class="between"><p>${tr('Un collecteur interroge un service configuré ici. Les applications qui passent par Prowlarr apparaissent dans l’onglet Applications.', 'A collector queries a service configured here. Applications using Prowlarr appear in the Applications tab.')}</p>${btn('tab', 2, tabs()[2])}</div>
 <div class="cards">${data.clients.map((c) => panel(c.name, `<div class="between"><span class="tag">${types[service(c)]} ${service(c) === 'hydranos' ? '' : esc(c.version)}</span><b class="${c.error ? 'warn' : 'good'}">${!c.enabled ? tr('Inactif', 'Disabled') : esc(collectorError(c.error) || (c.last ? 'OK' : '…'))}</b></div><p>${date(c.last)} · ${num(c.minutes)} min ${c.page ? ' · ' + tr('page', 'page') + ' ' + c.page : ''}</p><div class="row">${btn('edit', c.id, tr('Modifier', 'Edit'))}${btn('test', c.id, tr('Tester', 'Test'))}${c.enabled ? btn('poll', c.id, tr('Collecter', 'Collect')) : ''}${btn('remove', c.id, tr('Supprimer', 'Delete'), 'warn')}</div>`)).join('')}</div>
 ${data.candidates.length ? panel(tr('Importer depuis Clients BitTorrent · désactivé par défaut', 'Import from BitTorrent clients · disabled by default'), data.candidates.map((c) => btn('import', c.id, '+ ' + c.name)).join(' ')) : ''}
 ${panel(
   s.id ? tr('Modifier le collecteur', 'Edit collector') : tr('Nouveau collecteur', 'New collector'),
   `<form id="source-form" class="stack"><p id="service-hint" aria-live="polite"></p><div class="cards"><label>Service<select name="type" ${s.id ? 'disabled' : ''}>${Object.entries(
     types,
   )
     .map(([k, v]) => opt(k, v, k === service(s)))
     .join('')}</select></label>
 ${field('name', tr('Nom', 'Name'), s.name, 'text', 'required maxlength="60"') + field('url', tr('URL du service', 'Service URL'), s.url, 'url', s.id ? 'readonly' : 'required')}
 <label>${tr('Authentification', 'Authentication')}<select name="authMode">${opt('webui', tr('Compte WebUI', 'WebUI account'), s.authMode !== 'apiKey')}${opt('apiKey', tr('Clé API', 'API key'), s.authMode === 'apiKey')}</select></label>
 ${field('user', tr('Utilisateur qBittorrent', 'qBittorrent username'), '', 'text', 'autocomplete="off"') + field('secret', tr('Clé API, session ou mot de passe', 'API key, session or password') + (s.secured ? ' · ••••••••' : ''), '', 'password', 'autocomplete="new-password"') + field('minutes', tr('Intervalle (min)', 'Interval (min)'), s.minutes || 5, 'number', 'min="2" max="1440" required')}</div>
 <div id="cx-tags" class="cards">${field('crossMarkers', tr('Marqueurs cross-seed (facultatif)', 'cross-seed markers (optional)'), s.crossMarkers, 'text', 'placeholder="cross-seed-link, cross-seed" maxlength="256"')}${field('quiMarkers', tr('Marqueurs qui (facultatif)', 'qui markers (optional)'), s.quiMarkers, 'text', 'placeholder="qui-added" maxlength="256"')}</div>
 <div id="xs-help"><small>${tr('Pour le suivi de disponibilité, indiquez uniquement l’URL. Facultatif en v7, saisissez la valeur du cookie cross-seed-session dans le champ secret pour les statistiques internes. Cette session donne accès à l’interface et peut expirer.', 'For uptime checks, enter only the URL. Optionally enter the v7 cross-seed-session cookie value in the secret field for internal statistics. This session grants UI access and can expire.')}</small>${s.secured && s.type === 'cross-seed' ? check('clearSession', tr('Supprimer la session', 'Remove session'), false) : ''}</div>
 <div id="qui-ids" ${s.type === 'qui' ? '' : 'hidden'}>${field('instanceIds', tr('Identifiants des clients dans qui (facultatif)', 'Instance IDs in qui (optional)'), (s.instanceIds || []).join(', '), 'text', 'placeholder="1, 2"')}
 <small>${tr('URL racine de qui et clé API avec lecture du cross-seed sur toutes les instances. RSS seul par défaut. Ajoutez jusqu’à 8 identifiants séparés par des virgules pour les recherches en bibliothèque.', 'Use the qui root URL and an API key with cross-seed read access to all instances. RSS only by default. Add up to 8 comma-separated IDs for library searches.')}</small></div>
 <div class="row">${check('enabled', tr('Activer la collecte', 'Enable collection'), s.enabled)}${submit()}${s.id ? btn('edit', '', tr('Annuler', 'Cancel')) : ''}</div></form>
 <small>${tr('Nom Docker, domaine, IPv4 ou IPv6. Dans Docker, localhost désigne la boucle locale du conteneur Tracker Dashboard. Préférez HTTPS à distance.', 'Docker name, domain, IPv4 or IPv6. In Docker, localhost refers to the loopback interface of the Tracker Dashboard container. Prefer HTTPS for remote services.')}</small>
 <small>${tr('Laisser les identifiants vides pour les conserver. Pour changer de serveur, créer une nouvelle source.', 'Leave credentials blank to keep them. Create a new source to change servers.')}</small>`,
 )}
 ${data.clients
   .filter((c) => c.type === 'cross-seed')
   .map((c) =>
     panel(
       'Webhook · ' + c.name,
       `<p>${tr('Envoyez les notifications RESULTS en JSON à cette adresse avec l’en-tête Authorization: Bearer suivi du jeton. Gardez cette adresse sur votre réseau privé.', 'Send JSON RESULTS notifications to this address with the Authorization: Bearer header followed by the token. Keep this endpoint on your private network.')}</p>
  <code style="overflow-wrap:anywhere">${esc(location.origin)}/api/observe/cross-seed/${esc(c.id)}</code>
  <div class="row">${btn('hook', c.id, c.hook ? tr('Remplacer le jeton', 'Rotate token') : tr('Créer un jeton', 'Create token'))}${c.hook ? btn('revoke', c.id, tr('Révoquer', 'Revoke')) : ''}</div>
  <output style="overflow-wrap:anywhere"></output>`,
     ),
   )
   .join('')}
 ${panel(
   tr('Associations et limites de comparaison', 'Mappings and comparison limits'),
   `<p>${tr(
     'Choisissez le compte ou l’indexeur de référence pour chaque ligne. La limite fixe le nombre de comparaisons manuelles par indexeur sur les dernières 24 h. Elle ne limite ni les recherches de vos applications ni les téléchargements.',
     'Choose a reference account or indexer for each row. The limit applies to manual comparisons per indexer over the last 24 hours. It does not limit app searches or downloads.',
   )}</p><div class="scroll mappings">${
     associations.length
       ? `
   <div class="mapping mapping-head" aria-hidden="true">
     <span>${tr('Indexeur ou domaine', 'Indexer or domain')}</span>
     <span>${tr('Compte ou indexeur de référence', 'Reference account or indexer')}</span>
     <span>${tr('Comparaisons max. / 24 h', 'Max. comparisons / 24 h')}</span>
   </div>`
       : ''
   }${
     associations
       .map((x) => {
         const sourceName = x.source ? client(x.source).name : tr('Domaine', 'Domain');
         const identity = esc(x.name + ' · ' + sourceName);
         return `<form class="mapping" data-key="${esc(x.key)}" aria-label="${identity}">
           <div><b>${esc(x.name)}</b><small>${esc(sourceName)}</small></div>
           <label><span>${tr('Compte ou indexeur de référence', 'Reference account or indexer')}</span>
           <select name="link">${opt('', tr('Automatique', 'Automatic'), !o.links[x.key])}${choices
             .filter((c) => c.id !== x.key)
             .map((c) => opt(c.id, c.name, c.id === o.links[x.key]))
             .join('')}</select></label>
           ${
             x.source
               ? `<label><span>Max. / 24 h</span>
             <input name="limit" type="number" value="${esc(o.limits[x.key] || 5)}" min="1" max="10000" required></label>`
               : `<small class="no-limit">${tr('Sans objet', 'Not applicable')}</small>`
           }
           <button class="cta" aria-label="${tr('Enregistrer', 'Save')} · ${identity}">${tr('Enregistrer', 'Save')}</button></form>`;
       })
       .join('') || empty()
   }</div>`,
 )}
 ${panel(
   tr('Rétention, comparaison et alertes', 'Retention, comparison and alerts'),
   `<form id="options" class="stack"><div class="cards">${Object.entries({
     raw: tr('Événements (jours)', 'Events (days)'),
     summary: tr('Agrégats (jours)', 'Aggregates (days)'),
     gap: tr('Entre comparaisons (min)', 'Comparison interval (min)'),
     threshold: tr('Similarité minimale des titres (%)', 'Minimum title similarity (%)'),
     tolerance: tr('Écart de taille (%)', 'Size tolerance (%)'),
     latency: tr('Latence (ms)', 'Latency (ms)'),
     errors: tr('Erreurs (%)', 'Errors (%)'),
     burst: tr('Appels par application / h', 'Calls per app / h'),
   })
     .map(([k, v]) => field(k, v, o[k], 'number', 'required'))
     .join('')}</div>
 <p>${tr(
   'Pour rapprocher deux titres, le comparateur compte les mots distincts qu’ils ont en commun. Avec 9 mots communs sur 10 au total, la similarité est de 90 %. Plus le seuil est élevé, plus les titres doivent se ressembler.',
   'The comparator counts distinct words shared by two titles. If they share 9 out of 10 distinct words in total, their similarity is 90%. A higher threshold requires a closer match.',
 )}</p>
 <div class="row">${check('alerts', tr('Alertes locales', 'Local alerts'), o.alerts)}${check('notify', tr('Notifier les canaux actifs', 'Notify enabled channels'), o.notify)}${submit()}</div></form>`,
 )}`;
  }
  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target,
      f = new FormData(form),
      b = Object.fromEntries(f);
    try {
      if (form.id === 'dates') {
        const from = Date.parse(b.from),
          to = Date.parse(b.to) + day;
        if (!(to > from && to - from <= 366 * day && to <= Date.now() + day))
          throw Error(tr('Dates invalides', 'Invalid dates'));
        range = { from, to };
        offset = 0;
      } else if (form.id === 'compare') {
        const v = await api('compare', { ...b, keys: f.getAll('keys') });
        run = v.id;
        return load(v.cached ? 'Cache · 6 h' : '');
      } else if (form.id === 'source-form') {
        await api('source', {
          ...b,
          id: edit,
          type: client(edit)?.type || (b.type === 'hydranos' ? 'qbit' : b.type),
          enabled: f.has('enabled'),
          clearSession: f.has('clearSession'),
        });
        edit = '';
      } else if (form.id === 'options')
        await api('options', { ...b, alerts: f.has('alerts'), notify: f.has('notify') });
      else await api('options', { ...b, key: form.dataset.key });
      await load(tr('Enregistré', 'Saved'));
    } catch (err) {
      feedback(err.message);
    }
  });
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    const a = b.dataset.action,
      v = b.dataset.value;
    try {
      if (a === 'hook' || a === 'revoke') {
        const c = client(v);
        if (
          c.hook &&
          !confirm(
            tr(
              'Le jeton actuel cessera de fonctionner. Continuer ?',
              'The current token will stop working. Continue?',
            ),
          )
        )
          return;
        b.disabled = true;
        const { token } = await api('hook', { id: v, revoke: a === 'revoke' });
        c.hook = !!token;
        if (!token) return load();
        const box = b.closest('section').querySelector('output');
        box.textContent =
          tr('À copier maintenant, affiché une seule fois · ', 'Copy now, shown only once · ') +
          'Bearer ' +
          token;
        b.textContent = tr('Masquer', 'Hide');
        b.dataset.action = 'hideToken';
        b.disabled = false;
        return;
      }
      if (a === 'hideToken') return draw();
      if (a === 'custom') {
        $('#dates').hidden = !$('#dates').hidden;
        return;
      }
      if (a === 'refresh') return load();
      if (a === 'period') {
        days = +v;
        offset = 0;
        range = null;
        return load();
      }
      if (a === 'zoom') {
        range = { from: +v, to: +v + (data.to - data.from <= 2 * day ? hour : day) };
        offset = 0;
        return load();
      }
      if (a === 'tab') {
        clearTimeout(timer);
        tab = +v;
        detail = '';
        source = '';
        selectedApp = '';
        if (tab === 4 || tab === 5) return load();
      }
      if (a === 'detail') {
        detail = data.catalog.find((x) => x.key === v)?.link || v;
        tab = 1;
        source = '';
      }
      if (a === 'app') {
        selectedApp = v;
        tab = 2;
      }
      if (a === 'sort') {
        dir = sort === v ? -dir : -1;
        sort = v;
        $('#idx-table').innerHTML = idxTable();
        return;
      }
      if (a === 'import') {
        const imported = await api('import', { id: v });
        edit = imported.id;
        return load(tr('Collecteur importé. Testez-le puis activez la collecte.', 'Collector imported. Test it, then enable collection.'));
      }
      if (a === 'remove') {
        const choice = await confirmRemoval(client(v));
        if (!choice) return;
        b.disabled = true;
        await api('remove', { id: v, confirm: true, erase: choice.erase });
        if (edit === v) edit = '';
        if (source === v) source = '';
        return load(tr('Collecteur supprimé', 'Collector deleted'));
      }
      if (a === 'edit') edit = v;
      if (a === 'page') {
        offset = +v;
        return load();
      }
      if (a === 'run') run = v;
      if (['json', 'csv'].includes(a)) return download(v, a);
      if (['test', 'poll', 'cancel'].includes(a)) {
        b.disabled = true;
        feedback(tr('En cours…', 'Working…'));
        const r = await api(a, { id: v });
        const prefix = a === 'test' ? tr('Test sans enregistrement · ', 'Test only, no data saved · ') : '';
        if (client(v)?.type === 'autobrr')
          return load(prefix + tr('Réseaux IRC', 'IRC networks') + ' · ' + num(r.count) +
            (r.partial ? tr(' · Relevé partiel. Vérifiez les droits releases:read et feeds:read.', ' · Partial snapshot. Check releases:read and feeds:read.') : ' · OK'));
        return load(
          prefix + (r.partial
            ? tr(
                'Relevé partiel, vérifiez la session ou la disponibilité des statistiques.',
                'Partial snapshot, check session or statistics availability.',
              )
            : 'OK · ' + (r.version || '') + ' ' + num(r.count)),
        );
      }
      draw();
      if (a === 'edit') $('#source-form').scrollIntoView({ block: 'center' });
    } catch (err) {
      b.disabled = false;
      if (a === 'poll') return load(err.message);
      feedback(err.message);
    }
  });
  root.addEventListener('input', (e) => {
    if (e.target.id === 'term') {
      term = e.target.value;
      $('#idx-table').innerHTML = idxTable();
    }
  });
  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'protocol') {
      protocol = el.value;
      $('#idx-table').innerHTML = idxTable();
    }
    if (el.dataset.col) {
      el.checked ? hidden.delete(el.dataset.col) : hidden.add(el.dataset.col);
      localStorage.setItem('obs.columns', JSON.stringify([...hidden]));
      $('#idx-table').innerHTML = idxTable();
    }
    if (el.id === 'axis') {
      axis = el.value;
      draw();
    }
    if (el.id === 'source') {
      source = el.value;
      draw();
    }
    if (el.id === 'filter') {
      filter = el.value;
      offset = 0;
      load();
    }
    if (el.name === 'type' || el.name === 'authMode') {
      const fields = $('#source-form').elements;
      fields.secret.value = '';
      if (el.name === 'type') fields.authMode.value = 'webui';
      else sourceFields(fields.type.value);
    }
    if (el.name === 'type') {
      $('#source-form').elements.minutes.value = {
        jackett: 60,
        prowlarr: 5,
        autobrr: 5,
        qbit: 10,
        hydranos: 10,
        sab: 5,
        qui: 15,
        'cross-seed': 15,
        enhanced: 15,
      }[el.value];
      sourceFields(el.value);
    }
  });
  for (const event of ['mouseover', 'focusin'])
    root.addEventListener(event, (e) => {
      const b = e.target.closest('.chart button');
      if (b) $('#plot-label').textContent = b.title;
    });
  let accountId;
  window.tdObserve = {
    selectPanel(panel) { tab = panel === "compare" ? 4 : 6; },
    open: load,
    async account(id) {
      const box = document.querySelector('#obs-account');
      if (!box || !id) return;
      accountId = id;
      box.textContent = '';
      try {
        const to = Math.floor(Date.now() / day) * day + day;
        const d = await api('report', { from: to - 30 * day, to });
        if (accountId !== id) return;
        const rows = d.rows.filter((x) => x.link === id && x.at >= d.from);
        const local = d.clients.flatMap((c) => c.live).filter((x) => x.link === id);
        if (rows.length || local.length)
          box.innerHTML = `<h3>${tr('Mesures locales · 30 jours', 'Local observations · 30 days')}</h3>${kpis(rows, ['calls', 'grabs', 'done', 'down', 'up', 'latency'], [], true)}${kpis(local, ['seed', 'storage'], [], true)}<p>${[...new Set(rows.filter((r) => r.calls > 0).map((r) => appLabel(app(r))))].map(esc).join(' · ')}</p><a href="#/observe" id="obs-account-link">${tabs()[1]} ↗</a>`;
        const anchor = box.querySelector('a');
        if (anchor)
          anchor.onclick = () => {
            detail = id;
            tab = 1;
            source = '';
          };
      } catch {}
    },
  };
})();
