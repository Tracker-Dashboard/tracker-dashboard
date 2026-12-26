// Le filtre reste actif entre les trois vues, sans modifier l'ordre enregistré.
let prioritiesOnly = false;
let compactId = null;
const detail = document.getElementById('compact-detail');
const smallDashboard = matchMedia('(max-width: 1050px)');

function priorityReasons(stat) {
  const reasons = [];
  if (siteState(stat) === 'maintenance') return ['Maintenance'];
  if (stat.loginError) reasons.push('Échec de connexion');
  else if (stat.status === 'error') reasons.push('Échec de synchronisation');
  if (stat.stale) reasons.push('Données anciennes');
  const limits = [betaSettings.globalAlerts, betaSettings.trackerAlerts?.[stat.id]].filter(Boolean);
  if (limits.some(a => a.sessionEnabled && Date.now() - Date.parse(stat.lastLoginAt) > a.sessionDays * 86400000)) {
    reasons.push('Session ancienne');
  }
  if (stat.status === 'ok') {
    const f = stat.fields || {};
    const ratio = Number(computedRatio(f) ?? NaN);
    if (!isRatiolessTracker(stat) && Number.isFinite(ratio)
        && limits.some(a => a.ratioEnabled && ratio < a.ratioThreshold)) reasons.push('Ratio sous le seuil');
    const buffer = hasStatValue(f.bufferBytes) ? Number(f.bufferBytes)
      : hasStatValue(f.uploadedBytes) && hasStatValue(f.downloadedBytes)
        ? Number(f.uploadedBytes) - Number(f.downloadedBytes) : NaN;
    if (limits.some(a => a.bufferEnabled && buffer < a.bufferThresholdGo * 1e9)) reasons.push('Buffer sous le seuil');
  }
  return reasons;
}

function filterPriorities(stats) {
  const matches = stats.filter(stat => priorityReasons(stat).length);
  document.querySelector('#priorities b').textContent = matches.length;
  return prioritiesOnly ? matches : stats;
}

function togglePriorities() {
  prioritiesOnly = !prioritiesOnly;
  document.getElementById('priorities').setAttribute('aria-pressed', String(prioritiesOnly));
  renderGrid();
}

function priorityFlag(stat) {
  const label = escapeHtml(priorityReasons(stat).map(tdT).join(' · '));
  return label ? `<span class="priority-flag" role="img" aria-label="${label}" title="${label}"></span>` : '';
}

const trends = new Map();
let trendRequest;

function invalidateTrends() {
  trendRequest?.abort();
  trendRequest = null;
  trends.clear();
}

async function loadCompactTrends() {
  if (trendRequest || presentationMode) return;
  const controller = trendRequest = new AbortController();
  try {
    const response = await fetch('/api/dashboard/trends', { signal: controller.signal });
    if (!response.ok) throw new Error(String(response.status));
    const { points } = await response.json();
    if (controller.signal.aborted) return;
    for (const point of points || []) {
      if (!trends.has(point.id)) trends.set(point.id, []);
      trends.get(point.id).push(point);
    }
    // Ne pas reconstruire les boutons pendant une interaction clavier.
    document.querySelectorAll('.compact-spark[data-id]').forEach(el => {
      el.innerHTML = ratioPlot(el.dataset.id);
    });
    if (compactId) document.getElementById('compact-chart').innerHTML = ratioPlot(compactId, true);
  } catch (error) {
    if (!controller.signal.aborted) console.warn('Historique indisponible', error);
  }
}

function ratioPlot(id, large = false) {
  return compactPlot(trends.get(id) || [], large);
}

function compactPlot(points, large = false) {
  if (points.length < 2) return large ? '<small>Historique insuffisant</small>' : '';
  const values = points.map(p => p.ratio);
  const min = Math.min(...values), max = Math.max(...values);
  const width = large ? 300 : 112, height = large ? 114 : 38;
  const first = Date.parse(points[0].day);
  const duration = Date.parse(points.at(-1).day) - first;
  const path = points.map(p => {
    const x = 3 + (width - 6) * (Date.parse(p.day) - first) / duration;
    const y = min === max ? height / 2 : 4 + (height - 8) * (max - p.ratio) / (max - min);
    return x.toFixed(1) + ',' + y.toFixed(1);
  }).join(' ');
  const date = p => new Date(p.day).toLocaleDateString(tdLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const svg = `<svg viewBox="0 0 ${width} ${height}" aria-hidden="true">
    <polyline fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" points="${path}"/>
  </svg>`;
  return large ? `<div class="plot-scale"><span>${formatRatio(max)}</span><span>${formatRatio(min)}</span></div>
    ${svg}<div class="plot-dates"><span>${date(points[0])}</span><span>${date(points.at(-1))}</span></div>` : svg;
}

function compactBytes(value) {
  return escapeHtml(Array.isArray(value) ? value.join(' ') : value);
}

function ratioWarning(stat) {
  return priorityReasons(stat).includes('Ratio sous le seuil') ? 'ratio-warning' : '';
}

function compactRatio(stat) {
  return isRatiolessTracker(stat) ? 'Ratioless' : formatRatio(computedRatio(stat.fields || {}));
}

function renderCompact(stat) {
  const f = stat.fields || {};
  const id = escapeHtml(stat.id);
  return `<button type="button" class="compact-card" data-id="${id}" aria-controls="compact-detail"
      aria-expanded="${compactId === stat.id}" onclick="selectCompact(this.dataset.id)">
    <span class="compact-head">${trackerLogo(stat.id)}${priorityFlag(stat)}<strong>${escapeHtml(stat.name)}</strong></span>
    <span class="compact-middle"><span><small>Ratio</small><b class="${ratioWarning(stat)}">${compactRatio(stat)}</b></span>
      <span class="compact-spark" data-id="${id}">${ratioPlot(stat.id)}</span></span>
    <span class="compact-foot"><span>Buffer <b>${compactBytes(formatBuffer(f, stat.byteUnit))}</b></span>
      <span>Seed <b>${escapeHtml(formatCount(hasStatValue(f.seeding) ? f.seeding : stat.qbitSeeding))}</b></span></span>
  </button>`;
}

function closeCompact(restore = true) {
  const selected = document.querySelector('.compact-card[data-id][aria-expanded="true"]');
  compactId = null;
  detail.close();
  selected?.setAttribute('aria-expanded', 'false');
  if (restore) selected?.focus({ preventScroll: true });
}

function selectCompact(id) {
  if (compactId === id) return closeCompact();
  compactId = id;
  document.querySelectorAll('.compact-card[data-id]').forEach(card => {
    card.setAttribute('aria-expanded', String(card.dataset.id === id));
  });
  showCompactDetail(latestSortedStats.find(stat => stat.id === id));
  detail.scrollTop = 0;
}

function syncCompact(stats) {
  const active = viewMode === 'compact' && currentView === 'dashboard';
  if (active && stats.length) loadCompactTrends();
  if (!compactId) return;
  const stat = active && stats.find(item => item.id === compactId);
  if (stat) showCompactDetail(stat);
  else closeCompact(false);
}

function showCompactDetail(stat) {
  const f = stat.fields || {};
  const row = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  document.getElementById('compact-title').innerHTML = trackerName(stat);
  const refresh = detail.querySelector('.compact-refresh');
  if (refresh.dataset.tracker !== stat.id) {
    // Une réponse tardive de l'ancien tracker ne doit pas modifier le nouveau bouton.
    const next = refresh.cloneNode(false);
    next.dataset.tracker = stat.id;
    next.disabled = false;
    next.textContent = 'Actualiser';
    refresh.replaceWith(next);
  }
  document.getElementById('compact-content').innerHTML = `
    ${priorityReasons(stat).map(reason => `<p class="compact-reason">${reason}</p>`).join('')}
    <strong class="compact-ratio ${ratioWarning(stat)}">${compactRatio(stat)}</strong>
    ${isRatiolessTracker(stat) ? '' : '<div>Ratio (30 derniers jours)</div>'}
    <div id="compact-chart" ${isRatiolessTracker(stat) ? 'hidden' : ''}>${ratioPlot(stat.id, true)}</div>
    <dl>
      ${row('Buffer', compactBytes(formatBuffer(f, stat.byteUnit)))}
      ${row('Upload', compactBytes(formatBytes(f.uploadedBytes, stat.byteUnit)))}
      ${row('Download', compactBytes(formatBytes(f.downloadedBytes, stat.byteUnit)))}
      ${row('Seeding site', escapeHtml(formatCount(f.seeding)))}
      ${row('Seeding client', escapeHtml(formatCount(stat.qbitSeeding)))}
      ${row('Bonus', escapeHtml(formatPoints(f.seedBonus ?? f.points)))}
      ${row('Dernier DL', lastDownloadText(stat))}
    </dl>
    <a href="${escapeHtml(routeHash('fiche', stat.id))}" onclick="closeCompact(false)">Ouvrir la fiche du tracker</a>`;
  if (!detail.open) {
    if (smallDashboard.matches) detail.showModal();
    else detail.show();
  }
}

detail.addEventListener('cancel', event => { event.preventDefault(); closeCompact(); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && detail.open && !detail.matches(':modal') && !document.querySelector('dialog:modal')) closeCompact();
});
smallDashboard.addEventListener('change', () => {
  if (!detail.open) return;
  detail.close();
  if (smallDashboard.matches) detail.showModal();
  else detail.show();
});
