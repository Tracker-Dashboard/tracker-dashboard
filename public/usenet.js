(() => {
  const root = document.querySelector('#usenet');
  const tr = (a, b) => (tdLocale().startsWith('en') ? b : a);
  const escape = (x) =>
    String(x ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const n = (x, s = '') => (x == null ? '–' : x.toLocaleString(tdLocale(), { maximumFractionDigits: 2 }) + s);
  const date = (x) => (x ? new Date(x).toLocaleDateString(tdLocale(), { timeZone: 'UTC' }) : '–');
  const timestamp = (x) => (x ? new Date(x).toLocaleString(tdLocale()) : '–');
  const sum = (a, k) => a.reduce((v, r) => v + (r[k] || 0), 0);
  const ratio = (x, y) => (y ? n((100 * x) / y, ' %') : '–');
  let days = 30,
    version = 0;
  async function api(action, values) {
    const res = await fetch('/api/observe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TD-Observe': '1' },
      body: JSON.stringify({ action, ...values }),
    });
    if (!res.ok) throw Error();
    return res.json();
  }
  function editor(row) {
    const a = row.account;
    const field = (k, label, attrs = '') =>
      `<label>${label}<input name="${k}" value="${escape(a[k])}" ${attrs}></label>`;
    return `<details><summary>${tr('Modifier mon abonnement', 'Edit subscription')}</summary>
 <form class="stack" data-key="${escape(row.key)}"><div class="fields">
 ${field('plan', tr('Formule', 'Plan'), 'maxlength="32" placeholder="Free, VIP, Lifetime"')}
 ${field('expires', tr('Échéance', 'Expiry'), 'type="date"')}
 ${field('annual', tr('Prix annuel (€)', 'Annual price (€)'), 'type="number" step="0.01" min="0" max="100000"')}
 <label>${tr('Période des quotas', 'Quota window')}<select name="hours"><option value="">Auto</option>${[1, 24].map((h) => `<option value="${h}" ${a.hours === h ? 'selected' : ''}>${h} h</option>`).join('')}</select></label>
 ${field('queries', tr('Limite API', 'API limit'), 'type="number" min="1"')}
 ${field('grabs', tr('Limite NZB', 'NZB limit'), 'type="number" min="1"')}</div>
 <small>${tr('Laisser vide pour utiliser les valeurs du profil local ou de Prowlarr.', 'Leave blank to use local profile or Prowlarr values.')}</small>
 <button class="cta">${tr('Enregistrer', 'Save')}</button><span role="status"></span></form></details>`;
  }
  function trend(history, from) {
    const points = new Map(history.map((r) => [r.at, r.searches]));
    const max = Math.max(1, ...points.values());
    return `<div class="trend">${Array.from({ length: days }, (_, i) => {
      const t = from + i * 86400000,
        v = points.get(t);
      return `<i class="${v ? '' : 'empty'}" style="height:${v ? Math.max(5, (100 * v) / max) : 4}%" title="${date(t)} · ${n(v)}"></i>`;
    }).join('')}</div>`;
  }
  function card(r, data) {
    const h = r.history,
      a = r.settings,
      c = r.comparison,
      alerts = [];
    const state = r.disabled
      ? tr('Désactivé', 'Disabled')
      : r.stale
        ? tr('Collecte à vérifier', 'Check collector')
        : r.until
          ? tr('Suspendu jusqu’au ', 'Suspended until ') + timestamp(r.until)
          : tr('Sans blocage', 'No block');
    if (r.prolonged && !r.stale)
      alerts.push(tr('Suspension depuis au moins une heure', 'Suspended for at least one hour'));
    if (a.expires) {
      const left = Math.round(
        (Date.parse(a.expires) - Math.floor(data.now / 86400000) * 86400000) / 86400000,
      );
      if (left <= 14)
        alerts.push(
          left < 0
            ? tr('Abonnement expiré', 'Subscription expired')
            : tr('Échéance proche', 'Expiry approaching'),
        );
    }
    if (r.queryLeft != null && r.queryLeft <= r.queries * 0.1)
      alerts.push(tr('Quota API faible', 'Low API quota'));
    if (r.grabLeft != null && r.grabLeft <= r.grabs * 0.1)
      alerts.push(tr('Quota NZB faible', 'Low NZB quota'));
    const stat = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
    const count = (k) => n(h.length ? sum(h, k) : null);
    const quota = (v, m) => (m ? n(v) + ' / ' + n(m) : '–');
    return `<article class="panel stack">
 <div class="between"><div class="identity">${r.logo ? `<img class="badge" alt="" src="data:image/png;base64,${r.logo}">` : `<span class="badge">${escape(r.monogram)}</span>`}
 <div><h3>${escape(r.name)}</h3><small>${escape(r.collector)}${r.local ? ' · ' + tr('Profil local', 'Local profile') : ''}</small></div></div>
 <span class="${r.stale || r.disabled || r.until ? 'warn' : 'good'}">${state}</span></div>
 ${alerts.length ? `<strong class="warn">${alerts.join(' · ')}</strong>` : ''}
 <div><div class="between"><small>${tr('Recherches par jour', 'Daily searches')}</small><small>${date(data.from)} - ${date(data.now)}</small></div>${trend(h, data.from)}</div>
 <dl>
 ${stat(tr('Appels / recherches', 'Calls / searches'), count('calls') + ' / ' + count('searches'))}
 ${stat(tr('Avec résultats', 'With results'), ratio(r.positive, r.measured))}
 ${stat(tr('Résultats', 'Results'), n(r.hits))}
 ${stat(tr('Recherches mesurées', 'Measured searches'), n(r.measured))}
 ${stat(tr('Latence moyenne', 'Mean latency'), sum(h, 'timed') ? n(sum(h, 'ms') / sum(h, 'timed'), ' ms') : '–')}
 ${stat(tr('Erreurs', 'Errors'), count('errors') + ' · ' + ratio(sum(h, 'errors'), sum(h, 'calls')))}
 ${stat(tr('NZB récupérés', 'NZB grabs'), count('grabs'))}
 ${stat(tr('Terminés / probables', 'Completed / probable'), n(r.confirmed) + ' / ' + n(r.probable))}
 ${stat(tr('Exclusifs / partagés', 'Exclusive / shared'), n(c?.unique) + ' / ' + n(c?.shared))}
 ${stat(tr('Comparaisons', 'Comparisons'), n(c?.samples))}
 ${stat(tr('API restantes (est.)', 'API left (est.)') + ' · ' + r.hours + ' h', quota(r.queryLeft, r.queries))}
 ${stat(tr('NZB restants (est.)', 'NZB left (est.)') + ' · ' + r.hours + ' h', quota(r.grabLeft, r.grabs))}
 ${stat(tr('Formule', 'Plan'), escape(a.plan) || '–')}
 ${stat(tr('Échéance', 'Expiry'), date(a.expires))}
 ${stat(tr('Prix annuel', 'Annual price'), n(a.annual, ' €'))}
 ${stat(tr('Coût / terminé', 'Cost / completion'), n(r.cost, ' €'))}</dl>
 <small>${tr('Dernière collecte', 'Last collection')} · ${timestamp(r.last)}</small>${editor(r)}</article>`;
  }
  async function open() {
    const id = ++version;
    root.textContent = tr('Chargement…', 'Loading…');
    try {
      const data = await api('usenet', { days });
      if (id !== version) return;
      const rows = data.rows,
        history = rows.flatMap((r) => r.history);
      const kpi = (title, v) => `<div class="kpi"><small>${title}</small><strong>${v}</strong></div>`;
      root.innerHTML = `<div class="between"><h2>Usenet</h2><div class="row">${[7, 30, 90, 365].map((d) => `<button data-days="${d}" aria-pressed="${days === d}" class="${days === d ? 'on' : ''}">${d} ${tr('j', 'd')}</button>`).join('')}<button data-days="${days}" aria-label="${tr('Actualiser', 'Refresh')}">↻</button></div></div>
 <div class="between"><a data-panel="settings" href="#/observe">${tr('Collecteurs', 'Collectors')} ↗</a><a data-panel="compare" href="#/observe">${tr('Comparer les indexeurs', 'Compare indexers')} ↗</a></div>
 ${data.invalid ? `<span class="warn">${tr('Profils locaux invalides', 'Invalid local profiles')} · ${data.invalid}</span>` : ''}
 ${
   rows.length
     ? `<div class="metrics">
 ${kpi(tr('Indexeurs', 'Indexers'), rows.length)}
 ${kpi(tr('Recherches', 'Searches'), n(history.length ? sum(history, 'searches') : null))}
 ${kpi(tr('Avec résultats', 'With results'), ratio(sum(rows, 'positive'), sum(rows, 'measured')))}
 ${kpi(tr('NZB récupérés', 'NZB grabs'), n(history.length ? sum(history, 'grabs') : null))}
 ${kpi(tr('Terminés confirmés', 'Confirmed completions'), n(sum(rows, 'confirmed') || null))}</div>
 ${!data.sab ? `<small>${tr('Active un collecteur SABnzbd pour suivre les téléchargements terminés et leur coût.', 'Enable a SABnzbd collector to track completed downloads and their cost.')}</small>` : ''}
 <details><summary>${tr('Calculs et limites des données', 'Calculations and data limits')}</summary>
 <p>${tr('Jours UTC. Le taux porte sur les recherches réussies avec un nombre de résultats connu, hors RSS. Les quotas sont estimés selon l’historique Prowlarr. Les exclusivités sont limitées aux indexeurs Usenet des 50 dernières comparaisons réussies de la période.', 'UTC days. Hit rate uses successful searches with known result counts, excluding RSS. Quotas are estimates from Prowlarr history. Exclusives cover Usenet indexers in the latest 50 successful comparisons in this period.')}</p>
 <p>${tr('Le coût est calculé au prorata du prix annuel sur la période, uniquement pour les téléchargements SABnzbd associés par identifiant. Les correspondances par titre ou domaine sont probables. Une valeur absente reste inconnue.', 'Cost uses the prorated annual price for the selected period and SABnzbd completions matched by ID only. Title or host matches are probable. Missing values are unknown.')}</p>
 <p>${tr('Conservation en jours (détails / agrégats)', 'Retention in days (details / summaries)')} · ${data.raw} / ${data.summary}</p></details>
 <div class="cards">${rows.map((r) => card(r, data)).join('')}</div>`
     : `<p class="panel">${tr('Ajoute un collecteur Prowlarr dans Observabilité, puis lance une collecte avec tes indexeurs Usenet.', 'Add a Prowlarr collector in Observability and collect your Usenet indexers.')}</p>`
 }`;
    } catch {
      if (id === version)
        root.innerHTML = `<button data-days="${days}">${tr('Chargement impossible. Réessayer', 'Load failed. Retry')}</button>`;
    }
  }
  root.addEventListener('click', (e) => {
    const target = e.target.closest('[data-days],[data-panel]');
    if (target?.dataset.days) {
      days = Number(target.dataset.days);
      open();
    }
    if (target?.dataset.panel) window.tdObserve.selectPanel(target.dataset.panel);
  });
  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target,
      account = {};
    for (const [k, v] of new FormData(form))
      if (v.trim()) account[k] = ['plan', 'expires'].includes(k) ? v.trim() : Number(v);
    form.querySelector('button').disabled = true;
    try {
      await api('usenetAccount', { key: form.dataset.key, account });
      if (form.isConnected) await open();
    } catch {
      form.querySelector('[role=status]').textContent = tr(
        'Enregistrement impossible. Vérifie les champs.',
        'Save failed. Check the fields.',
      );
      form.querySelector('button').disabled = false;
    }
  });
  window.tdUsenet = { open };
})();
