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
  function siteName(row) {
    const name = escape(row.name);
    const host = row.websiteHost;
    if (typeof host !== 'string' || !/^([a-z0-9-]+\.)+[a-z]{2,63}$/i.test(host)) return name;
    return `<a class="nz-site" href="https://${host}/" target="_blank" rel="noopener noreferrer" title="${host}">${name}</a>`;
  }
  function profileDetails(w) {
    if (!w) return '';
    const items = [];
    const field = (label, value) => items.push(`<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`);
    for (const [key, fr, en] of [
      ['registered', 'Inscription', 'Joined'],
      ['lastLogin', 'Dernière connexion', 'Last login'],
      ['lastActive', 'Dernière activité', 'Last active'],
      ['starts', 'Début de l’abonnement', 'Subscription start'],
      ['premiumEnded', 'Fin du Premium', 'Premium ended'],
      ['lastPayment', 'Dernier paiement', 'Last payment'],
    ])
      if (w[key]) field(tr(fr, en), date(w[key]));
    for (const [key, fr, en] of [
      ['queryUsed', 'Appels API sur le profil', 'Profile API usage'],
      ['grabUsed', 'NZB sur le profil', 'Profile NZB usage'],
      ['totalGrabs', 'Total NZB du compte', 'Lifetime NZB grabs'],
      ['invites', 'Invitations restantes', 'Invites left'],
      ['comments', 'Commentaires', 'Comments'],
      ['posts', 'Messages du forum', 'Forum posts'],
      ['badges', 'Badges', 'Badges'],
      ['downloads90', 'Téléchargements sur 90 j', 'Downloads over 90 days'],
      ['successful90', 'Réussis sur 90 j', 'Successful over 90 days'],
    ])
      if (w[key] != null) field(tr(fr, en), n(w[key]));
    if (w.units) {
      const { daily, short, midnightUTC, idleDays } = w.units;
      field(tr('Unités restantes sur la journée', 'Daily units remaining'), n(daily.left));
      field(tr('Unités restantes à court terme', 'Short-term units remaining'), n(short.left));
      if (midnightUTC) field(tr('Remise à zéro quotidienne', 'Daily reset'), '00:00 UTC');
      if (idleDays) field(tr('Expiration après inactivité', 'Expires after inactivity'), n(idleDays, tr(' jours', ' days')));
    }
    if (w.active) field(tr('Compte', 'Account'), tr('Actif', 'Active'));
    if (w.retention) field(tr('Rétention', 'Retention'), n(w.retention, tr(' ans', ' years')));
    if (w.unlimited) field(tr('Plafond NZB', 'NZB limit'), tr('Illimité', 'Unlimited'));
    if (w.activity?.length) {
      field(tr('Appels API sur 30 j', 'API calls over 30 days'), n(sum(w.activity, 'api')));
      field(tr('NZB sur 30 j', 'NZB grabs over 30 days'), n(sum(w.activity, 'downloads')));
    }
    const table = (title, headers, rows) =>
      rows?.length
        ? `<details><summary>${title}</summary><div class="scroll"><table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((v) => `<td>${escape(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`
        : '';
    const history =
      table(
        tr('Activité du site', 'Site activity'),
        ['Date', 'API', 'NZB'],
        w.activity?.map((x) => [date(x.day), n(x.api), n(x.downloads)]),
      ) +
      table(
        tr('Paiements', 'Payments'),
        ['Date', tr('Montant', 'Amount')],
        w.payments?.map((x) => [date(x.day), n(x.amount, ' ' + x.currency)]),
      ) +
      table(
        tr('Historique des téléchargements', 'Download history'),
        ['Date'],
        w.downloadDates?.map((x) => [date(x)]),
      );
    if (!items.length && !history) return '';
    return `<details class="nzb-profile"><summary>${tr('Détails du compte', 'Account details')}</summary><dl>${items.join('')}</dl>${history}</details>`;
  }
  // The profile is read after the Newznab request and can include that request.
  // Select a whole reading per quota so limits and balances never come from different sources.
  function siteQuota(sync, kind) {
    const { web, api } = sync ?? {};
    const calls = kind === 'api';
    const complete = (s) => calls
      ? s?.queries > 0 && s.queryLeft != null
      : s?.unlimited || (s?.grabs > 0 && s.grabLeft != null);
    const source = complete(web) || !complete(api) ? web : api;
    return { source, origin: source === web ? tr('Profil', 'Profile') : 'API' };
  }
  function bridgePanel(r) {
    if (!r.sync?.bridge || !r.sync.configured) return '';
    return `<details data-bridge-panel><summary>${tr('Passerelle Newznab', 'Newznab bridge')}</summary>
      <form class="stack" autocomplete="off" data-bridge="${escape(r.sync.bridge)}" data-key="${escape(r.key)}">
        <small>${tr('Utilise ta session et le proxy global. Active la synchronisation quotidienne avant la passerelle.', 'Uses your session and global proxy. Enable daily sync before the bridge.')}</small>
        <small>${tr('Une recherche distante par heure, cache partagé pendant 24 h. Le premier test sans cache recherche "ubuntu". Entretien après 25 jours sans recherche.', 'One remote search per hour, shared 24-hour cache. The first uncached test searches for "ubuntu". Keepalive after 25 idle days.')}</small>
        <label>${tr('Origine accessible aux clients (sans chemin)', 'Origin reachable by clients (no path)')}<input type="url" name="origin" disabled required></label>
        <label>${tr('Clé RSS personnelle', 'Personal RSS key')}<input name="feed" disabled type="password" minlength="6" maxlength="128" autocomplete="new-password"></label>
        <small data-next></small>
        <div class="row"><button name="save" class="cta" disabled>${tr('Activer', 'Enable')}</button>
          <button name="show" formnovalidate hidden>${tr('Afficher les clés', 'Show keys')}</button>
          <button name="rotate" hidden>${tr('Renouveler les clés', 'Rotate keys')}</button>
          <button name="disable" formnovalidate hidden>${tr('Désactiver', 'Disable')}</button></div>
        <div data-output hidden>
          <label>${tr('URL de base Newznab', 'Newznab base URL')}<input readonly name="base"></label>
          <small>${tr('Chemin API /api · Catégorie 8000 · Utilise la même URL dans Remix directement.', 'API path /api · Category 8000 · Use the same URL directly in Remix.')}</small>
          <div data-secrets hidden>
            <label>${tr('Clé Prowlarr', 'Prowlarr key')}<input name="prowlarr" readonly></label>
            <label>${tr('Clé Remix', 'Remix key')}<input name="remix" readonly></label>
          </div>
        </div>
        <small role="status"></small>
      </form></details>`;
  }
  async function bridgeRequest(form, operation) {
    if (form.dataset.busy) return;
    const field = name => form.elements.namedItem(name);
    const feedback = form.querySelector('[role=status]');
    if (['rotate', 'disable'].includes(operation) &&
        !confirm(tr('Les clés et les liens actuels cesseront de fonctionner. Continuer ?', 'Current keys and links will stop working. Continue?'))) return;
    form.dataset.busy = '1';
    feedback.textContent = tr('Chargement…', 'Loading…');
    field('prowlarr').value = field('remix').value = '';
    form.querySelector('[data-secrets]').hidden = true;
    try {
      const body = { key: form.dataset.key, provider: form.dataset.bridge, operation };
      if (operation === 'save' || operation === 'rotate') {
        body.origin = field('origin').value.trim();
        body.feed = field('feed').value.trim();
      }
      const result = await api('usenetBridge', body);
      if (!form.isConnected) return;
      const enabled = !!result.enabled;
      field('feed').value = '';
      field('feed').required = !enabled;
      field('feed').placeholder = enabled ? tr('Vide pour conserver la clé', 'Leave blank to keep key') : '';
      field('origin').value = result.origin || location.origin;
      field('base').value = result.url || '';
      field('save').disabled = !!result.occupied || !!result.paused;
      field("feed").disabled = field("origin").disabled = field("save").disabled;
      field('save').textContent = enabled ? tr('Enregistrer', 'Save') : tr('Activer', 'Enable');
      for (const name of ['show', 'rotate', 'disable']) field(name).hidden = !enabled;
      field('show').disabled = field('rotate').disabled = !!result.paused;
      form.querySelector('[data-output]').hidden = !enabled;
      form.querySelector('[data-next]').textContent = result.next > Date.now()
        ? tr('Prochaine recherche distante à partir du ', 'Next remote search from ') + timestamp(result.next)
        : tr('Recherche distante disponible selon le quota RSS du site.', 'Remote search subject to site RSS quota.');
      if (result.prowlarr && result.remix && form.closest('details').open) {
        field('prowlarr').value = result.prowlarr;
        field('remix').value = result.remix;
        form.querySelector('[data-secrets]').hidden = false;
      }
      feedback.textContent = result.occupied ? tr('Une autre fiche utilise déjà cette passerelle.', 'Another account already uses this bridge.')
        : result.paused ? tr('Vérifie la session et la synchronisation quotidienne.', 'Check session and daily sync.')
        : enabled ? tr('Passerelle active. Garde ces clés privées.', 'Bridge active. Keep these keys private.')
        : tr('Passerelle désactivée.', 'Bridge disabled.');
    } catch {
      feedback.textContent = tr('Vérifie la session, l’adresse et la clé RSS.', 'Check session, address and RSS key.');
    } finally { delete form.dataset.busy; }
  }
  root.addEventListener('toggle', e => {
    if (!e.target.matches('[data-bridge-panel]')) return;
    const form = e.target.querySelector('form');
    if (e.target.open) return bridgeRequest(form, 'status');
    for (const key of ['feed', 'prowlarr', 'remix']) form.elements.namedItem(key).value = '';
    form.querySelector('[data-secrets]').hidden = true;
  }, true);
  function connection(r) {
    const s = r.sync;
    if (!s) return '';
    const button = (action, label) =>
      `<button type="button" data-auto="${!s.auto}" data-sync="${action}" data-key="${escape(r.key)}">${label}</button>`;
    const { source: calls, origin: callsOrigin } = siteQuota(s, 'api');
    const { source: nzb, origin: nzbOrigin } = siteQuota(s, 'nzb');
    const issue = {
      verification: tr('Vérification manuelle demandée.', 'Manual verification required.'),
      throttle: tr('Limite de requêtes atteinte.', 'Request limit reached.'),
      unavailable: tr('Page de profil indisponible.', 'Profile page unavailable.'),
      unrecognized: tr('Page de profil non reconnue.', 'Unrecognized profile page.'),
    }[s.profileIssue];
    const quota = (v, m) => (m ? n(v) + ' / ' + n(m) : '–');
    const field = (k, label, type = 'password') =>
      `<label>${label}<input name="${k}" type="${type}" autocomplete="${type === 'password' ? 'new-password' : 'off'}"></label>`;
    return `<div class="stack">
    ${s.at ? `<small>${escape(s.host)} · ${timestamp(s.at)} · ${s.auto ? tr('Chaque jour', 'Daily') : tr('Manuel', 'Manual')}</small>` : ''}
    ${s.failedAt ? `<small class="warn">${tr('Échec de la collecte', 'Sync failed')} · ${timestamp(s.failedAt)}${s.at ? tr(' · Dernier relevé conservé', ' · Last reading retained') : ''}</small>` : ''}
    ${s.apiError ? `<strong class="warn">${s.accessOnly ? tr('Accès API à vérifier', 'Check API access') : tr('API indisponible ou compteurs absents', 'API unavailable or counters missing')}</strong>` : ''}
    ${s.webError ? `<strong class="warn">${tr('Connexion à vérifier. Contrôle le proxy et la session.', 'Check login, proxy and session.')}</strong>` : ''}
    ${!s.apiError && s.api?.verified ? `<small class="good">${tr('Accès API vérifié', 'API access verified')}</small>` : ''}
    ${!s.webError && (s.web || s.readings) ? `<small class="good">${tr('Session vérifiée', 'Session verified')}</small>` : ''}
    ${
      r.quotas !== false && (calls?.queries || nzb?.grabs || nzb?.unlimited)
        ? `<dl>${calls?.queries ? `<div><dt>${tr('Appels restants', 'Calls left')} (${callsOrigin})</dt><dd>${quota(calls.queryLeft, calls.queries)}</dd></div>` : ''}
    ${nzb?.grabs || nzb?.unlimited ? `<div><dt>${tr('NZB restants', 'NZB left')} (${nzbOrigin})</dt><dd>${nzb.unlimited ? tr('Illimité', 'Unlimited') : quota(nzb.grabLeft, nzb.grabs)}</dd></div>` : ''}</dl>`
        : ''
    }
    ${s.partial ? `<small class="warn">${tr('Profil incomplet.', 'Incomplete profile.')} ${escape(issue)}${Number.isInteger(s.profileStatus) ? ' (HTTP ' + s.profileStatus + ')' : ''}</small>` : ''}
    ${s.web && !Object.keys(s.web).length ? `<small>${tr('Aucune donnée de profil reconnue.', 'No profile data recognized.')}</small>` : ''}
    ${profileDetails(s.web)}
    ${s.configured ? `<div class="row">${button('usenetSync', tr('Synchroniser', 'Sync'))}${s.apiError || s.webError ? '' : button('usenetSchedule', s.auto ? tr('Suspendre', 'Pause') : tr('Activer chaque jour', 'Enable daily sync'))}${button('usenetForget', tr('Effacer les accès', 'Clear credentials'))}</div>` : ''}
    <details><summary>${tr('Connexion et synchronisation', 'Login and sync')} · ${escape(s.host)}</summary>
    <form class="stack" autocomplete="off" data-host="${escape(s.target ?? s.host)}" data-key="${escape(r.key)}">
    ${s.sessionOnly ? `<small>${tr('Proxy obligatoire. Valide la vérification manuelle de Triboo puis renseigne uniquement PHPSESSID=…', 'Proxy required. Complete the manual Triboo check then enter only PHPSESSID=…')}</small>` : `<small>${tr('Proxy global obligatoire pour la connexion et les appels API.', 'Global proxy required for login and API requests.')}</small>`}
    ${s.nzbking ? `<small>${tr('Identifiant et mot de passe ou cookie __Host-nzbking. Le cookie seul remplace les identifiants. Les unités pondérées du compte sont distinctes des jetons RSS.', 'Use credentials or the __Host-nzbking cookie. Saving a cookie replaces the credentials. Weighted account units are separate from RSS tokens.')}</small>` : ''}
    ${s.json ? `<small>${tr('API JSON uniquement. Une requête par relevé, sans navigateur. Saisis la valeur du cookie de session.', 'JSON API only. One request per reading, no browser. Enter the session cookie value.')}</small>` : ''}
    ${s.apiSupported ? `${field('apiKey', s.apiKeySaved ? tr('Remplacer la clé API', 'Replace API key') : tr('Clé API', 'API key'))}
    ${s.apiKeySaved ? `<small class="good" data-api-saved>${tr('Clé API enregistrée. Laisse ce champ vide pour la conserver.', 'API key saved. Leave this field blank to keep it.')}</small>` : ''}
    <small>${s.accessOnly ? tr('Une recherche Newznab par test ou synchronisation. Seul l’accès API est vérifié.', 'One Newznab search per test or sync. Only API access is checked.') : tr('Tester une clé API consomme une recherche.', 'Testing an API key uses one search.')}</small>` : ''}
    ${s.form ? `<small>${tr('Les identifiants permettent une reconnexion automatique si la session expire.', 'Credentials allow automatic login when the session expires.')}</small><div class="fields">${field('username', s.emailLogin ? tr('Adresse e-mail', 'Email address') : tr('Identifiant', 'Username'), s.emailLogin ? 'email' : 'text')}${field('password', tr('Mot de passe', 'Password'))}</div>` : ''}
    ${s.apiOnly ? '' : field('cookie', s.rendered || s.json ? tr('Valeur du cookie de session', 'Session cookie value') : tr('Cookie de session', 'Session cookie'))}
    <label class="row"><input type="checkbox" name="auto" ${s.auto ? 'checked' : ''}>${tr('Synchroniser chaque jour. Arrêt en cas d’échec.', 'Sync daily. Stop on failure.')}</label>
    ${s.nzbking ? '' : `<small>${tr('Seuls les accès saisis sont testés. Les autres sont conservés.', 'Only the credentials you enter are tested. Other credentials are kept.')}</small>`}
    <div class="row nz-connection-actions">
      <button type="submit" data-test-login>${tr('Tester la connexion', 'Test connection')}</button>
      <button type="submit" class="cta" data-save-login disabled>${tr('Enregistrer', 'Save')}</button>
    </div>
    <small role="status"></small></form>
    </details><span role="status"></span></div>`;
  }
  function editor(row) {
    const a = row.account;
    const field = (k, label, attrs = '') =>
      `<label>${label}<input name="${k}" value="${escape(a[k])}" ${attrs}></label>`;
    return `<details data-editor><summary>${tr('Modifier mon abonnement', 'Edit subscription')}</summary>
 <form class="stack" data-key="${escape(row.key)}"><div class="fields">
 ${field('plan', tr('Formule', 'Plan'), 'maxlength="32" placeholder="Free, VIP, Lifetime"')}
 ${field('expires', tr('Échéance', 'Expiry'), 'type="date"')}
 ${field('annual', tr('Prix annuel (€)', 'Annual price (€)'), 'type="number" step="0.01" min="0" max="100000"')}
 ${
   row.quotas === false
     ? ''
     : `<label>${tr('Période des quotas', 'Quota window')}<select name="hours"><option value="">Auto</option>${[1, 24].map((h) => `<option value="${h}" ${a.hours === h ? 'selected' : ''}>${h} h</option>`).join('')}</select></label>
 ${field('queries', tr('Limite API', 'API limit'), 'type="number" min="1"')}
 ${field('grabs', tr('Limite NZB', 'NZB limit'), 'type="number" min="1"')}`
 }</div>
 <small>${tr('Laisser vide pour utiliser les valeurs du profil local ou de Prowlarr.', 'Leave blank to use local profile or Prowlarr values.')}</small>
 <button class="cta">${tr('Enregistrer', 'Save')}</button><span role="status"></span></form></details>`;
  }
  function trend(history, from) {
    const points = new Map(history.map((r) => [r.at, r.searches]));
    const max = Math.max(1, ...points.values());
    return `<span class="nzb-trend">${Array.from({ length: days }, (_, i) => {
      const t = from + i * 86400000,
        v = points.get(t);
      return `<i class="${v ? '' : 'nzb-empty'}" style="height:${v ? Math.max(5, (100 * v) / max) : 4}%" title="${date(t)} · ${n(v)}"></i>`;
    }).join('')}</span>`;
  }
  function snapshotFields(fields) {
    const notes = fields.filter(f => f.warning && Number.isSafeInteger(f.spanDays)).map(f =>
      `<p class="warn">${escape(f.label)} · ${tr(
        `Les dates couvrent ${n(f.spanDays)} jours, au-delà de la durée annoncée. Les dates du site sont conservées.`,
        `The dates span ${n(f.spanDays)} days, exceeding the stated duration. Dates are shown as reported by the site.`,
      )}</p>`
    );
    const rows = fields.map(f => `<div><dt>${escape(f.label)}</dt><dd class="${f.warning ? 'warn' : ''}">${escape(f.value)}</dd></div>`);
    return notes.join('') + '<dl>' + rows.join('') + '</dl>';
  }
  function card(r, data) {
    const h = r.history,
      a = r.settings,
      c = r.comparison,
      alerts = [];
    const state =
      r.sync?.webError || r.sync?.apiError
        ? tr('À vérifier', 'Check')
        : r.standalone
          ? synced(r)
            ? tr('Compte synchronisé', 'Account synced')
            : tr('À configurer', 'Setup required')
          : r.disabled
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
    const calls = consumption(r, 'api');
    const nzb = consumption(r, 'nzb');
    if (r.sync?.web?.units) {
      const { daily, short, idleDays } = r.sync.web.units;
      if (!daily.left || !short.left) alerts.push(tr('Unités épuisées', 'No units left'));
      if (idleDays && Date.now() - r.sync.at >= (idleDays - 5) * 86400000)
        alerts.push(tr('Vérifie ton compte pour éviter une expiration par inactivité.', 'Check your account to avoid expiry due to inactivity.'));
    } else if (calls?.pct >= 90) alerts.push(tr('Quota API faible', 'Low API quota'));
    if (!r.sync?.web?.units && nzb?.pct >= 90) alerts.push(tr('Quota NZB faible', 'Low NZB quota'));
    const meters = meter(calls) + meter(nzb);
    const stat = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
    const count = (k) => n(h.length ? sum(h, k) : null);
    const quota = (v, m) => (m ? n(v) + ' / ' + n(m) : '–');
    return `<article class="panel stack">
 <div class="between"><div class="identity">${icon(r) ? `<img class="badge" alt="" src="${icon(r)}">` : `<span class="badge" data-monogram="${escape(r.key)}">${escape(r.monogram)}</span>`}
 <div><h3>${siteName(r)}</h3><small>${escape(r.collector)}${r.local ? ' · ' + tr('Profil local', 'Local profile') : ''}</small></div></div>
 <span class="${health(r) ? 'warn' : 'good'}">${state}</span></div>
 ${credits(r) ? `<strong>${escape(credits(r))}</strong>` : ''}
 ${alerts.length ? `<strong class="warn">${alerts.join(' · ')}</strong>` : ''}
 ${meters ? `<div class="nz-pair">${meters}</div>` : ''}
 ${r.standalone ? '' : `<div><div class="between"><small>${tr('Recherches par jour', 'Daily searches')}</small><small>${date(data.from)} - ${date(data.now)}</small></div>${trend(h, data.from)}</div>`}
 <dl>
 ${
   r.standalone
     ? ''
     : `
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
 ${
   r.quotas === false
     ? ''
     : `${stat(tr('API restantes (est.)', 'API left (est.)') + ' · ' + r.hours + ' h', quota(r.queryLeft, r.queries))}
 ${stat(tr('NZB restants (est.)', 'NZB left (est.)') + ' · ' + r.hours + ' h', quota(r.grabLeft, r.grabs))}`
 }
 `
 }
 ${stat(tr('Formule', 'Plan'), escape(a.plan) || '–')}
 ${stat(tr('Échéance', 'Expiry'), r.sync?.web?.lifetime && !a.expires ? tr('À vie', 'Lifetime') : date(a.expires))}
 ${stat(tr('Prix annuel', 'Annual price'), n(a.annual, ' €'))}
 ${stat(tr('Coût / terminé', 'Cost / completion'), n(r.cost, ' €'))}</dl>
 ${r.standalone ? '' : `<small>${tr('Dernière collecte', 'Last collection')} · ${timestamp(r.last)}</small>`}
 ${r.snapshot ? `<details class="nz-local"><summary>${r.sync?.readings ? tr('Relevé automatique', 'Automatic reading') : tr('Relevé local', 'Local snapshot')} · ${timestamp(r.snapshot.at)}</summary>${snapshotFields(r.snapshot.fields)}</details>` : ''}
 ${connection(r)}${bridgePanel(r)}${editor(r)}</article>`;
  }
  let mode,
    dataSet,
    selected,
    sortKey = 'name',
    direction = 1,
    filter = '';
  const pref = (key) => 'usenet-' + key;
  const getMode = () =>
    ['rows', 'compact'].includes(readViewPreference(pref('view')))
      ? readViewPreference(pref('view'))
      : 'cards';
  function formats() {
    return [
      ['cards', tr('Cartes', 'Cards')],
      ['rows', tr('Lignes', 'Rows')],
      ['compact', tr('Compactes', 'Compact')],
    ];
  }
  function metric(r, k) {
    if (k === 'name') return r.name;
    if (k === 'plan') return r.settings.plan || credits(r) || null;
    if (k === 'hit') return r.measured ? r.positive / r.measured : null;
    if (k === 'ms') return sum(r.history, 'timed') ? sum(r.history, 'ms') / sum(r.history, 'timed') : null;
    if (k === 'expiry') return r.settings.expires;
    if (k === 'api' || k === 'nzb') return consumption(r, k)?.used;
    if (k === 'last') return lastReading(r) ? new Date(lastReading(r)).getTime() : null;
    return r.history.length ? sum(r.history, k) : null;
  }
  function synced(r) {
    return r.sync?.web || r.sync?.api || r.sync?.readings;
  }
  function needsSetup(r) {
    return r.standalone && !r.sync?.configured && !synced(r);
  }
  function health(r) {
    if (needsSetup(r)) return tr('À configurer', 'Setup required');
    if (r.disabled) return tr('Désactivé', 'Disabled');
    if (r.until) return tr('Suspendu', 'Suspended');
    if (r.sync?.webError || r.sync?.apiError || (r.standalone && !synced(r)))
      return tr('À vérifier', 'Check');
    if (r.sync?.partial) return tr('Profil partiel', 'Partial profile');
    return '';
  }
  function fillIcons(area, data) {
    if (!data.rows.some((r) => !icon(r))) return;
    api('usenetIcons', { force: false })
      .then(({ icons }) => {
        if (!icons) return;
        const images = new Map(icons.map((x) => [x.key, x.icon]));
        for (const row of data.rows) if (!icon(row)) row.icon = images.get(row.key);
        if (data !== (area === root ? dataSet : mixedData)) return;
        for (const el of area.querySelectorAll('[data-monogram]')) {
          const src = images.get(el.dataset.monogram);
          if (!src) continue;
          const image = new Image();
          image.alt = '';
          image.className = el.classList.contains('badge') ? 'badge' : 'tracker-logo';
          image.src = src;
          el.replaceWith(image);
        }
      })
      .catch(() => {});
  }
  function icon(r) {
    return r.logo ? 'data:image/png;base64,' + escape(r.logo) : escape(r.icon);
  }
  function logo(r) {
    return icon(r)
      ? `<img class="tracker-logo" alt="" src="${icon(r)}">`
      : `<span class="nz-mono" data-monogram="${escape(r.key)}" aria-hidden="true">${escape(r.monogram)}</span>`;
  }
  // Keep the numerator and denominator from one reading, including when a web and API poll differ.
  function consumption(r, kind) {
    const api = kind === 'api';
    if (r.sync?.web?.units) {
      const { used, max, left } = api ? r.sync.web.units.daily : r.sync.web.units.short;
      const label = api ? tr('Unités / jour', 'Daily units') : tr('Court terme', 'Short term');
      const text = n(used) + ' / ' + n(max);
      return { label, text, title: label + ' · ' + n(left, tr(' unités restantes', ' units left')),
        weighted: true, pct: Math.min(100, 100 * used / max) };
    }
    const [usedKey, maxKey, leftKey] = api
      ? ['queryUsed', 'queries', 'queryLeft']
      : ['grabUsed', 'grabs', 'grabLeft'];
    const label = api ? 'API' : 'NZB';
    const sources = [[r.counters, tr('Relevé local', 'Local reading')]];
    if (r.quotas !== false) {
      const { source, origin } = siteQuota(r.sync, kind);
      sources.push([source, origin]);
      if (!r.disabled && !r.stale && !r.standalone) sources.push([r, 'Prowlarr']);
    }
    for (const [source, origin] of sources) {
      if (!source) continue;
      const unlimited = !api && source.unlimited;
      const limit = !unlimited && source[maxKey] > 0 ? source[maxKey] : null;
      const used = source[usedKey] ?? (limit && source[leftKey] != null ? Math.max(0, limit - source[leftKey]) : null);
      if (used == null && !unlimited) continue;
      const estimated = source === r;
      const period = source === r.counters && source.periodDays
        ? n(source.periodDays, tr(' j', ' d'))
        : estimated ? n(r.hours, ' h') : '';
      const pct = limit ? Math.min(100, (100 * used) / limit) : null;
      const text = (estimated ? '≈ ' : '') + n(used) + (unlimited ? ' / ∞' : limit ? ' / ' + n(limit) : '');
      const title = [origin, label, text, period, estimated ? tr('Estimation', 'Estimate') : '',
        unlimited ? tr('Illimité', 'Unlimited') : '', pct == null ? '' : n(pct, ' %')].filter(Boolean).join(' · ');
      return { label, text, title, period, used, pct };
    }
  }
  function meter(q, card = false) {
    if (!q) return '';
    const tone = q.pct >= 90 ? 'high' : q.pct >= 75 ? 'medium' : 'normal';
    const bar = q.pct == null ? '' :
      `<span class="nz-track" aria-hidden="true"><span class="nz-fill ${tone}${q.pct > 0 ? ' nz-nonzero' : ''}" style="width:${q.pct}%"></span></span>`;
    const title = q.label === 'API' ? tr('Appels API', 'API calls') : tr('NZB utilisés', 'NZB used');
    const label = (card && !q.weighted ? title : q.label) + (q.period ? ' · ' + q.period : '');
    return `<span class="nz-meter${card ? ' stat' : ''}" title="${escape(q.title)}">
      <span class="nz-caption${card ? ' stat-label' : ''}">${label}</span><span class="nz-value${card ? ' stat-value' : ''}">${q.text}</span>${bar}</span>`;
  }
  function expiry(r) {
    return r.settings.expires ? date(r.settings.expires) : r.sync?.web?.lifetime ? tr('À vie', 'Lifetime') : '';
  }
  function plan(r) {
    return [r.settings.plan, expiry(r)].filter(Boolean).join(' · ');
  }
  function lastReading(r) {
    return r.sync?.at || r.snapshot?.at || r.last;
  }
  function shortStamp(r) {
    const at = lastReading(r);
    if (!at) return '';
    const d = new Date(at);
    const recent = d.toDateString() === new Date().toDateString();
    const text = recent ? d.toLocaleTimeString(tdLocale(), {hour:'2-digit',minute:'2-digit'})
      : d.toLocaleDateString(tdLocale(), {day:'2-digit',month:'2-digit'});
    return `<span class="nz-time" title="${timestamp(at)}">◷ ${text}</span>`;
  }
  function credits(r) {
    const c = r.counters;
    if (c?.credits == null) return '';
    const next = c.next ? ` · ${n(c.amount)} ${tr('le', 'on')} ${date(c.next)}` : '';
    return n(c.credits, tr(' crédits', ' credits')) + next;
  }
  function tile(r) {
    const status = health(r),
      id = escape(r.key);
    const button = (action, label, icon, cls = '') =>
      `<button class="card-refresh ${cls}" title="${label}" aria-label="${label}" data-item="${id}" data-action="${action}">${icon}</button>`;
    const stat = (label, value, cls) => statCell(label, escape(value), '', cls);
    const api = consumption(r, 'api'), nzb = consumption(r, 'nzb');
    const cells = r.standalone ? [] : [
      stat(tr('Recherches', 'Searches'), n(metric(r, 'searches'))),
      stat(tr('NZB récupérés', 'NZB grabs'), n(metric(r, 'grabs'))),
    ];
    if (api) cells.push(meter(api, true));
    if (nzb) cells.push(meter(nzb, true));
    if (r.counters?.credits != null) cells.push(stat(tr('Crédits', 'Credits'), n(r.counters.credits)));
    if (r.counters?.next) cells.push(stat(tr(n(r.counters.amount) + ' expirent le', n(r.counters.amount) + ' expire on'), date(r.counters.next)));
    if (!r.standalone) {
      cells.push(stat(tr('Avec résultats', 'With results'), ratio(r.positive, r.measured), 'good'));
      if (cells.length < 6) cells.push(stat(tr('Latence', 'Latency'), n(metric(r, 'ms'), ' ms')));
      if (cells.length < 6) cells.push(stat(tr('Erreurs', 'Errors'), n(metric(r, 'errors'))));
      if (cells.length < 6) cells.push(stat(tr('Résultats', 'Results'), n(r.hits)));
    } else {
      if (r.settings.annual != null) cells.push(stat(tr('Prix annuel', 'Annual cost'), n(r.settings.annual, ' €')));
      cells.push(stat(tr('Synchronisation', 'Sync'), r.sync?.auto ? tr('Chaque jour', 'Daily') : tr('Manuelle', 'Manual')));
    }
    return `<div class="card nz-entry ${status && !needsSetup(r) ? 'card--err' : 'card--ok'}">
      <div class="card-header card-header--2l">
        <span class="tracker-name-line tracker-name-line--split"><span class="card-name" title="${escape(r.name)}">${logo(r)}${siteName(r)}</span><span class="tracker-marks-line"></span></span>
        <div class="card-header-actions">
          ${button('open', tr('Ouvrir la fiche', 'Open details'), CARD_ICON_FICHE, 'card-fiche-btn')}
          ${button('edit', tr('Modifier mon abonnement', 'Edit subscription'), '✎', 'card-edit-btn')}
          ${button('refresh', r.sync?.configured ? tr('Synchroniser', 'Sync') : tr('Actualiser', 'Refresh'), CARD_ICON_REFRESH)}
        </div>
      </div>
      <div class="card-badges"><span class="badge badge-memberclass">Usenet</span>${plan(r) ? `<span class="badge badge-memberclass">${escape(plan(r))}</span>` : ''}${status ? `<span class="badge ${needsSetup(r) ? 'badge-memberclass' : 'badge-error'}">${status}</span>` : ''}</div>
      <div class="stats">${cells.join('')}</div>
      <div class="card-footer">${tr('Dernière collecte', 'Last collection')} · ${timestamp(lastReading(r))}</div>
    </div>`;
  }
  function compact(r) {
    const status = health(r);
    const points = r.history
      .map((x) => ({ day: new Date(x.at).toISOString(), ratio: x.searches }))
      .sort((a, b) => a.day.localeCompare(b.day));
    const api = consumption(r, 'api'), nzb = consumption(r, 'nzb');
    const summary = credits(r);
    const head = plan(r) || status;
    const activity = r.standalone ? tr('Autonome', 'Standalone')
      : `${n(metric(r, 'searches'))} ${tr('rech.', 'searches')} · ${n(metric(r, 'grabs'))} NZB`;
    const extra = summary || (status !== head ? status : '');
    return `<div class="compact-card nz-entry">
      <button class="nz-open" type="button" data-item="${escape(r.key)}" aria-expanded="${selected === r.key}" aria-label="${tr('Ouvrir la fiche', 'Open details')} · ${escape(r.name)}"></button>
      <span class="compact-head">${logo(r)}<strong title="${escape(r.name)}">${siteName(r)}</strong>
        ${head ? `<span class="nz-plan ${status ? 'warn' : ''}" title="${escape([plan(r), status].filter(Boolean).join(' · '))}">${escape(head)}</span>` : ''}</span>
      ${api || nzb || summary
        ? `<span class="nz-mini">${meter(api)}${meter(nzb)}${(!api || !nzb) && extra ? `<span class="nz-note">${escape(extra)}</span>` : ''}</span>`
        : `<span class="compact-middle"><span><small>${r.standalone ? tr('Échéance', 'Expiry') : tr('Recherches', 'Searches')}</small><b>${r.standalone ? expiry(r) || '–' : n(metric(r, 'searches'))}</b></span><span class="compact-spark">${compactPlot(points)}</span></span>`}
      <span class="compact-foot"><span>${!r.standalone && !api && !nzb && !summary ? 'NZB ' + n(metric(r, 'grabs')) : activity}</span>${shortStamp(r)}</span></div>`;
  }
  function activityNote(rows) {
    const delayed = [...new Set(rows.filter(r => r.stale && !r.disabled).map(r => r.collector))];
    return delayed.length ? `<div class="nz-stale">${escape(delayed.join(', '))} · ${tr(
      'Historique à actualiser. Les quotas du site suivent la synchronisation du compte.',
      'Activity needs refreshing. Site quotas follow the account sync.',
    )}</div>` : '';
  }
  function grid(rows, format) {
    const note = activityNote(rows);
    if (format === 'rows') return note + table(rows);
    return note + `<div class="nz-grid ${format === 'compact' ? 'nz-small' : ''}">${rows.map(format === 'compact' ? compact : tile).join('')}</div>`;
  }
  function rowIdentity(r) {
    return `<td><button class="row-refresh" data-action="refresh" data-item="${escape(r.key)}">${tr('MàJ', 'Update')}</button></td>
      <td class="cell-name"><span class="nz-name">${logo(r)}${siteName(r)}</span><button class="row-fiche-btn" data-item="${escape(r.key)}" aria-expanded="${selected === r.key}">${tr('Fiche', 'Details')}</button></td>`;
  }
  function table(rows) {
    const cols = [
      ['name', tr('Indexeur', 'Indexer')],
      ['plan', tr('Formule', 'Plan')],
      ['api', tr('Appels API', 'API calls')],
      ['nzb', tr('NZB utilisés', 'NZB used')],
      ['expiry', tr('Échéance', 'Expiry')],
      ['searches', tr('Recherches', 'Searches')],
      ['hit', tr('Avec résultats', 'With results')],
      ['grabs', 'NZB'],
      ['ms', tr('Latence', 'Latency')],
      ['errors', tr('Erreurs', 'Errors')],
      ['last', tr('Collecte', 'Last sync')],
    ];
    return `<div class="nz-grid grid--rows"><table class="rows-table"><thead><tr><th>${tr('MàJ', 'Update')}</th>${cols.map(([key, label]) => `<th aria-sort="${key === sortKey ? (direction === 1 ? 'ascending' : 'descending') : 'none'}"><button data-order="${key}">${label}${key === sortKey ? (direction === 1 ? ' ↑' : ' ↓') : ''}</button></th>`).join('')}<th>${tr('État', 'Status')}</th></tr></thead><tbody>${rows
      .map(
        (r) => `<tr class="row-main">
      ${rowIdentity(r)}
      <td>${escape([r.settings.plan, credits(r)].filter(Boolean).join(' · ') || '–')}</td>
      ${r.sync?.web?.units ? `<td colspan="2"><div class="nz-pair">${meter(consumption(r, 'api'))}${meter(consumption(r, 'nzb'))}</div></td>`
        : `<td>${meter(consumption(r, 'api')) || '–'}</td><td>${meter(consumption(r, 'nzb')) || '–'}</td>`}
      <td>${expiry(r) || '–'}</td><td>${n(metric(r, 'searches'))}</td><td>${ratio(r.positive, r.measured)}</td>
      <td>${n(metric(r, 'grabs'))}</td><td>${n(metric(r, 'ms'), ' ms')}</td><td>${n(metric(r, 'errors'))}</td>
      <td>${timestamp(lastReading(r))}</td>
      <td class="${health(r) ? 'warn' : 'good'}">${health(r) || tr('Actif', 'Active')}</td></tr>`,
      )
      .join(
        '',
      )}</tbody></table></div><small>${tr('Consommation / plafond · ≈ estimation Prowlarr.', 'Used / limit · ≈ Prowlarr estimate.')}</small>`;
  }
  function compareRows(a, b) {
    const x = metric(a, sortKey),
      y = metric(b, sortKey);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    return direction * (typeof x === 'number' ? x - y : x.localeCompare(y, tdLocale(), { numeric: true }));
  }
  function display() {
    const area = root.querySelector('.nz-content');
    if (!area) return;
    const rows = dataSet.rows
      .filter((r) => r.name.toLowerCase().includes(filter.trim().toLowerCase()))
      .sort(compareRows);
    const target = rows.find((r) => r.key === selected);
    const wide = readViewPreference(pref('wide-' + mode));
    root.classList.toggle('nz-wide', wide === null ? mode === 'compact' : wide === '1');
    root.querySelector('[data-wide]').checked = root.classList.contains('nz-wide');
    root.querySelectorAll('[data-format]').forEach((b) => {
      b.classList.toggle('on', b.dataset.format === mode);
      b.setAttribute('aria-pressed', String(b.dataset.format === mode));
    });
    root.querySelector('.nz-size').hidden = mode !== 'cards';
    area.classList.toggle('nz-split', !!target);
    const content = !rows.length
      ? `<p>${tr('Aucun indexeur trouvé', 'No indexers found')}</p>`
      : grid(rows, mode);
    area.innerHTML =
      `<div class="nz-main">${content}</div>` +
      (target
        ? `<aside class="obs nz-side"><button data-close aria-label="${tr('Fermer', 'Close')}">×</button>${card(target, dataSet)}</aside>`
        : '');
  }
  function controls() {
    const size = clampCardWidthPct(Number(readViewPreference(pref('size'))) || currentCardWidthPct());
    root.style.setProperty('--card-width', Math.round((CARD_WIDTH_BASE_PX * size) / 100) + 'px');
    return `<div class="between nz-tools"><div class="row">${formats()
      .map(([k, label]) => `<button data-format="${k}">${label}</button>`)
      .join('')}</div>
    <div class="row"><label class="nz-size">${tr('Taille', 'Size')} <input type="range" min="80" max="160" step="5" data-size value="${size}"></label>
    <label class="row"><input type="checkbox" data-wide>${tr('Pleine largeur', 'Full width')}</label>
    <input type="search" data-find aria-label="${tr('Rechercher', 'Search')}" placeholder="${tr('Rechercher…', 'Search…')}" value="${escape(filter)}"></div></div>`;
  }
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && selected) root.querySelector('[data-close]')?.click();
  });
  root.addEventListener('input', (e) => {
    if (e.target.matches('[data-find]')) {
      filter = e.target.value;
      selected = null;
      display();
    }
    if (e.target.matches('[data-wide]')) {
      saveViewPreference(pref('wide-' + mode), e.target.checked ? '1' : '0');
      display();
    }
    if (e.target.matches('[data-size]')) {
      saveViewPreference(pref('size'), e.target.value);
      root.style.setProperty('--card-width', Math.round((CARD_WIDTH_BASE_PX * e.target.value) / 100) + 'px');
    }
  });
  const hiddenMessage = () => tr(
    'Les comptes Usenet sont masqués en mode présentation.',
    'Usenet accounts are hidden in presentation mode.',
  );
  async function open() {
    const id = ++version;
    root.textContent = tr('Chargement…', 'Loading…');
    try {
      const data = await api('usenet', { days });
      if (id !== version) return;
      if (data.presentation) {
        dataSet = null;
        selected = jump = null;
        root.textContent = hiddenMessage();
        return;
      }
      mode ??= getMode();
      dataSet = data;
      const rows = data.rows,
        history = rows.flatMap((r) => r.history);
      const kpi = (title, v) => `<div class="kpi"><small>${title}</small><strong>${v}</strong></div>`;
      root.innerHTML = `<div class="obs"><div class="stack"><div class="between"><h2>Usenet</h2><div class="row">${[7, 30, 90, 365].map((d) => `<button data-days="${d}" aria-pressed="${days === d}" class="${days === d ? 'on' : ''}">${d} ${tr('j', 'd')}</button>`).join('')}<button data-days="${days}" aria-label="${tr('Actualiser', 'Refresh')}">↻</button></div></div>
 <div class="between"><a data-panel="settings" href="#/observe">${tr('Collecteurs', 'Collectors')} ↗</a><a href="#/settings/usenet">${tr('Gérer les indexeurs', 'Manage indexers')} ↗</a><a data-panel="compare"  href="#/observe">${tr('Comparer les indexeurs', 'Compare indexers')} ↗</a></div>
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
 <p>${tr('Jours UTC. Le taux porte sur les recherches réussies avec un nombre de résultats connu, hors RSS. Les jauges privilégient les relevés du site. Les estimations Prowlarr (≈) excluent les recherches en cache. Les exclusivités sont limitées aux indexeurs Usenet des 50 dernières comparaisons réussies de la période.', 'UTC days. Hit rate uses successful searches with known result counts, excluding RSS. Meters prefer site readings. Prowlarr estimates (≈) exclude cached searches. Exclusives cover Usenet indexers in the latest 50 successful comparisons in this period.')}</p>
 <p>${tr('Le coût est calculé au prorata du prix annuel sur la période, uniquement pour les téléchargements SABnzbd associés par identifiant. Les correspondances par titre ou domaine sont probables. Une valeur absente reste inconnue.', 'Cost uses the prorated annual price for the selected period and SABnzbd completions matched by ID only. Title or host matches are probable. Missing values are unknown.')}</p>
 <p>${tr('Conservation en jours (détails / agrégats)', 'Retention in days (details / summaries)')} · ${data.raw} / ${data.summary}</p></details>
 ${controls()}`
     : `<p class="panel">${tr('Ouvre Ajouter un indexeur dans le menu Usenet ou lance une collecte Prowlarr.', 'Open Add an indexer in the Usenet menu or run a Prowlarr collection.')}</p>`
 }</div></div><div class="nz-content"></div>`;
      if (rows.length) {
        display();
        fillIcons(root, data);
      }
      if (jump) {
        reveal(jump);
        jump = null;
      }
    } catch {
      if (id === version)
        root.innerHTML = `<button data-days="${days}">${tr('Chargement impossible. Réessayer', 'Load failed. Retry')}</button>`;
    }
  }
  root.addEventListener('click', async (e) => {
    const choice = e.target.closest('[data-format],[data-order],[data-item],[data-close]');
    if (choice) {
      const { format, order, item } = choice.dataset;
      if (choice.dataset.action === 'refresh') return refresh(choice, dataSet);
      const previous = selected;
      if (format) {
        mode = format;
        selected = null;
        saveViewPreference(pref('view'), mode);
      } else if (order) {
        direction = sortKey === order ? -direction : ['name', 'plan', 'expiry'].includes(order) ? 1 : -1;
        sortKey = order;
      } else selected = item && (item !== selected || choice.dataset.action === 'edit') ? item : null;
      display();
      if (item && selected) reveal(choice.dataset.action);
      else if (order) root.querySelector('[data-order="' + order + '"]')?.focus();
      else if (previous && !format)
        Array.from(root.querySelectorAll('[data-item]'))
          .find((el) => el.dataset.item === previous)
          ?.focus();
      return;
    }
    const btn = e.target.closest('[data-sync]');
    if (btn) {
      if (
        (btn.dataset.sync === 'usenetForget' || btn.dataset.enable === 'false') &&
        !confirm(
          tr('Effacer les accès enregistrés pour cette fiche ?', 'Clear saved credentials for this card?'),
        )
      )
        return;
      btn.disabled = true;
      try {
        await api(btn.dataset.sync, {
          key: btn.dataset.key,
          auto: btn.dataset.auto === 'true',
          enabled: btn.dataset.enable === 'true',
        });
        await open();
      } catch {
        btn.disabled = false;
        btn.textContent = tr('Échec. Réessayer', 'Failed. Retry');
      }
      return;
    }
    const target = e.target.closest('[data-days],[data-panel]');
    if (target?.dataset.days) {
      days = Number(target.dataset.days);
      open();
    }
    if (target?.dataset.panel) window.tdObserve.selectPanel(target.dataset.panel);
  });
  const validated = new WeakMap();
  function resetTest(form, message = '') {
    clearTimeout(validated.get(form)?.timer);
    validated.delete(form);
    form.querySelector('[data-save-login]').disabled = true;
    const status = form.querySelector('[role=status]');
    status.className = '';
    status.textContent = message;
  }
  root.addEventListener('input', (e) => {
    const form = e.target.closest('form[data-host]');
    if (form && e.target.name !== 'auto') resetTest(form);
  });
  async function submitConnection(form, save) {
    const testButton = form.querySelector('[data-test-login]');
    if (testButton.disabled) return;
    const { key, host } = form.dataset;
    const { auto, ...login } = Object.fromEntries(new FormData(form));
    const status = form.querySelector('[role=status]');
    const token = validated.get(form)?.token;
    resetTest(form);
    if (save && !token) return;
    if (!save) {
      if (!Object.values(login).some((value) => value.trim()))
        return resetTest(form, tr('Saisis les accès à tester.', 'Enter credentials to test.'));
      if (!!login.username?.trim() !== !!login.password)
        return resetTest(form, tr('Renseigne l’identifiant et le mot de passe ensemble.', 'Enter both username and password.'));
      if (login.username?.trim() && login.cookie?.trim())
        return resetTest(form, tr('Teste les identifiants ou le cookie séparément.', 'Test credentials or the cookie separately.'));
    }
    const inputs = form.querySelectorAll('input');
    testButton.disabled = true;
    for (const field of inputs) field.disabled = true;
    status.textContent = save ? tr('Enregistrement…', 'Saving…') : tr('Test en cours…', 'Testing…');
    try {
      if (save) {
        await api('usenetSave', { key, host, token, auto: !!auto });
        form.reset();
        if (form.isConnected) {
          await open();
          const saved = root.querySelector('form[data-host]');
          if (saved?.dataset.key === key) {
            saved.closest('details').open = true;
            resetTest(saved, tr('Accès enregistrés.', 'Credentials saved.'));
          }
        }
        return;
      }
      const result = await api('usenetTest', { key, host, login });
      if (!result.token || !(result.expiresIn > 0)) throw Error();
      if (!form.isConnected) return;
      const timer = setTimeout(() => {
        resetTest(form, tr('Test expiré. Relance le test.', 'Test expired. Test again.'));
      }, result.expiresIn);
      validated.set(form, { token: result.token, timer });
      form.querySelector('[data-save-login]').disabled = false;
      status.className = 'good';
      status.textContent = tr('Test réussi. Tu as 5 minutes pour enregistrer.', 'Test passed. Save within 5 minutes.');
    } catch {
      status.className = 'warn';
      status.textContent = save
        ? tr('Enregistrement impossible. Relance le test.', 'Unable to save. Test again.')
        : tr('Test échoué. Vérifie les accès et le proxy. Configuration inchangée.',
             'Test failed. Check credentials and proxy. Configuration unchanged.');
    } finally {
      testButton.disabled = false;
      for (const field of inputs) field.disabled = false;
    }
  }
  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    if (form.dataset.bridge) return bridgeRequest(form, e.submitter?.name || "save");
    if (form.dataset.host) return submitConnection(form, e.submitter?.hasAttribute('data-save-login'));
    const account = {};
    for (const [k, v] of new FormData(form))
      if (v.trim()) account[k] = ['plan', 'expires'].includes(k) ? v.trim() : Number(v);
    form.querySelector('button').disabled = true;
    try {
      await api('usenetAccount', { key: form.dataset.key, account });
      if (form.isConnected) await open();
    } catch {
      form.querySelector('[role=status]').textContent = tr('Enregistrement impossible. Vérifie les champs.', 'Save failed. Check the fields.');
      form.querySelector('button').disabled = false;
    }
  });
  const toggle = document.getElementById('nz-toggle'),
    mixed = document.getElementById('nz-mixed');
  function reveal(action) {
    const editor = root.querySelector('[data-editor]');
    const form = root.querySelector('form[data-host]');
    if (action === 'connect' && form) {
      form.closest('details').open = true;
      form.querySelector('input')?.focus();
    } else if (action === 'edit' && editor) {
      editor.open = true;
      editor.querySelector('input')?.focus();
    } else root.querySelector('[data-close]')?.focus();
  }
  async function refresh(button, data) {
    button.disabled = true;
    const key = button.dataset.item;
    try {
      if (data.rows.find((r) => r.key === key)?.sync?.configured) await api('usenetSync', { key });
      if (mixed.contains(button) || mainGrid.contains(button)) await dashboard(presentationMode);
      else if (root.contains(button)) await open();
    } catch {
      button.textContent = '!';
      button.title = tr('Échec de la synchronisation', 'Sync failed');
    } finally {
      button.disabled = false;
    }
  }
  const mainGrid = document.getElementById('grid');
  const layout = document.getElementById('nz-layout');
  const legend = document.getElementById('nz-legend');
  layout.setAttribute('aria-label', tr('Disposition Usenet', 'Usenet layout'));
  layout.add(new Option(tr('Sections séparées', 'Separate sections'), 'separate'));
  layout.add(new Option(tr('Grille commune', 'Shared grid'), 'joined'));
  layout.addEventListener('change', () => {
    saveViewPreference(pref('layout'), layout.value);
    renderMixed();
    renderGrid();
  });
  function joined() {
    return !!mixedData && !layout.hidden && layout.value === 'joined' && !presentationMode;
  }
  let revision = 0,
    jump,
    mixedData;
  function joinedRow(r) {
    return `<tr class="row-main nz-entry">
      ${rowIdentity(r)}
      <td class="cell-muted">${timestamp(lastReading(r))}</td>
      <td>${escape([r.settings.plan, credits(r)].filter(Boolean).join(' · ') || '–')}</td>
      <td>${expiry(r) || '–'}</td>
      <td>${meter(consumption(r, 'api')) || '–'}</td>
      <td>${meter(consumption(r, 'nzb')) || '–'}</td>
      <td>${ratio(r.positive, r.measured)}</td>
      <td>${n(metric(r, 'searches'))}</td>
      <td>${n(metric(r, 'grabs'))}</td>
      <td>${n(metric(r, 'ms'), ' ms')}</td>
      <td class="${health(r) ? 'warn' : 'good'}">${health(r) || tr('Actif', 'Active')}</td>
    </tr>`;
  }
  function combined(stats, search) {
    const term = search.toLowerCase();
    const rows = prioritiesOnly ? [] : mixedData.rows.filter(r =>
      !term || `${r.name} ${r.websiteHost || ''} Usenet`.toLowerCase().includes(term));
    const total = stats.length + rows.length;
    if (!total) return `<div class="error-body">${tr('Aucun site dans ce filtre.', 'No sites match this filter.')}</div>`;
    const entries = stats.map(stat => ({ stat, name: stat.name }));
    const sites = rows.map(row => ({ row, name: row.name }));
    if (dashboardSort.key === 'name') {
      const dir = dashboardSort.dir === 'desc' ? -1 : 1;
      entries.push(...sites);
      entries.sort((a, b) => dir * a.name.localeCompare(b.name, tdLocale(), { sensitivity: 'base', numeric: true }));
    } else {
      // Keep tracker order and space indexers evenly without comparing unrelated metrics.
      sites.forEach((site, i) => entries.splice(Math.floor((i + 0.5) * total / sites.length), 0, site));
    }
    if (viewMode === 'rows') return renderRowsView(entries,
      ({ row, stat }) => row ? joinedRow(row) : renderRow(stat),
      ['', tr('Indexeur', 'Indexer'), tr('Collecte', 'Last sync'), tr('Formule', 'Plan'),
        tr('Échéance', 'Expiry'), tr('Appels API', 'API calls'), tr('NZB utilisés', 'NZB used'),
        tr('Avec résultats', 'With results'), tr('Recherches', 'Searches'), 'NZB', tr('Latence', 'Latency'), '']);
    const tracker = viewMode === 'compact' ? renderCompact : renderCard;
    const indexer = viewMode === 'compact' ? compact : tile;
    return entries.map(({ row, stat }) => row ? indexer(row) : tracker(stat)).join('');
  }
  function renderMixed() {
    legend.hidden = !joined();
    mixed.hidden = layout.hidden || joined();
    if (!mixedData) return;
    if (joined()) {
      mixed.replaceChildren();
      legend.innerHTML = `<span>Usenet · ${tr('30 jours', '30 days')}</span> ${activityNote(mixedData.rows)}
        <a href="#/usenet">${tr('Tous les indexeurs', 'All indexers')} →</a>`;
      return;
    }
    const rows = mixedData.rows;
    mixed.innerHTML =
      `<div class="obs"><div class="between"><h2>Usenet · ${tr('30 jours', '30 days')}</h2><a href="#/usenet">${tr('Tous les indexeurs', 'All indexers')} →</a></div></div>` +
      (rows.length ? grid(rows, viewMode) : `<p>${tr('Aucun indexeur trouvé', 'No indexers found')}</p>`);
  }
  async function dashboard(presentation) {
    const id = ++revision;
    toggle.hidden = presentation || !betaFeatures().usenetVisible;
    const enabled = !toggle.hidden && readViewPreference(pref('mixed')) === '1';
    toggle.setAttribute('aria-pressed', String(enabled));
    toggle.textContent = enabled ? '✓ Usenet' : '+ Usenet';
    layout.value = readViewPreference(pref('layout')) === 'joined' ? 'joined' : 'separate';
    layout.hidden = !enabled;
    mixed.hidden = !enabled || layout.value === 'joined';
    if (!enabled) {
      mixedData = null;
      mixed.replaceChildren();
      legend.hidden = true;
      legend.replaceChildren();
      if (mainGrid.classList.contains('nz-joined')) renderGrid();
      return;
    }
    try {
      const data = await api('usenet', { days: 30 });
      if (id !== revision) return;
      if (data.presentation) return dashboard(true);
      data.rows.sort(compareRows);
      mixedData = data;
      renderMixed();
      if (joined() || mainGrid.classList.contains('nz-joined')) renderGrid();
      fillIcons(joined() ? mainGrid : mixed, data);
    } catch {
      if (id === revision) {
        mixedData = null;
        legend.hidden = true;
        mixed.hidden = false;
        if (mainGrid.classList.contains('nz-joined')) renderGrid();
        mixed.textContent = tr('Usenet indisponible', 'Usenet unavailable');
      }
    }
  }
  toggle.addEventListener('click', () => {
    saveViewPreference(pref('mixed'), toggle.getAttribute('aria-pressed') === 'true' ? '0' : '1');
    dashboard(false);
  });
  function mixedClick(e) {
    if (!mixedData) return;
    const order = e.target.closest('[data-order]')?.dataset.order;
    if (order) {
      direction = sortKey === order ? -direction : ['name', 'plan', 'expiry'].includes(order) ? 1 : -1;
      sortKey = order;
      mixedData.rows.sort(compareRows);
      renderMixed();
      return;
    }
    const item = e.target.closest('[data-item]');
    if (!item) return;
    filter = '';
    if (item.dataset.action === 'refresh') return refresh(item, mixedData);
    selected = item.dataset.item;
    jump = item.dataset.action || 'open';
    location.hash = '/usenet';
  }
  mixed.addEventListener('click', mixedClick);
  mainGrid.addEventListener('click', (e) => {
    if (joined() && e.target.closest('.nz-entry')) mixedClick(e);
  });
  const config = document.getElementById('nz-settings');
  const catalog = document.getElementById('nav-sub-nz');
  let catalogVersion = 0;
  function marks(caps, legend = false) {
    if (!caps) return '';
    const items = [
      [caps.api || caps.json, 'api', '<svg fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><use href="/navigation.svg#server"/></svg>', caps.json ? 'API JSON' : 'API Newznab'],
      [caps.form, 'login', STAT_ICON_CREDS, tr('Connexion automatique', 'Auto-login')],
      [caps.cookie, 'cookie', REQ_ICON_COOKIE, tr('Cookie de session', 'Session cookie')],
      [caps.browser, 'browser', REQ_ICON_BROWSER, tr('Navigateur', 'Browser')],
    ];
    return items.filter(([on]) => on).map(([, style, svg, label]) =>
      `<span class="req-mark req-mark-${style}" role="img" aria-label="${label}" title="${label}">${svg}</span>${legend ? label : ''}`,
    ).join('');
  }
  async function loadCatalog() {
    const version = ++catalogVersion;
    catalog.textContent = tr('Chargement…', 'Loading…');
    try {
      const data = await api('usenetSettings');
      if (version !== catalogVersion) return;
      if (data.presentation) {
        catalog.textContent = hiddenMessage();
        return;
      }
      const available = data.options.filter((o) => !o.added && !o.imported);
      catalog.innerHTML = available.map((o) =>
        `<button type="button" class="nav-sub-item" data-indexer="${escape(o.id)}">
          <span class="nav-sub-name" title="${escape(o.name)}">${escape(o.name)}</span>
          <span class="req-marks">${marks(o.capabilities)}</span></button>`,
      ).join('') || `<a class="nav-sub-item" href="#/settings/usenet">${tr('Tous ajoutés · Mes indexeurs', 'All added · My indexers')}</a>`;
    } catch {
      if (version === catalogVersion) catalog.textContent = tr('Chargement impossible', 'Load failed');
    }
  }
  catalog.addEventListener('click', (e) => {
    const button = e.target.closest('[data-indexer]');
    if (button) openIndexerForm(button.dataset.indexer);
  });
  function hideProfiles() {
    importBatch = null;
    shortcut.disabled = false;
    shortcut.hidden = true;
    ++catalogVersion;
    ++settingsVersion;
    for (const node of [config, catalog, ...document.querySelectorAll('.nz-editor')]) node.textContent = hiddenMessage();
  }
  function indexerEditor(view) {
    const panel = document.querySelector(`[data-view="${view}"] .nz-editor`);
    if (presentationMode) return hideProfiles();
    const guided = view === 'indexer-guided';
    const nameLabel = tr('Nom', 'Name');
    const domainLabel = tr('Domaine HTTPS', 'HTTPS domain');
    const methodLabel = tr('Mode de connexion', 'Login method');
    const accountLabel = tr('Page du compte', 'Account page');
    const loginLabel = tr('Formulaire de connexion', 'Login form');
    const apiLabel = 'API Newznab';
    const markerLabel = tr('Texte du bouton de déconnexion', 'Sign-out button text');
    const methods = [
      ['api', apiLabel],
      ['cookie', tr('Cookie de session', 'Session cookie')],
      ['username', tr('Identifiant et mot de passe', 'Username and password')],
      ['email', tr('E-mail et mot de passe', 'Email and password')],
    ];
    const field = (name, label, hint, attrs = '') =>
      `<label>${label}<input name="${name}" placeholder="${hint}" ${attrs}></label>`;
    const path = (key, label, value) => field(key, label, value, 'maxlength="121" pattern="/(?!.*(?:[.][.]|//))[a-zA-Z0-9._\\/\\-]*"');
    const create = tr('Créer et configurer', 'Create and configure');
    panel.innerHTML = `<form class="stack" autocomplete="off">
      <div class="between"><h2>${tr('Indexeur personnel', 'Custom indexer')}</h2>
        <a href="#/settings/usenet">${tr('Mes indexeurs', 'My indexers')}</a></div>
      <div class="panel stack">
        <div class="between"><strong class="tag">${guided ? tr('Guidé', 'Guided') : 'Expert'}</strong>
          <span data-progress></span></div>
        <div class="stack" data-site>
          ${field('name', nameLabel, 'My NZB', 'required maxlength="60"')}
          ${field('host', domainLabel, 'nzb.example.org', 'required maxlength="253" autocapitalize="none"')}
          <small>${tr('Indique le domaine exact, sans chemin. Tu saisiras les accès sur la fiche après la création.', 'Enter the exact domain without a path. You will enter credentials on the card after creation.')}</small>
        </div>
        <div class="stack" data-access>
          <label>${methodLabel}<select name="method">${methods.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label>
          <small data-help></small>
          ${path('login', loginLabel, '/login')}
          ${path('account', accountLabel, '/')}
          ${guided ? '' : field('marker', markerLabel, 'Logout', 'maxlength="36"')}
          ${path('api', apiLabel, '/api')}
          <small>${tr('Chemins sur ce domaine uniquement, sans clé ni paramètres. Proxy global obligatoire.', 'Paths on this domain only, without keys or query strings. Global proxy required.')}</small>
        </div>
        <div class="stack" data-review></div>
        <span class="warn" role="alert"></span>
        <div class="between"><button type="button" data-back>${tr('Retour', 'Back')}</button>
          <button class="cta" type="submit"></button></div>
      </div>
    </form>`;
    const form = panel.querySelector('form');
    const input = form.elements;
    const site = form.querySelector('[data-site]');
    const name = input.namedItem('name');
    const access = form.querySelector('[data-access]');
    const review = form.querySelector('[data-review]');
    const back = form.querySelector('[data-back]');
    const submit = form.querySelector('.cta');
    const error = form.querySelector('[role=alert]');
    let step = 1;
    let profile;
    let previousMethod = 'api';
    function fields() {
      const method = input.method.value;
      const api = method === 'api';
      const login = method === 'username' || method === 'email';
      const show = (node, visible, required = false) => {
        if (!node) return;
        node.closest('label').hidden = !visible;
        node.disabled = !visible;
        node.required = visible && required;
      };
      show(input.login, login, true);
      show(input.account, !api);
      show(input.marker, !api);
      show(input.api, api || !guided, api);
      if (login && !input.login.value) input.login.value = '/login';
      if (api && !input.api.value) input.api.value = '/api';
      form.querySelector('[data-help]').textContent = api
        ? tr('Une recherche par relevé des quotas. Le site doit renvoyer les limites Newznab.', 'One search per quota check. The site must return Newznab limits.')
        : (login
          ? tr('Reconnexion automatique sur formulaire POST simple. Pour un CAPTCHA ou une double authentification, choisis le cookie.', 'Automatic login with a simple POST form. For CAPTCHA or two-factor authentication, choose a cookie.')
          : tr('Renouvelle le cookie manuellement à son expiration.', 'Renew the cookie manually when it expires.')) +
          (guided ? '' : tr(' L’API est facultative. Laisse son chemin vide pour la désactiver.', ' The API is optional. Leave its path empty to disable it.'));
    }
    function render() {
      error.textContent = '';
      site.hidden = guided && step !== 1;
      access.hidden = guided && step !== 2;
      review.hidden = step !== 3;
      back.hidden = step === 1;
      submit.textContent = guided && step < 3 ? tr('Continuer', 'Continue') : create;
      form.querySelector('[data-progress]').textContent = guided ? step + ' / 3' : '';
      if (access.hidden) {
        for (const node of access.querySelectorAll('input,select')) node.disabled = true;
      } else {
        input.method.disabled = false;
        fields();
      }
      if (step === 3) {
        const labels = { name: nameLabel, host: domainLabel, login: loginLabel, account: accountLabel, api: apiLabel };
        review.innerHTML = `<strong>${escape(input.method.selectedOptions[0].textContent)}</strong>` +
          Object.entries(labels).filter(([key]) => profile[key]).map(([key, label]) =>
            `<div class="between"><small>${label}</small><strong>${escape(profile[key])}</strong></div>`,
          ).join('');
      }
    }
    input.method.onchange = () => {
      if (previousMethod === 'api' && input.api.value === '/api') input.api.value = '';
      previousMethod = input.method.value;
      fields();
    };
    back.onclick = () => { --step; render(); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (step === 1) {
        input.host.value = input.host.value.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '');
        name.value = name.value.trim();
        if (!/^[\p{L}\p{N}][\p{L}\p{N} ._+-]{0,59}$/u.test(name.value) ||
            !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(input.host.value)) {
          error.textContent = tr('Vérifie le nom et le domaine sans port ni chemin.', 'Check the name and domain without a port or path.');
          return;
        }
      }
      if (step !== 3) {
        const { method, ...values } = Object.fromEntries(new FormData(form));
        profile = Object.fromEntries(Object.entries(values).filter(([, value]) => value));
        if (method === 'api') profile.apiOnly = true;
        if (method === 'email') profile.emailLogin = true;
        if (guided) {
          ++step;
          render();
          (step === 2 ? input.method : submit).focus();
          return;
        }
      }
      submit.disabled = back.disabled = true;
      try {
        const { key } = await api('usenetCreate', { profile });
        if (form.isConnected && panel.closest('.active')) showAccount(key);
      } catch {
        error.textContent = tr('Création impossible. Vérifie le nom, le domaine, les chemins et les doublons.', 'Creation failed. Check name, domain, paths and duplicates.');
      } finally {
        submit.disabled = back.disabled = false;
      }
    };
    render();
  }
  const shortcut = document.getElementById('nz-import-shortcut');
  const profileFiles = document.getElementById('nz-profile-files');
  let settingsVersion = 0;
  // Settings may be redrawn while uploads are pending. Keep the batch outside the form.
  let importBatch = null;
  function showImportStatus() {
    shortcut.disabled = !!importBatch?.running;
    const status = config.querySelector('[data-import-result]');
    if (!status || !importBatch) return;
    const { running, messages } = importBatch;
    config.querySelector('[data-import-profiles]').disabled = running;
    status.hidden = false;
    status.textContent = messages.concat(running ? [tr('Import en cours…', 'Importing…')] : []).join('\n');
  }
  async function settings(focusIndexer = false) {
    const request = ++settingsVersion;
    config.textContent = tr('Chargement…', 'Loading…');
    try {
      const data = await api('usenetSettings');
      if (request !== settingsVersion) return;
      if (data.presentation) {
        hideProfiles();
        return;
      }
      shortcut.hidden = presentationMode;
      const options = data.options.filter((o) => !o.added && !o.imported);
      config.innerHTML = `<div class="stack">
        <div class="between"><h2>${tr('Indexeurs Usenet', 'Usenet indexers')}</h2><a href="#/usenet">${tr('Voir les cartes', 'View cards')} →</a></div>
        <div class="panel stack">
          <div class="between"><h3 tabindex="-1">${tr('Ajouter un indexeur', 'Add an indexer')}</h3>
            <a href="#/observe" data-sources>${tr('Collecteurs', 'Collectors')} ↗</a></div>
          <p>${tr('Les indexeurs Prowlarr sont importés automatiquement. Ajoute ici un compte autonome pour suivre son abonnement sans historique de recherches.', 'Prowlarr indexers appear automatically. Add a standalone account here to track a subscription without search history.')}</p>
          ${options.length ? `<form class="row"><select name="site" aria-label="${tr('Indexeur', 'Indexer')}">${options.map((o) => `<option value="${escape(o.id)}">${escape(o.name)}</option>`).join('')}</select><button class="cta">${tr('Ajouter', 'Add')}</button></form>` : tr('Tous les indexeurs disponibles sont déjà présents.', 'All available indexers have been added.')}
          ${options.length ? '<small class="row" data-methods aria-live="polite"></small>' : ''}
          <div class="row">${tr('Indexeur personnel', 'Custom indexer')} · <a href="#/add-indexer/guided">${tr('Guidé', 'Guided')}</a> · <a href="#/add-indexer/expert">Expert</a></div>
          <div class="row">
            <button type="button" data-import-profiles>${tr('Importer des profils JSON', 'Import JSON profiles')}</button>
            <small>${tr('Un fichier par site, 32 Kio maximum. Utilise uniquement des profils de confiance sans identifiants.', 'One file per site, up to 32 KiB. Only use trusted profiles without credentials.')}</small>
          </div>
          <div data-import-result aria-live="polite" hidden></div>
          ${data.invalid ? `<strong class="warn">${tr('Profils invalides', 'Invalid profiles')} · ${data.invalid}</strong>` : ''}
        </div>
        <div class="panel stack">
          <div class="between"><h3>${tr('Indexeurs actifs', 'Active indexers')}</h3><button data-icons>${tr('Rafraîchir les logos', 'Refresh logos')}</button></div>
          <small>${tr('Les logos intégrés passent par le proxy global, sans identifiants.', 'Built-in logos use the global proxy without account credentials.')}</small>
          ${data.active
            .map(
              (row) => `<div class="between"><strong>${siteName(row)}</strong><div class="row">
             <span class="req-marks">${marks(row.capabilities)}</span>
             <small>${row.personal ? tr('Personnel', 'Custom') : row.standalone ? tr('Autonome', 'Standalone') : 'Prowlarr'}</small>
             <button data-configure="${escape(row.key)}">${tr('Configurer', 'Configure')}</button>
             ${row.standalone ? `<button ${row.personal ? 'data-personal' : ''} data-remove="${escape(row.key.slice(4))}">${tr('Retirer', 'Remove')}</button>` : ''}
          </div></div>`,
            )
            .join('')}
        </div><span role="status"></span></div>`;
      const report = importBatch;
      const first = report?.focus && report.ids.find((id) => options.some((o) => o.id === id));
      const select = config.querySelector('select[name="site"]');
      if (select) {
        if (focusIndexer || first) select.value = focusIndexer || first;
        select.required = true;
        select.onchange = () => {
          const choice = options.find((o) => o.id === select.value);
          config.querySelector('[data-methods]').innerHTML = choice ? marks(choice.capabilities, true) :
            tr('Cet indexeur est déjà ajouté. Choisis un autre site.', 'Already added. Choose another site.');
        };
        select.onchange();
      }
      showImportStatus();
      if (report?.focus && config.closest('.tab-view.active')) {
        if (!focusIndexer) (first ? select : config.querySelector('[data-import-profiles]')).focus();
        report.focus = false;
      }
      if (focusIndexer && config.closest('.tab-view.active')) {
        const target = config.querySelector('select[name="site"]') || config.querySelector('h3');
        target.focus();
      }
    } catch {
      if (request === settingsVersion) config.textContent = tr('Chargement impossible', 'Load failed');
    }
  }
  function showAccount(key) {
    selected = key;
    filter = '';
    jump = 'connect';
    location.hash = '/usenet';
  }
  async function toggleSite(id, enabled, button) {
    button.disabled = true;
    try {
      await api('usenetToggle', { id, enabled });
      if (!catalog.hidden) loadCatalog();
      if (enabled) showAccount('web:' + id);
      else await settings();
    } catch {
      config.querySelector('[role=status]').textContent = tr(
        'Modification impossible. Recharge la page.',
        'Change failed. Reload the page.',
      );
    } finally {
      button.disabled = false;
    }
  }
  // Both entry points open the same persistent picker within the user gesture.
  function chooseProfiles() {
    if (!presentationMode && !importBatch?.running) profileFiles.click();
  }
  shortcut.addEventListener('click', chooseProfiles);
  profileFiles.addEventListener('change', async () => {
    const files = Array.from(profileFiles.files);
    profileFiles.value = '';
    if (!files.length || presentationMode || importBatch?.running) return;
    if (!config.closest('.tab-view.active') || isSidebarMobile()) openIndexerForm();
    if (files.length > 100) {
      importBatch = { running: false, ids: [], messages: [tr('Sélectionne 100 fichiers au maximum.', 'Select up to 100 files.')] };
      showImportStatus();
      return;
    }
    const errors = {
      invalid: tr('Profil JSON invalide.', 'Invalid JSON profile.'),
      snapshot: tr('Relevé personnel détecté. Retire le bloc "snapshot".', 'Personal data detected. Remove the "snapshot" block.'),
      duplicate: tr('Site déjà présent. Aucun remplacement.', 'Site already present. Nothing replaced.'),
      limit: tr('Limite de 100 profils atteinte.', '100-profile limit reached.'),
      storage: tr('Vérifie les droits d’écriture et la prise en charge des liens physiques dans config/usenet.', 'Check write permissions and hard link support in config/usenet.'),
    };
    const report = { running: true, ids: [], messages: [] };
    importBatch = report;
    showImportStatus();
    for (const file of files) {
      if (importBatch !== report) return;
      let message;
      try {
        if (!/\.json$/i.test(file.name) || file.size > 32768) {
          message = tr('Fichier .json de 32 Kio maximum requis.', 'Select a .json file up to 32 KiB.');
        } else {
          const profile = await file.text();
          if (importBatch !== report) return;
          // Keep personal snapshots on the device. The server validates every upload independently.
          const parsed = JSON.parse(profile);
          const response = parsed && Object.hasOwn(parsed, 'snapshot')
            ? { error: 'snapshot' }
            : await api('usenetImport', { profile });
          if (response.ok) {
            report.ids.push(response.id);
            message = tr('Profil importé.', 'Profile imported.');
          } else message = errors[response.error] || errors.invalid;
        }
      } catch (error) {
        message = error instanceof SyntaxError ? errors.invalid : tr('Import impossible. Vérifie la connexion.', 'Import failed. Check your connection.');
      }
      if (importBatch !== report) return;
      report.messages.push(file.name + ' · ' + message);
      showImportStatus();
    }
    if (report.ids.length) {
      report.messages.push(tr('Clique sur "Ajouter" ou sur "Configurer" pour un indexeur déjà actif.', 'Click "Add" or "Configure" for an active indexer.'));
    }
    report.running = false;
    showImportStatus();
    if (report.ids.length) {
      report.focus = true;
      if (!catalog.hidden) loadCatalog();
      await settings();
    }
  });
  config.addEventListener('submit', (e) => {
    e.preventDefault();
    toggleSite(new FormData(e.target).get('site'), true, e.target.querySelector('button'));
  });
  config.addEventListener('click', async (e) => {
    if (e.target.closest('[data-sources]')) window.tdObserve.selectPanel('settings');
    const button = e.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-import-profiles')) chooseProfiles();
    if (button.dataset.configure) showAccount(button.dataset.configure);
    if (
      button.dataset.remove &&
      confirm(
        button.hasAttribute('data-personal')
          ? tr('Supprimer la définition personnelle, les accès et l’abonnement enregistrés ?', 'Delete the custom definition, credentials and subscription?')
          : tr('Retirer ce compte et effacer ses accès et son abonnement enregistrés ?',
               'Remove this account and clear its saved credentials and subscription?'),
      )
    )
      await toggleSite(button.dataset.remove, false, button);
    if (button.hasAttribute('data-icons')) {
      const status = config.querySelector('[role=status]');
      button.disabled = true;
      status.textContent = tr('Récupération des logos…', 'Fetching logos…');
      try {
        const result = await api('usenetIcons', { force: true });
        status.textContent =
          tr('Logos disponibles', 'Available logos') + ' · ' + result.available + ' / ' + result.total;
      } catch {
        status.textContent = tr('Vérifie le proxy.', 'Check the proxy.');
      } finally {
        button.disabled = false;
      }
    }
  });
  window.tdUsenet = { open, dashboard, renderMixed, joined, combined, settings, loadCatalog, indexerEditor, hideProfiles };
})();
