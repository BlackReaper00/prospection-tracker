const STORAGE = {
  API_URL: 'prosp2027_api_url',
  API_TOKEN: 'prosp2027_api_token',
  CACHE: 'prosp2027_cache_v2'
};

// URL par défaut du backend Apps Script (aucune clé secrète stockée ici)
const DEFAULT_API_URL = 'https://script.google.com/macros/s/AKfycbyQ-WcuCae3cyhK-i66c5fQoiAk4biR0Jfu2-iWB5YT3SxcAtF4y_X-nuIvVKQNurjU/exec';

const STATUSES = ['À contacter', 'Envoyé', 'Relancé', 'Répondu', 'Entretien', 'Inscrit', 'Refus / Clos'];
const PIPELINES = ['interim', 'alternance', 'pmsmp'];
const PIPE_META = {
  interim: { title: '⚡ Intérim IT & Tertiaire', short: 'Intérim IT', icon: '⚡' },
  alternance: { title: '🎯 Alternance Sept. 2027', short: 'Alternance 2027', icon: '🎯' },
  pmsmp: { title: '🧪 Stage PMSMP', short: 'Stage PMSMP', icon: '🧪' }
};

const state = {
  view: 'cockpit',       // cockpit | interim | alternance | pmsmp | templates
  tab: 'interim',        // pipeline actif pour les opérations
  crmMode: 'table',      // table | kanban
  tplTab: 'interim',     // interim | alternance | pmsmp
  statusFilter: 'ALL',
  search: '',
  selectedIds: new Set(),
  sender: '',
  aiReady: false,
  today: new Date().toISOString().slice(0, 10),
  updatedAt: '',
  sentToday: 0,
  quota: 15,
  interim: [],
  alternance: [],
  pmsmp: [],
  ecoles: [],
  config: {},
  cvs: { interim: {}, alternance: {}, pmsmp: {} },
  activeMailItem: null,
  activeMailTab: 'interim',
  mailMode: 'initial',   // initial | relance | reply
  activeThreadItem: null,
  activeThreadTab: 'interim',
  batchItems: [],
  batchTab: 'interim',
  batchSendMode: 'send', // send | draft
  batchRunning: false,
  batchStopFlag: false
};

const $ = (id) => document.getElementById(id);

function getApiUrl() {
  return (localStorage.getItem(STORAGE.API_URL) || DEFAULT_API_URL || '').trim();
}

function getApiToken() {
  return (localStorage.getItem(STORAGE.API_TOKEN) || '').trim();
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg, type = '') {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast ' + type;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 4600);
}

async function apiPost(body) {
  const url = getApiUrl();
  const token = getApiToken();
  if (!url || !token) {
    openSettingsModal();
    throw new Error("Configure d'abord l'URL Apps Script et le code secret (⚙️).");
  }
  const res = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({ ...body, token })
  });
  const json = await res.json();
  if (json.status !== 'ok') {
    throw new Error(json.message || 'Erreur API Apps Script');
  }
  return json;
}

function isRelanceDue(item) {
  if (!item || item.Statut !== 'Envoyé' || !item.Date_Relance) return false;
  return String(item.Date_Relance).slice(0, 10) <= state.today;
}

function listForTab(tab) {
  if (tab === 'interim') return state.interim;
  if (tab === 'pmsmp') return state.pmsmp;
  return state.alternance;
}

function allTargetsTagged() {
  return [
    ...state.interim.map((item) => ({ tab: 'interim', item })),
    ...state.alternance.map((item) => ({ tab: 'alternance', item })),
    ...state.pmsmp.map((item) => ({ tab: 'pmsmp', item }))
  ];
}

function findItemInTab(tab, id) {
  return listForTab(tab).find((x) => x.ID === id);
}

function interpolate(tpl, item) {
  return String(tpl || '')
    .replace(/\{\{\s*Entreprise\s*\}\}/gi, item.Entreprise || '')
    .replace(/\{\{\s*Pole\s*\}\}/gi, item.Pole || 'informatique et systèmes');
}

function getTemplatePair(tab, isRelance) {
  const map = {
    interim: isRelance ? ['OBJET_INTERIM_RELANCE', 'CORPS_INTERIM_RELANCE'] : ['OBJET_INTERIM', 'CORPS_INTERIM'],
    alternance: isRelance ? ['OBJET_ALTERNANCE_RELANCE', 'CORPS_ALTERNANCE_RELANCE'] : ['OBJET_ALTERNANCE', 'CORPS_ALTERNANCE'],
    pmsmp: isRelance ? ['OBJET_PMSMP_RELANCE', 'CORPS_PMSMP_RELANCE'] : ['OBJET_PMSMP', 'CORPS_PMSMP']
  };
  const [ok, bk] = map[tab] || map.alternance;
  return { subject: state.config[ok] || '', body: state.config[bk] || '' };
}

function applyData(data) {
  state.sender = data.sender || '';
  state.aiReady = Boolean(data.aiReady);
  state.today = data.today || new Date().toISOString().slice(0, 10);
  state.updatedAt = data.updatedAt || '';
  state.sentToday = Number(data.sentToday || 0);
  state.quota = Number(data.quota || 15);
  state.interim = Array.isArray(data.interim) ? data.interim : [];
  state.alternance = Array.isArray(data.alternance) ? data.alternance : [];
  state.pmsmp = Array.isArray(data.pmsmp) ? data.pmsmp : [];
  state.ecoles = Array.isArray(data.ecoles) ? data.ecoles : [];
  state.config = data.config || {};
  state.cvs = data.cvs || { interim: {}, alternance: {}, pmsmp: {} };
  try {
    localStorage.setItem(STORAGE.CACHE, JSON.stringify(data));
  } catch {}
  renderAll();
}

async function loadBootstrap(silent = false) {
  if (!getApiUrl() || !getApiToken()) {
    renderAll();
    openSettingsModal();
    return;
  }
  try {
    const data = await apiPost({ action: 'bootstrap' });
    applyData(data);
    if (!silent) showToast('✅ Données synchronisées', 'ok');
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  }
}

// ===== NAVIGATION & RENDU GLOBAL =====
function setView(viewName, opts = {}) {
  state.view = viewName;
  if (PIPELINES.includes(viewName)) {
    if (state.tab !== viewName) {
      state.selectedIds.clear();
    }
    state.tab = viewName;
    if (opts.statusFilter !== undefined) state.statusFilter = opts.statusFilter;
    else if (!opts.keepFilter) state.statusFilter = 'ALL';
  }

  document.querySelectorAll('#sideNav .nav-tab, #mobileNav .mnav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === viewName);
  });

  $('view-cockpit').classList.toggle('active', viewName === 'cockpit');
  $('view-pipeline').classList.toggle('active', PIPELINES.includes(viewName));
  $('view-templates').classList.toggle('active', viewName === 'templates');

  if (viewName === 'templates') populateTemplatesForm();
  renderAll();
}

function renderAll() {
  renderChrome();
  if (state.view === 'cockpit') renderCockpit();
  if (PIPELINES.includes(state.view)) renderPipeline();
  if (state.view === 'templates') renderTemplatesMeta();
}

function renderChrome() {
  const senderTxt = state.sender || (getApiToken() ? 'En attente de synchro 🔄' : 'Non connecté ⚙️');
  $('senderBadge').textContent = senderTxt;
  $('mobileSenderBadge').textContent = state.sender || 'Studio CRM IA';

  $('countInterim').textContent = state.interim.length;
  $('countAlternance').textContent = state.alternance.length;
  $('countPmsmp').textContent = state.pmsmp.length;

  const all = allTargetsTagged();
  const posCount = all.filter((x) => ['Répondu', 'Entretien'].includes(x.item.Statut)).length;
  const alertEl = $('navReplyAlert');
  alertEl.textContent = posCount;
  alertEl.classList.toggle('hidden', posCount === 0);

  const qPill = $('sidebarQuotaPill');
  qPill.textContent = `📤 Envois : ${state.sentToday} / ${state.quota}`;
  qPill.className = 'sync-pill ' + (state.sentToday >= state.quota ? 'warn' : '');

  const aiPill = $('sidebarAiPill');
  if (state.aiReady) {
    aiPill.textContent = '🧠 Gemini IA : Actif';
    aiPill.className = 'ai-pill';
  } else {
    aiPill.textContent = '🧠 Gemini IA : À activer ⚙️';
    aiPill.className = 'ai-pill off';
  }
}

// ===== VUE 1 : COCKPIT =====
function renderCockpit() {
  const all = allTargetsTagged();
  const todo = all.filter((x) => x.item.Statut === 'À contacter');
  const relances = all.filter((x) => isRelanceDue(x.item));
  const sent = all.filter((x) => x.item.Statut === 'Envoyé' || x.item.Statut === 'Relancé');
  const positive = all.filter((x) => ['Répondu', 'Entretien', 'Inscrit'].includes(x.item.Statut));
  const contacted = all.filter((x) => x.item.Statut !== 'À contacter');
  const convRate = contacted.length ? Math.round((positive.length / contacted.length) * 100) : 0;

  $('cockpitSubtitle').textContent = state.updatedAt
    ? `Synchronisé à ${state.updatedAt} • ${all.length} cibles suivies sur 3 campagnes`
    : `Vue unifiée Intérim IT, Alternance Sept. 2027 & Stage PMSMP`;

  $('ckTodo').textContent = todo.length;
  $('ckTodoSub').textContent = `Intérim ${state.interim.filter((x) => x.Statut === 'À contacter').length} • Alt. ${state.alternance.filter((x) => x.Statut === 'À contacter').length} • PMSMP ${state.pmsmp.filter((x) => x.Statut === 'À contacter').length}`;

  $('ckRelance').textContent = relances.length;
  $('ckRelanceSub').textContent = relances.length ? `${relances.length} mail(s) à relancer aujourd'hui` : 'Aucune relance en retard';

  $('ckSent').textContent = sent.length;
  $('ckSentSub').textContent = `${state.sentToday}/${state.quota} envois consommés aujourd'hui`;

  $('ckPositive').textContent = positive.length;
  $('ckPositiveSub').textContent = `Taux de réponse : ${convRate} % (${contacted.length} contactées)`;

  // 1. Plan d'action du jour
  const actions = [];
  const interviews = all.filter((x) => x.item.Statut === 'Entretien' || x.item.Date_Entretien);
  const replied = all.filter((x) => x.item.Statut === 'Répondu');

  if (replied.length) {
    actions.push({
      cls: 'hot',
      title: `🔥 ${replied.length} réponse(s) humaine(s) à traiter`,
      sub: replied.slice(0, 3).map((x) => x.item.Entreprise).join(', '),
      btnLabel: 'Voir',
      onClick: () => setView(replied[0].tab, { statusFilter: 'Répondu' })
    });
  }
  if (relances.length) {
    const firstTab = relances[0].tab;
    actions.push({
      cls: 'urgent',
      title: `⏰ ${relances.length} relance(s) J+4 prête(s) à partir`,
      sub: `Relance groupée en 1 clic sur ${PIPE_META[firstTab].short}`,
      btnLabel: 'Relancer le lot',
      onClick: () => {
        setView(firstTab, { statusFilter: '__RELANCE_DUE__' });
        selectRelancesInCurrentTab();
        if (state.selectedIds.size) openBatchModal('send');
      }
    });
  }

  // Cibles prioritaires avec email par pipeline
  PIPELINES.forEach((tab) => {
    const ready = listForTab(tab).filter((x) => x.Statut === 'À contacter' && x.Email && x.Email.includes('@'));
    const high = ready.filter((x) => x.Priorite === 'Haute');
    if (ready.length) {
      actions.push({
        cls: '',
        title: `${PIPE_META[tab].icon} ${PIPE_META[tab].short} : ${ready.length} cible(s) email prête(s)`,
        sub: high.length ? `${high.length} en priorité Haute — envoi en lot disponible` : 'Prêtes pour un envoi en lot avec CV PDF',
        btnLabel: 'Préparer lot',
        onClick: () => {
          setView(tab, { statusFilter: 'À contacter' });
          selectPrioritiesInCurrentTab();
          if (state.selectedIds.size) openBatchModal('send');
        }
      });
    }
  });

  if (!state.aiReady && state.sender) {
    actions.push({
      cls: '',
      title: '🧠 Active le moteur Gemini IA (gratuit)',
      sub: 'Colle ta clé API Google AI Studio dans ⚙️ pour résumer tes réponses et personnaliser tes mails.',
      btnLabel: 'Configurer',
      onClick: () => openSettingsModal()
    });
  }

  const actionsEl = $('dailyActionsList');
  actionsEl.innerHTML = '';
  if (!actions.length) {
    actionsEl.innerHTML = `<div class="empty-state">✅ Toutes tes campagnes sont à jour ! Ajoute de nouvelles cibles ou lance un scan IA des réponses.</div>`;
  } else {
    actions.forEach((a) => {
      const row = document.createElement('div');
      row.className = 'action-row ' + a.cls;
      row.innerHTML = `
        <div>
          <div class="action-row-title">${esc(a.title)}</div>
          <div class="action-row-sub">${esc(a.sub)}</div>
        </div>
        <button class="btn-secondary btn-sm">${esc(a.btnLabel)}</button>
      `;
      row.querySelector('button').addEventListener('click', a.onClick);
      actionsEl.appendChild(row);
    });
  }

  // 2. Entonnoir de conversion
  const total = Math.max(all.length, 1);
  const steps = [
    { label: 'Cibles identifiées', count: all.length, color: '#3b82f6' },
    { label: 'Contactées (Envoyé +)', count: contacted.length, color: '#6366f1' },
    { label: 'Réponses positives', count: positive.length, color: '#8b5cf6' },
    { label: 'Entretiens obtenus', count: all.filter((x) => x.item.Statut === 'Entretien' || x.item.Statut === 'Inscrit').length, color: '#10b981' },
    { label: 'Inscrit / Signé', count: all.filter((x) => x.item.Statut === 'Inscrit').length, color: '#34d399' }
  ];
  $('funnelConvRate').textContent = `${convRate} % réponses`;
  $('funnelBars').innerHTML = steps.map((s) => {
    const pct = Math.round((s.count / total) * 100);
    return `
      <div class="funnel-step">
        <div class="funnel-meta">
          <span>${esc(s.label)}</span>
          <strong>${s.count} <span class="hint">(${pct}%)</span></strong>
        </div>
        <div class="funnel-track">
          <div class="funnel-fill" style="width:${Math.max(pct, s.count ? 4 : 0)}%;background:${s.color}"></div>
        </div>
      </div>`;
  }).join('');

  $('pipelineBreakdown').innerHTML = PIPELINES.map((tab) => {
    const rows = listForTab(tab);
    const done = rows.filter((x) => x.Statut !== 'À contacter').length;
    const pos = rows.filter((x) => ['Répondu', 'Entretien', 'Inscrit'].includes(x.Statut)).length;
    return `
      <div class="pb-chip" data-jump-tab="${tab}">
        <div class="pb-title">${PIPE_META[tab].icon} ${PIPE_META[tab].short}</div>
        <div class="pb-nums">${done}/${rows.length} envoyés • <span style="color:#34d399">${pos} rép.</span></div>
      </div>`;
  }).join('');

  $('pipelineBreakdown').querySelectorAll('[data-jump-tab]').forEach((el) => {
    el.addEventListener('click', () => setView(el.dataset.jumpTab));
  });

  // 3. Dernières réponses & résumés IA
  const aiItems = all
    .filter((x) => x.item.Resume_IA || ['Répondu', 'Entretien', 'Inscrit'].includes(x.item.Statut))
    .sort((a, b) => {
      const rank = { Entretien: 0, Répondu: 1, Inscrit: 2, Envoyé: 3, Relancé: 4, 'Refus / Clos': 5 };
      return (rank[a.item.Statut] ?? 9) - (rank[b.item.Statut] ?? 9);
    })
    .slice(0, 6);

  const repliesEl = $('cockpitRepliesList');
  if (!aiItems.length) {
    repliesEl.innerHTML = `<div class="empty-state">Aucune réponse analysée pour le moment.<br>Clique sur <b>📬 Analyser réponses (IA)</b> pour scanner ta boîte Gmail.</div>`;
  } else {
    repliesEl.innerHTML = aiItems.map(({ tab, item }) => `
      <div class="reply-card ${item.Statut === 'Entretien' ? 'st-entretien' : ''}">
        <div class="reply-card-head">
          <div class="reply-company">${esc(item.Entreprise)}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            <span class="badge badge-tab">${PIPE_META[tab].short}</span>
            <span class="badge ${item.Statut === 'Entretien' ? 'badge-interview' : 'badge-date'}">${esc(item.Statut)}</span>
          </div>
        </div>
        ${item.Resume_IA ? `<div class="reply-summary">🧠 ${esc(item.Resume_IA)}</div>` : `<div class="reply-summary hint">Pas encore résumé par l'IA — clique sur Re-scanner IA.</div>`}
        ${item.Action_IA ? `<div class="reply-action">👉 ${esc(item.Action_IA)}</div>` : ''}
        <div class="reply-foot">
          <button class="act-btn thread" data-ck-thread="${esc(item.ID)}" data-ck-tab="${tab}">💬 Fil & Prépa IA</button>
          <button class="act-btn mail" data-ck-mail="${esc(item.ID)}" data-ck-tab="${tab}">✉️ Répondre</button>
        </div>
      </div>
    `).join('');
  }

  // 4. Entretiens planifiés
  const intEl = $('cockpitInterviewsList');
  if (!interviews.length) {
    intEl.innerHTML = `<div class="empty-state">Aucun entretien planifié pour l'instant. Dès qu'un recruteur propose un créneau, il apparaîtra ici automatiquement !</div>`;
  } else {
    intEl.innerHTML = interviews.map(({ tab, item }) => `
      <div class="reply-card st-entretien">
        <div class="reply-card-head">
          <div class="reply-company">🎤 ${esc(item.Entreprise)}</div>
          <span class="badge badge-interview">${item.Date_Entretien ? '📅 ' + esc(item.Date_Entretien) : 'Date à fixer'}</span>
        </div>
        <div class="hint">${esc(item.Pole || PIPE_META[tab].short)} ${item.Ville_Acces ? '• ' + esc(item.Ville_Acces) : ''}</div>
        ${item.Resume_IA ? `<div class="reply-summary">${esc(item.Resume_IA)}</div>` : ''}
        <div class="reply-foot">
          <button class="btn-ai btn-sm" data-ck-prep="${esc(item.ID)}" data-ck-tab="${tab}">🎤 Préparer l'entretien (IA)</button>
          <button class="act-btn thread" data-ck-thread="${esc(item.ID)}" data-ck-tab="${tab}">💬 Fil Gmail</button>
        </div>
      </div>
    `).join('');
  }
}

// ===== VUE 2 : PIPELINE CRM =====
function getFilteredPipelineRows() {
  const q = state.search.trim().toLowerCase();
  const prioRank = { Haute: 0, Moyenne: 1, Basse: 2 };
  return listForTab(state.tab)
    .filter((item) => {
      if (state.statusFilter === '__RELANCE_DUE__') {
        if (!isRelanceDue(item)) return false;
      } else if (state.statusFilter === '__POSITIVE__') {
        if (!['Répondu', 'Entretien', 'Inscrit'].includes(item.Statut)) return false;
      } else if (state.statusFilter !== 'ALL') {
        if (item.Statut !== state.statusFilter) return false;
      }
      if (!q) return true;
      const hay = `${item.Entreprise} ${item.Pole} ${item.Ville_Acces} ${item.Email} ${item.Notes} ${item.Resume_IA} ${item.Action_IA} ${item.Statut}`.toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => {
      const ra = isRelanceDue(a) ? 0 : 1;
      const rb = isRelanceDue(b) ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return (prioRank[a.Priorite] ?? 9) - (prioRank[b.Priorite] ?? 9);
    });
}

function renderPipeline() {
  const meta = PIPE_META[state.tab];
  $('pipeTitle').textContent = meta.title;

  const cv = state.cvs[state.tab] || {};
  const cvEl = $('cvBadge');
  if (cv.ok) {
    cvEl.textContent = `📎 CV actif : ${cv.name} (${cv.sizeKb || '?'} Ko)`;
    cvEl.className = 'meta-pill ok';
  } else {
    cvEl.textContent = `⚠️ CV actif introuvable — vérifie l'ID Drive dans Modèles`;
    cvEl.className = 'meta-pill warn';
  }

  const qEl = $('quotaBadge');
  qEl.textContent = `📤 Envois aujourd'hui : ${state.sentToday} / ${state.quota}`;
  qEl.className = 'meta-pill ' + (state.sentToday >= state.quota ? 'warn' : 'ok');

  const list = listForTab(state.tab);
  $('kpiTodo').textContent = list.filter((x) => x.Statut === 'À contacter').length;
  $('kpiRelance').textContent = list.filter(isRelanceDue).length;
  $('kpiSent').textContent = list.filter((x) => x.Statut === 'Envoyé' || x.Statut === 'Relancé').length;
  $('kpiPositive').textContent = list.filter((x) => ['Répondu', 'Entretien', 'Inscrit'].includes(x.Statut)).length;

  document.querySelectorAll('#statusFilters .pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.status === state.statusFilter);
  });
  document.querySelectorAll('#crmViewToggle .vt-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === state.crmMode);
  });

  renderBatchBar();

  const filtered = getFilteredPipelineRows();
  $('crmTableWrap').classList.toggle('hidden', state.crmMode !== 'table');
  $('crmKanbanWrap').classList.toggle('hidden', state.crmMode !== 'kanban');

  if (state.crmMode === 'table') renderCrmTable(filtered);
  else renderCrmKanban(filtered);
}

function renderBatchBar() {
  const validSelected = [...state.selectedIds]
    .map((id) => findItemInTab(state.tab, id))
    .filter((x) => x && x.Email && x.Email.includes('@'));

  const bar = $('batchBar');
  if (!validSelected.length) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  const remaining = Math.max(0, state.quota - state.sentToday);
  $('batchCountLabel').textContent = `${validSelected.length} cible(s) sélectionnée(s) pour envoi groupé`;
  $('batchQuotaHint').textContent = validSelected.length > remaining
    ? `⚠️ Quota restant : ${remaining} (les suivants pourront passer en brouillons)`
    : `Quota restant aujourd'hui : ${remaining} mail(s)`;
  $('btnBatchSend').textContent = `🚀 Envoyer le lot (${validSelected.length})`;
  $('btnBatchDraft').textContent = `📝 Brouillons (${validSelected.length})`;
}

function renderCrmTable(rows) {
  const wrap = $('crmTableWrap');
  if (!rows.length) {
    wrap.innerHTML = !state.sender
      ? `<div class="empty-state">🔑 <b>Connexion requise</b><br><br>Clique sur <b>⚙️ API & IA Gemini</b> pour coller ton code secret (<code>API_TOKEN</code>).</div>`
      : `<div class="empty-state">Aucune fiche ne correspond à ce filtre.</div>`;
    return;
  }

  const selectableIds = rows.filter((r) => r.Email && r.Email.includes('@')).map((r) => r.ID);
  const allChecked = selectableIds.length > 0 && selectableIds.every((id) => state.selectedIds.has(id));

  const bodyHtml = rows.map((item) => {
    const due = isRelanceDue(item);
    const hasEmail = Boolean(item.Email && item.Email.includes('@'));
    const checked = state.selectedIds.has(item.ID);
    const statusOpts = STATUSES.map(
      (st) => `<option value="${esc(st)}" ${item.Statut === st ? 'selected' : ''}>${esc(st)}</option>`
    ).join('');

    const chips = [];
    if (item.Email) chips.push(`<span class="chip-link">✉️ ${esc(item.Email)}</span>`);
    if (item.Telephone) chips.push(`<a class="chip-link" href="tel:${esc(item.Telephone.replace(/\s+/g, ''))}">📞 ${esc(item.Telephone)}</a>`);
    if (item.Portail_URL) chips.push(`<a class="chip-link" href="${esc(item.Portail_URL)}" target="_blank" rel="noopener">🌐 Portail ↗</a>`);

    const aiBlock = item.Resume_IA
      ? `<div class="ai-cell-box">
           <div>🧠 ${esc(item.Resume_IA)}</div>
           ${item.Action_IA ? `<div class="ai-cell-action">👉 ${esc(item.Action_IA)}</div>` : ''}
         </div>`
      : '';

    return `
      <tr class="${due ? 'row-due' : ''} ${checked ? 'row-selected' : ''}" data-id="${esc(item.ID)}">
        <td style="width:38px">
          <input type="checkbox" class="crm-check" data-action="check" data-id="${esc(item.ID)}" ${checked ? 'checked' : ''} ${hasEmail ? '' : 'disabled title="Pas d\'email sur cette fiche"'}>
        </td>
        <td>
          <div class="cell-company">
            <span>${esc(item.Entreprise)}</span>
            <span class="badge prio-${esc(item.Priorite || 'Moyenne')}">${esc(item.Priorite || 'Moyenne')}</span>
          </div>
          <div class="cell-sub">${esc(item.Pole || 'Secteur non précisé')}${item.Ville_Acces ? ' • 📍 ' + esc(item.Ville_Acces) : ''}</div>
          ${chips.length ? `<div class="contact-links">${chips.join('')}</div>` : ''}
        </td>
        <td style="width:175px">
          <select class="status-select" data-action="status" data-id="${esc(item.ID)}" data-status="${esc(item.Statut)}">
            ${statusOpts}
          </select>
          <div style="display:flex;flex-direction:column;gap:4px;margin-top:6px;">
            ${due ? `<span class="badge badge-relance">⏰ Relance (${esc(item.Date_Relance)})</span>` : ''}
            ${item.Date_Envoi ? `<span class="badge badge-date">📤 ${esc(item.Date_Envoi)}</span>` : ''}
            ${item.Date_Entretien ? `<span class="badge badge-interview">📅 ${esc(item.Date_Entretien)}</span>` : ''}
          </div>
        </td>
        <td>
          ${aiBlock}
          ${item.Notes ? `<div class="notes-snippet">${esc(item.Notes)}</div>` : (!aiBlock ? `<span class="hint">—</span>` : '')}
        </td>
        <td style="width:210px">
          <div class="row-actions">
            ${hasEmail ? `<button class="act-btn mail" data-action="mail" data-id="${esc(item.ID)}" title="${due ? 'Relancer par mail' : 'Envoyer un mail + CV'}">${due ? '⏰ Relancer' : '✉️ Mail'}</button>` : ''}
            ${item.Portail_URL && item.Statut === 'À contacter' ? `<button class="act-btn portal" data-action="portal" data-id="${esc(item.ID)}" title="Ouvrir le portail et marquer Envoyé (+ relance J+4)">🌐 Postulé</button>` : ''}
            ${item.Thread_ID || item.Resume_IA || item.Statut === 'Entretien' ? `<button class="act-btn thread" data-action="thread" data-id="${esc(item.ID)}" title="Voir le fil Gmail & Préparer l'entretien IA">💬 Fil</button>` : ''}
            <button class="act-btn" data-action="edit" data-id="${esc(item.ID)}" title="Modifier la fiche">✏️</button>
            <button class="act-btn del" data-action="delete" data-id="${esc(item.ID)}" title="Supprimer">🗑️</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  wrap.innerHTML = `
    <table class="crm-table">
      <thead>
        <tr>
          <th style="width:38px"><input type="checkbox" class="crm-check" id="checkAllRows" ${allChecked ? 'checked' : ''} title="Tout sélectionner (fiches avec email)"></th>
          <th>Entreprise & Contact</th>
          <th>Statut & Suivi</th>
          <th>🧠 Analyse IA & Notes</th>
          <th style="text-align:right">Actions</th>
        </tr>
      </thead>
      <tbody>${bodyHtml}</tbody>
    </table>
  `;

  const master = $('checkAllRows');
  if (master) {
    master.addEventListener('change', () => {
      if (master.checked) selectableIds.forEach((id) => state.selectedIds.add(id));
      else selectableIds.forEach((id) => state.selectedIds.delete(id));
      renderPipeline();
    });
  }
}

function renderCrmKanban(rows) {
  const cols = [
    { key: 'todo', title: '🎯 À contacter', match: (s) => s === 'À contacter' },
    { key: 'pending', title: '📤 En cours / Relance', match: (s) => s === 'Envoyé' || s === 'Relancé' },
    { key: 'hot', title: '🔥 Réponses & Entretiens', match: (s) => s === 'Répondu' || s === 'Entretien' },
    { key: 'done', title: '🏁 Clôturé / Inscrit', match: (s) => s === 'Inscrit' || s === 'Refus / Clos' }
  ];

  $('crmKanbanWrap').innerHTML = cols.map((col) => {
    const items = rows.filter((r) => col.match(r.Statut));
    const cardsHtml = items.length ? items.map((item) => {
      const due = isRelanceDue(item);
      const statusOpts = STATUSES.map(
        (st) => `<option value="${esc(st)}" ${item.Statut === st ? 'selected' : ''}>${esc(st)}</option>`
      ).join('');
      return `
        <div class="kanban-card ${due ? 'due' : ''}" data-id="${esc(item.ID)}">
          <div style="display:flex;justify-content:space-between;gap:6px;align-items:flex-start;">
            <div class="kanban-card-title">${esc(item.Entreprise)}</div>
            <span class="badge prio-${esc(item.Priorite || 'Moyenne')}">${esc(item.Priorite || 'Moyenne')}</span>
          </div>
          <div class="hint">${esc(item.Pole || '')}</div>
          ${due ? `<span class="badge badge-relance" style="align-self:flex-start">⏰ Relance due</span>` : ''}
          ${item.Resume_IA ? `<div class="ai-cell-box" style="font-size:11.5px">🧠 ${esc(item.Resume_IA)}</div>` : ''}
          <div class="kanban-card-foot">
            <select class="status-select" data-action="status" data-id="${esc(item.ID)}" data-status="${esc(item.Statut)}">${statusOpts}</select>
            <div style="display:flex;gap:4px;">
              ${item.Email ? `<button class="act-btn mail" data-action="mail" data-id="${esc(item.ID)}">✉️</button>` : ''}
              ${item.Thread_ID || item.Resume_IA ? `<button class="act-btn thread" data-action="thread" data-id="${esc(item.ID)}">💬</button>` : ''}
              <button class="act-btn" data-action="edit" data-id="${esc(item.ID)}">✏️</button>
            </div>
          </div>
        </div>
      `;
    }).join('') : `<div class="hint" style="text-align:center;padding:18px 6px;">Vide</div>`;

    return `
      <div class="kanban-col">
        <div class="kanban-col-head">
          <span>${col.title}</span>
          <span class="nav-badge">${items.length}</span>
        </div>
        ${cardsHtml}
      </div>`;
  }).join('');
}

// ===== SÉLECTION RAPIDE & ENVOI EN LOT =====
function selectPrioritiesInCurrentTab() {
  const rows = listForTab(state.tab).filter((x) => x.Statut === 'À contacter' && x.Email && x.Email.includes('@'));
  const high = rows.filter((x) => x.Priorite === 'Haute');
  const pick = high.length ? high : rows;
  state.selectedIds.clear();
  pick.forEach((x) => state.selectedIds.add(x.ID));
  renderPipeline();
  showToast(pick.length ? `☑ ${pick.length} cible(s) prioritaire(s) sélectionnée(s)` : 'Aucune cible "À contacter" avec email dans cet onglet.', pick.length ? 'ok' : '');
}

function selectRelancesInCurrentTab() {
  const rows = listForTab(state.tab).filter((x) => isRelanceDue(x) && x.Email && x.Email.includes('@'));
  state.selectedIds.clear();
  rows.forEach((x) => state.selectedIds.add(x.ID));
  renderPipeline();
  showToast(rows.length ? `⏰ ${rows.length} relance(s) J+4 sélectionnée(s)` : 'Aucune relance J+4 due avec email dans cet onglet.', rows.length ? 'ok' : '');
}

function openBatchModal(initialMode = 'send') {
  const items = [...state.selectedIds]
    .map((id) => findItemInTab(state.tab, id))
    .filter((x) => x && x.Email && x.Email.includes('@'));

  if (!items.length) {
    showToast('Coche au moins une fiche possédant une adresse email.', 'err');
    return;
  }

  state.batchTab = state.tab;
  state.batchSendMode = initialMode;
  state.batchRunning = false;
  state.batchStopFlag = false;
  state.batchItems = items.map((item) => {
    const isRelance = item.Statut === 'Envoyé' || isRelanceDue(item);
    const tpl = getTemplatePair(state.tab, isRelance);
    return {
      item,
      isRelance,
      included: true,
      subject: interpolate(tpl.subject, item),
      body: interpolate(tpl.body, item),
      status: 'pending', // pending | sending | done | error
      statusMsg: 'En attente'
    };
  });

  const cv = state.cvs[state.tab] || {};
  $('batchCvLabel').textContent = cv.ok ? `Joindre ${cv.name}` : `Joindre le CV PDF actif`;
  $('batchAttachCv').checked = !state.batchItems.every((b) => b.isRelance);
  $('batchProgressWrap').classList.add('hidden');
  $('btnStopBatch').classList.add('hidden');
  $('btnRunBatch').disabled = false;
  updateBatchModeUI();
  renderBatchPreview();
  openModal('batchModal');
}

function updateBatchModeUI() {
  const isSend = state.batchSendMode === 'send';
  $('batchModeSend').classList.toggle('active', isSend);
  $('batchModeDraft').classList.toggle('active', !isSend);
  const activeCount = state.batchItems.filter((b) => b.included && b.status !== 'done').length;
  const rem = Math.max(0, state.quota - state.sentToday);
  $('batchModalTitle').textContent = isSend
    ? `🚀 Envoyer un lot de ${activeCount} mail(s)`
    : `📝 Créer ${activeCount} brouillon(s) Gmail`;
  $('batchModalSub').textContent = isSend
    ? `Pipeline ${PIPE_META[state.batchTab].short} • Quota restant : ${rem}/${state.quota} • Pause anti-spam 2,5 s`
    : `Pipeline ${PIPE_META[state.batchTab].short} • Aucun mail ne partira tant que tu ne valides pas dans Gmail`;
  $('btnRunBatch').textContent = isSend ? `🚀 Lancer l'envoi (${activeCount})` : `📝 Créer les brouillons (${activeCount})`;
}

function renderBatchPreview() {
  $('batchPreviewList').innerHTML = state.batchItems.map((b, idx) => `
    <div class="batch-item ${b.status}">
      <input type="checkbox" class="crm-check" data-batch-idx="${idx}" ${b.included ? 'checked' : ''} ${state.batchRunning ? 'disabled' : ''}>
      <div class="batch-item-main">
        <div class="batch-item-title">
          <span>${esc(b.item.Entreprise)}</span>
          <span class="badge ${b.isRelance ? 'badge-relance' : 'badge-tab'}">${b.isRelance ? 'Relance J+4' : '1er contact'}</span>
          <span class="hint">${esc(b.item.Email)}</span>
        </div>
        <div class="batch-item-sub">Objet : ${esc(b.subject)}</div>
      </div>
      <div class="batch-item-status">${esc(b.statusMsg)}</div>
    </div>
  `).join('');

  $('batchPreviewList').querySelectorAll('[data-batch-idx]').forEach((cb) => {
    cb.addEventListener('change', () => {
      state.batchItems[Number(cb.dataset.batchIdx)].included = cb.checked;
      updateBatchModeUI();
    });
  });
}

async function runBatchCampaign() {
  const queue = state.batchItems.filter((b) => b.included && b.status !== 'done');
  if (!queue.length) {
    showToast('Aucune cible active dans ce lot.', 'err');
    return;
  }
  const isSend = state.batchSendMode === 'send';
  const remaining = Math.max(0, state.quota - state.sentToday);
  if (isSend && queue.length > remaining) {
    if (!confirm(`Tu as ${queue.length} mails dans ce lot mais seulement ${remaining} envoi(s) restant(s) sur ton quota quotidien. Continuer jusqu'au quota ?`)) {
      return;
    }
  } else if (isSend) {
    if (!confirm(`Lancer l'envoi réel de ${queue.length} email(s) depuis ${state.sender || 'Gmail'} (espacés de 2,5 s) ?`)) {
      return;
    }
  }

  state.batchRunning = true;
  state.batchStopFlag = false;
  $('batchProgressWrap').classList.remove('hidden');
  $('btnRunBatch').disabled = true;
  $('btnStopBatch').classList.remove('hidden');

  const attachCv = $('batchAttachCv').checked;
  let okCount = 0;
  let errCount = 0;

  for (let i = 0; i < queue.length; i++) {
    if (state.batchStopFlag) break;
    const entry = queue[i];
    entry.status = 'sending';
    entry.statusMsg = '⏳ Envoi…';
    $('batchProgressLabel').textContent = `${isSend ? 'Envoi' : 'Brouillon'} : ${entry.item.Entreprise}…`;
    $('batchProgressCount').textContent = `${i} / ${queue.length}`;
    $('batchProgressFill').style.width = `${Math.round((i / queue.length) * 100)}%`;
    renderBatchPreview();

    try {
      const res = await apiPost({
        action: 'send_email',
        tab: state.batchTab,
        id: entry.item.ID,
        to: entry.item.Email,
        subject: entry.subject,
        body: entry.body,
        attachCv: entry.isRelance ? false : attachCv,
        mode: state.batchSendMode,
        isRelance: entry.isRelance
      });
      entry.status = 'done';
      entry.statusMsg = isSend ? '✅ Envoyé' : '📝 Brouillon OK';
      okCount++;
      if (isSend) {
        entry.item.Statut = res.newStatus;
        entry.item.Date_Envoi = res.dateEnvoi;
        entry.item.Date_Relance = res.dateRelance;
        if (res.threadId) entry.item.Thread_ID = res.threadId;
        state.sentToday = Number(res.sentToday || state.sentToday + 1);
        state.selectedIds.delete(entry.item.ID);
      }
    } catch (err) {
      entry.status = 'error';
      entry.statusMsg = '❌ ' + err.message.slice(0, 32);
      errCount++;
      if (/quota/i.test(err.message)) {
        state.batchStopFlag = true;
      }
    }

    $('batchProgressCount').textContent = `${i + 1} / ${queue.length}`;
    $('batchProgressFill').style.width = `${Math.round(((i + 1) / queue.length) * 100)}%`;
    renderBatchPreview();
    renderAll();

    // Pause anti-spam de 2,5 s entre chaque envoi réel
    if (i < queue.length - 1 && !state.batchStopFlag) {
      await new Promise((r) => setTimeout(r, isSend ? 2500 : 600));
    }
  }

  state.batchRunning = false;
  $('btnStopBatch').classList.add('hidden');
  $('btnRunBatch').disabled = false;
  $('batchProgressLabel').textContent = state.batchStopFlag
    ? `⏹ Arrêté (${okCount} réussi(s), ${errCount} erreur(s))`
    : `✅ Lot terminé (${okCount} réussi(s)${errCount ? ', ' + errCount + ' erreur(s)' : ''})`;
  updateBatchModeUI();
  showToast(`Lot terminé : ${okCount} ${isSend ? 'envoyé(s)' : 'brouillon(s)'}${errCount ? ', ' + errCount + ' erreur(s)' : ''}.`, errCount ? 'err' : 'ok');
}

// ===== COMPOSITEUR UNITAIRE + IA GEMINI =====
function fillEmailComposer(tab, item, mode) {
  state.mailMode = mode;
  $('segInitial').classList.toggle('active', mode === 'initial');
  $('segRelance').classList.toggle('active', mode === 'relance');
  $('segReply').classList.toggle('active', mode === 'reply');

  const hasThread = Boolean(item.Thread_ID);
  $('segReply').classList.toggle('hidden', !hasThread);
  $('btnAiReply').classList.toggle('hidden', !hasThread);

  $('mailTo').value = item.Email || '';
  if (mode === 'reply') {
    $('mailSubject').value = `Re: Candidature — ${item.Entreprise}`;
    $('mailBody').value = `Bonjour,\n\nJe vous remercie pour votre retour.\n\nJe reste disponible cette semaine pour échanger par téléphone ou en entretien.\n\nCordialement,\nPascal Fonseca`;
  } else {
    const tpl = getTemplatePair(tab, mode === 'relance');
    $('mailSubject').value = interpolate(tpl.subject, item);
    $('mailBody').value = interpolate(tpl.body, item);
  }

  const cv = state.cvs[tab] || {};
  $('mailCvLabel').textContent = cv.ok
    ? `Joindre automatiquement : ${cv.name} (${cv.sizeKb || '?'} Ko)`
    : `Joindre le CV PDF (vérifie l'ID Drive dans Modèles)`;
  $('mailAttachCv').checked = mode === 'initial';
}

function openEmailModal(tab, item, forcedMode = null) {
  state.activeMailItem = item;
  state.activeMailTab = tab;
  $('emailModalTitle').textContent = `Mail — ${item.Entreprise}`;
  $('emailModalSub').textContent = state.sender ? `Envoi depuis ${state.sender} (${PIPE_META[tab].short})` : PIPE_META[tab].short;

  const autoMode = forcedMode || (
    ['Répondu', 'Entretien'].includes(item.Statut) && item.Thread_ID
      ? 'reply'
      : (item.Statut === 'Envoyé' || isRelanceDue(item) ? 'relance' : 'initial')
  );
  fillEmailComposer(tab, item, autoMode);
  openModal('emailModal');
}

async function runAiEmailHelper(mode) {
  const item = state.activeMailItem;
  if (!item) return;
  const btn = mode === 'reply' ? $('btnAiReply') : $('btnAiPersonalize');
  const prevLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳ Gemini rédige…';
  try {
    const res = await apiPost({
      action: 'ai_draft',
      mode,
      tab: state.activeMailTab,
      id: item.ID,
      entreprise: item.Entreprise,
      pole: item.Pole,
      notes: item.Notes,
      subject: $('mailSubject').value,
      body: $('mailBody').value
    });
    if (res.subject) $('mailSubject').value = res.subject;
    if (res.body) $('mailBody').value = res.body;
    showToast(mode === 'reply' ? '✨ Réponse rédigée par Gemini IA !' : '✨ Mail personnalisé par Gemini IA !', 'ok');
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = prevLabel;
  }
}

async function dispatchEmail(mode) {
  const item = state.activeMailItem;
  const tab = state.activeMailTab;
  if (!item) return;
  const to = $('mailTo').value.trim();
  const subject = $('mailSubject').value.trim();
  const body = $('mailBody').value.trim();
  const attachCv = $('mailAttachCv').checked;

  if (!to || !to.includes('@')) {
    showToast("⚠️ Renseigne d'abord une adresse email valide.", 'err');
    $('mailTo').focus();
    return;
  }
  if (mode === 'send') {
    if (!confirm(`Envoyer ce mail à ${to}${attachCv ? ' avec ton CV PDF' : ''} depuis ${state.sender || 'Gmail'} ?`)) return;
  }

  $('btnSendMail').disabled = true;
  $('btnCreateDraft').disabled = true;

  try {
    if (to !== (item.Email || '').trim()) {
      await apiPost({ action: 'update', tab, item: { ID: item.ID, Email: to } });
      item.Email = to;
    }

    const res = await apiPost({
      action: 'send_email',
      tab,
      id: item.ID,
      to,
      subject,
      body,
      attachCv,
      mode,
      isRelance: state.mailMode === 'relance',
      replyInThread: state.mailMode === 'reply' || state.mailMode === 'relance'
    });

    if (mode === 'draft') {
      showToast(`📝 Brouillon créé dans Gmail${res.cvAttached ? ' (+ ' + res.cvAttached + ')' : ''} !`, 'ok');
    } else {
      if (!['Répondu', 'Entretien', 'Inscrit'].includes(item.Statut)) {
        item.Statut = res.newStatus;
        item.Date_Relance = res.dateRelance;
      }
      if (!item.Date_Envoi) item.Date_Envoi = res.dateEnvoi;
      if (res.threadId) item.Thread_ID = res.threadId;
      state.sentToday = Number(res.sentToday || state.sentToday + 1);
      renderAll();
      showToast(`🚀 Mail envoyé à ${to}${res.cvAttached ? '\n📎 ' + res.cvAttached : ''}`, 'ok');
    }
    closeModal('emailModal');
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  } finally {
    $('btnSendMail').disabled = false;
    $('btnCreateDraft').disabled = false;
  }
}

// ===== FIL GMAIL + ANALYSE IA + PRÉPA ENTRETIEN =====
async function openThreadModal(tab, item, autoPrep = false) {
  state.activeThreadItem = item;
  state.activeThreadTab = tab;
  $('threadModalTitle').textContent = `💬 ${item.Entreprise}`;
  $('threadModalSub').textContent = `${PIPE_META[tab].short} • Statut : ${item.Statut}${item.Email ? ' • ' + item.Email : ''}`;
  $('threadInterviewDate').value = item.Date_Entretien || '';
  $('interviewPrepBox').classList.add('hidden');
  $('interviewPrepBox').innerHTML = '';

  $('threadAiBox').innerHTML = item.Resume_IA
    ? `<div><strong>🧠 Résumé IA :</strong> ${esc(item.Resume_IA)}</div>
       ${item.Action_IA ? `<div style="margin-top:6px;color:#c4b5fd;"><strong>👉 Prochaine action :</strong> ${esc(item.Action_IA)}</div>` : ''}`
    : `<span class="hint">Aucun résumé IA enregistré sur cette fiche. Clique sur <b>📬 Analyser réponses (IA)</b> pour l'analyser automatiquement.</span>`;

  $('threadMessages').innerHTML = `<div class="empty-state">⏳ Chargement du fil Gmail…</div>`;
  openModal('threadModal');

  if (autoPrep) triggerInterviewPrep();

  try {
    const res = await apiPost({ action: 'get_thread', tab, id: item.ID });
    const msgs = res.messages || [];
    if (!msgs.length) {
      $('threadMessages').innerHTML = `<div class="empty-state">Aucun fil Gmail lié à cette fiche pour le moment.</div>`;
    } else {
      $('threadMessages').innerHTML = msgs.map((m) => `
        <div class="msg-bubble ${m.isMe ? 'me' : ''}">
          <div class="msg-meta">
            <strong>${m.isMe ? 'Moi (Pascal)' : esc(m.from)}</strong>
            <span>${esc(m.date)}</span>
          </div>
          <div class="msg-body">${esc(m.body)}</div>
        </div>
      `).join('');
    }
  } catch (err) {
    $('threadMessages').innerHTML = `<div class="empty-state">❌ ${esc(err.message)}</div>`;
  }
}

async function triggerInterviewPrep() {
  const item = state.activeThreadItem;
  if (!item) return;
  const btn = $('btnPrepInterview');
  const box = $('interviewPrepBox');
  btn.disabled = true;
  btn.textContent = '⏳ Gemini prépare ton brief…';
  box.classList.remove('hidden');
  box.innerHTML = `<div class="hint">🧠 Génération du pitch 30s et des questions recruteur sur-mesure…</div>`;
  try {
    const res = await apiPost({
      action: 'ai_draft',
      mode: 'interview_prep',
      tab: state.activeThreadTab,
      id: item.ID,
      entreprise: item.Entreprise,
      pole: item.Pole,
      notes: item.Notes || item.Resume_IA
    });
    const p = res.prep || {};
    box.innerHTML = `
      <div><h4>🎯 Pitch 30 secondes</h4><div>${esc(p.pitch || '')}</div></div>
      <div><h4>💪 Points forts à placer</h4><ul>${(p.points || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
      <div><h4>❓ Questions intelligentes à poser</h4><ul>${(p.questions || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
      ${p.vigilance ? `<div><h4>⚠️ Point de vigilance</h4><div>${esc(p.vigilance)}</div></div>` : ''}
    `;
  } catch (err) {
    box.innerHTML = `<div style="color:#fca5a5">❌ ${esc(err.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "🎤 Préparer l'entretien (IA)";
  }
}

// ===== SCAN IA DES RÉPONSES GMAIL =====
async function runCheckReplies(force = false) {
  const btns = [$('btnCheckReplies'), $('btnMobileCheckReplies'), $('btnCockpitAnalyze'), $('btnCockpitScanForce')].filter(Boolean);
  btns.forEach((b) => (b.disabled = true));
  const prevCta = $('btnCheckReplies').textContent;
  $('btnCheckReplies').textContent = '⏳ Scan Gmail + IA…';

  try {
    const res = await apiPost({ action: 'check_replies', force });
    await loadBootstrap(true);

    if (res.repliesFound > 0) {
      $('repliesModalTitle').textContent = `🧠 ${res.repliesFound} réponse(s) analysée(s)`;
      $('repliesModalSub').textContent = `${res.aiUsed ? 'Analyse Gemini Flash' : 'Analyse locale (active Gemini dans ⚙️ pour les résumés IA)'}${res.autoIgnored ? ` • ${res.autoIgnored} accusé(s) automatique(s) filtré(s)` : ''}`;
      $('repliesReportList').innerHTML = (res.updated || []).map((u) => `
        <div class="reply-card ${u.statut === 'Entretien' ? 'st-entretien' : ''}">
          <div class="reply-card-head">
            <div class="reply-company">${esc(u.entreprise)}</div>
            <div style="display:flex;gap:5px;">
              <span class="badge badge-tab">${PIPE_META[u.tab]?.short || u.tab}</span>
              <span class="badge ${u.statut === 'Entretien' ? 'badge-interview' : 'badge-date'}">${esc(u.statut)}</span>
            </div>
          </div>
          <div class="reply-summary">🧠 ${esc(u.resume)}</div>
          ${u.action ? `<div class="reply-action">👉 ${esc(u.action)}</div>` : ''}
        </div>
      `).join('');
      openModal('repliesModal');
    } else {
      const autoMsg = res.autoIgnored ? ` (${res.autoIgnored} accusé(s) automatique(s) filtré(s))` : '';
      showToast(`📬 Aucune nouvelle réponse humaine détectée${autoMsg}.`, 'ok');
    }
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  } finally {
    $('btnCheckReplies').textContent = prevCta;
    btns.forEach((b) => (b.disabled = false));
  }
}

// ===== VUE 3 : MODÈLES & CV =====
function populateTemplatesForm() {
  const c = state.config || {};
  $('cfgCvInterim').value = c.CV_INTERIM_ID || '';
  $('cfgCvAlternance').value = c.CV_ALTERNANCE_ID || '';
  $('cfgQuota').value = c.QUOTA_JOUR || '15';
  $('cfgDelai').value = c.DELAI_RELANCE_JOURS || '4';
  $('cfgObjInt').value = c.OBJET_INTERIM || '';
  $('cfgBodyInt').value = c.CORPS_INTERIM || '';
  $('cfgObjIntRel').value = c.OBJET_INTERIM_RELANCE || '';
  $('cfgBodyIntRel').value = c.CORPS_INTERIM_RELANCE || '';
  $('cfgObjAlt').value = c.OBJET_ALTERNANCE || '';
  $('cfgBodyAlt').value = c.CORPS_ALTERNANCE || '';
  $('cfgObjAltRel').value = c.OBJET_ALTERNANCE_RELANCE || '';
  $('cfgBodyAltRel').value = c.CORPS_ALTERNANCE_RELANCE || '';
  $('cfgObjPms').value = c.OBJET_PMSMP || '';
  $('cfgBodyPms').value = c.CORPS_PMSMP || '';
  $('cfgObjPmsRel').value = c.OBJET_PMSMP_RELANCE || '';
  $('cfgBodyPmsRel').value = c.CORPS_PMSMP_RELANCE || '';
  renderTemplatesMeta();
}

function renderTemplatesMeta() {
  const ci = state.cvs.interim || {};
  const ca = state.cvs.alternance || {};
  $('tplCvIntMeta').innerHTML = ci.ok
    ? `<span style="color:#6ee7b7">✅ ${esc(ci.name)} (${ci.sizeKb || '?'} Ko)</span>`
    : `<span style="color:#fcd34d">⚠️ Fichier non vérifié</span>`;
  $('tplCvAltMeta').innerHTML = ca.ok
    ? `<span style="color:#6ee7b7">✅ ${esc(ca.name)} (${ca.sizeKb || '?'} Ko)</span>`
    : `<span style="color:#fcd34d">⚠️ Fichier non vérifié</span>`;
}

// ===== ÉDITION, ÉCOLES, PARAMÈTRES & EXPORT CSV =====
function openEditModal(item = null) {
  const newLabel = `Nouvelle cible — ${PIPE_META[state.tab].short}`;
  $('editModalTitle').textContent = item ? `Modifier — ${item.Entreprise}` : newLabel;
  $('editId').value = item ? item.ID : '';
  $('editEntreprise').value = item ? item.Entreprise : '';
  $('editPriorite').value = item ? (item.Priorite || 'Moyenne') : 'Haute';
  $('editPole').value = item ? item.Pole : '';
  $('editVille').value = item ? item.Ville_Acces : '';
  $('editEmail').value = item ? item.Email : '';
  $('editTel').value = item ? item.Telephone : '';
  $('editPortail').value = item ? item.Portail_URL : '';
  $('editStatut').value = item ? (item.Statut || 'À contacter') : 'À contacter';
  $('editDateEntretien').value = item ? (item.Date_Entretien || '') : '';
  $('editNotes').value = item ? item.Notes : '';
  $('editResumeIa').value = item ? (item.Resume_IA || '') : '';
  $('editActionIa').value = item ? (item.Action_IA || '') : '';
  openModal('editModal');
}

function openSchoolsModal() {
  const list = [...(state.ecoles || [])].sort((a, b) => {
    const aOk = /admis/i.test(a['Avancement / Réponse'] || '') ? 0 : 1;
    const bOk = /admis/i.test(b['Avancement / Réponse'] || '') ? 0 : 1;
    return aOk - bOk;
  });
  $('schoolsList').innerHTML = list.length
    ? list.map((ec) => {
        const nom = ec['Nom École / Entreprise'] || 'École';
        const av = ec['Avancement / Réponse'] || ec['Statut'] || '';
        const admis = /admis/i.test(av);
        const tel = ec['Téléphone Direct'] || '';
        const email = ec['Email'] || '';
        const notes = ec['Notes & Contact Direct'] || '';
        const ville = ec['Ville / Infos'] || '';
        return `
          <div class="school-item ${admis ? 'admitted' : ''}">
            <div class="school-top">
              <strong>${admis ? '🏆 ' : ''}${esc(nom)}</strong>
              <span class="badge ${admis ? 'badge-interview' : 'badge-date'}">${esc(av)}</span>
            </div>
            <div class="hint">${esc(ec['Formation / Poste'] || '')}</div>
            ${ville ? `<div class="hint">📍 ${esc(ville)}</div>` : ''}
            <div class="contact-links">
              ${email && email.includes('@') ? `<span class="chip-link">✉️ ${esc(email)}</span>` : ''}
              ${tel ? `<a class="chip-link" href="tel:${esc(tel.replace(/\s+/g, ''))}">📞 ${esc(tel)}</a>` : ''}
            </div>
            ${notes ? `<div class="notes-snippet">${esc(notes)}</div>` : ''}
          </div>`;
      }).join('')
    : '<div class="empty-state">Archive écoles vide.</div>';
  openModal('schoolsModal');
}

function openSettingsModal() {
  $('cfgApiUrl').value = getApiUrl() || DEFAULT_API_URL;
  $('cfgApiToken').value = getApiToken();
  $('cfgGeminiKey').value = '';
  const st = $('settingsAiStatus');
  if (state.aiReady) {
    st.textContent = '✅ Active';
    st.className = 'badge badge-interview';
  } else {
    st.textContent = '⚠️ Non configurée';
    st.className = 'badge badge-relance';
  }
  openModal('settingsModal');
}

function exportCsv() {
  const rows = PIPELINES.includes(state.view)
    ? listForTab(state.tab).map((item) => ({ Campagne: PIPE_META[state.tab].short, ...item }))
    : allTargetsTagged().map(({ tab, item }) => ({ Campagne: PIPE_META[tab].short, ...item }));

  if (!rows.length) {
    showToast('Aucune donnée à exporter.', 'err');
    return;
  }
  const cols = ['Campagne', 'ID', 'Priorite', 'Entreprise', 'Pole', 'Ville_Acces', 'Email', 'Telephone', 'Portail_URL', 'Statut', 'Date_Envoi', 'Date_Relance', 'Date_Entretien', 'Resume_IA', 'Action_IA', 'Notes'];
  const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '\uFEFF' + [cols.join(';'), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(';'))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `prospection-2027-${state.today}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast(`📥 ${rows.length} fiches exportées en CSV`, 'ok');
}

function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) { $(id).classList.add('hidden'); }

// ===== WIRING EVENTS =====
document.querySelectorAll('#sideNav .nav-tab, #mobileNav .mnav-btn').forEach((btn) => {
  btn.addEventListener('click', () => setView(btn.dataset.view));
});

document.querySelectorAll('[data-cockpit-jump]').forEach((card) => {
  card.addEventListener('click', () => {
    const type = card.dataset.cockpitJump;
    const filterMap = { todo: 'À contacter', relance: '__RELANCE_DUE__', sent: 'Envoyé', positive: '__POSITIVE__' };
    const firstNonEmpty = PIPELINES.find((t) => listForTab(t).length > 0) || 'interim';
    setView(firstNonEmpty, { statusFilter: filterMap[type] || 'ALL' });
  });
});

$('btnCockpitQuickBatch').addEventListener('click', () => {
  const targetTab = PIPELINES.find((t) =>
    listForTab(t).some((x) => x.Statut === 'À contacter' && x.Email && x.Email.includes('@'))
  ) || 'interim';
  setView(targetTab, { statusFilter: 'À contacter' });
  selectPrioritiesInCurrentTab();
  if (state.selectedIds.size) openBatchModal('send');
});

$('btnCheckReplies').addEventListener('click', () => runCheckReplies(false));
$('btnMobileCheckReplies').addEventListener('click', () => runCheckReplies(false));
$('btnCockpitAnalyze').addEventListener('click', () => runCheckReplies(false));
$('btnCockpitScanForce').addEventListener('click', () => runCheckReplies(true));

$('btnRefresh').addEventListener('click', () => loadBootstrap(false));
$('btnMobileRefresh').addEventListener('click', () => loadBootstrap(false));
$('btnSettings').addEventListener('click', openSettingsModal);
$('btnMobileSettings').addEventListener('click', openSettingsModal);
$('btnSchools').addEventListener('click', openSchoolsModal);
$('btnExportCsv').addEventListener('click', exportCsv);

// Cockpit dynamic reply & interview buttons
$('view-cockpit').addEventListener('click', (e) => {
  const thBtn = e.target.closest('[data-ck-thread]');
  if (thBtn) {
    const item = findItemInTab(thBtn.dataset.ckTab, thBtn.dataset.ckThread);
    if (item) openThreadModal(thBtn.dataset.ckTab, item, false);
    return;
  }
  const prepBtn = e.target.closest('[data-ck-prep]');
  if (prepBtn) {
    const item = findItemInTab(prepBtn.dataset.ckTab, prepBtn.dataset.ckPrep);
    if (item) openThreadModal(prepBtn.dataset.ckTab, item, true);
    return;
  }
  const mailBtn = e.target.closest('[data-ck-mail]');
  if (mailBtn) {
    const item = findItemInTab(mailBtn.dataset.ckTab, mailBtn.dataset.ckMail);
    if (item) openEmailModal(mailBtn.dataset.ckTab, item);
  }
});

// Pipeline controls
$('crmViewToggle').addEventListener('click', (e) => {
  const b = e.target.closest('.vt-btn');
  if (!b) return;
  state.crmMode = b.dataset.mode;
  renderPipeline();
});

document.querySelectorAll('#view-pipeline .kpi-card').forEach((card) => {
  card.addEventListener('click', () => {
    state.statusFilter = card.dataset.quickFilter;
    renderPipeline();
  });
});

$('statusFilters').addEventListener('click', (e) => {
  const p = e.target.closest('.pill');
  if (!p) return;
  state.statusFilter = p.dataset.status;
  renderPipeline();
});

$('searchInput').addEventListener('input', (e) => {
  if (e.target.hasAttribute('readonly')) {
    e.target.value = '';
    return;
  }
  state.search = e.target.value;
  renderPipeline();
});

$('btnAddTarget').addEventListener('click', () => openEditModal(null));
$('btnSelectPriorities').addEventListener('click', selectPrioritiesInCurrentTab);
$('btnSelectRelances').addEventListener('click', selectRelancesInCurrentTab);
$('btnBatchSend').addEventListener('click', () => openBatchModal('send'));
$('btnBatchDraft').addEventListener('click', () => openBatchModal('draft'));
$('btnBatchClear').addEventListener('click', () => {
  state.selectedIds.clear();
  renderPipeline();
});

// Table & Kanban actions (delegated)
async function handlePipelineChange(e) {
  const cb = e.target.closest('[data-action="check"]');
  if (cb) {
    if (cb.checked) state.selectedIds.add(cb.dataset.id);
    else state.selectedIds.delete(cb.dataset.id);
    renderPipeline();
    return;
  }
  const sel = e.target.closest('[data-action="status"]');
  if (!sel) return;
  const item = findItemInTab(state.tab, sel.dataset.id);
  if (!item) return;
  const prev = item.Statut;
  const next = sel.value;
  item.Statut = next;
  sel.dataset.status = next;
  renderAll();
  try {
    await apiPost({ action: 'update', tab: state.tab, item: { ID: item.ID, Statut: next } });
    showToast(`Statut mis à jour : ${next}`, 'ok');
  } catch (err) {
    item.Statut = prev;
    renderAll();
    showToast('❌ ' + err.message, 'err');
  }
}

async function handlePipelineClick(e) {
  const btn = e.target.closest('[data-action]');
  if (!btn || btn.dataset.action === 'status' || btn.dataset.action === 'check') return;
  const item = findItemInTab(state.tab, btn.dataset.id);
  if (!item) return;

  if (btn.dataset.action === 'mail') openEmailModal(state.tab, item);
  if (btn.dataset.action === 'thread') openThreadModal(state.tab, item, false);
  if (btn.dataset.action === 'edit') openEditModal(item);

  if (btn.dataset.action === 'portal') {
    if (item.Portail_URL) window.open(item.Portail_URL, '_blank', 'noopener');
    try {
      const res = await apiPost({ action: 'mark_portal_applied', tab: state.tab, id: item.ID });
      item.Statut = 'Envoyé';
      item.Date_Envoi = res.dateEnvoi;
      item.Date_Relance = res.dateRelance;
      renderAll();
      showToast(`🌐 ${item.Entreprise} marqué "Envoyé" (relance prévue le ${res.dateRelance})`, 'ok');
    } catch (err) {
      showToast('❌ ' + err.message, 'err');
    }
  }

  if (btn.dataset.action === 'delete') {
    if (!confirm(`Supprimer "${item.Entreprise}" de la base ?`)) return;
    try {
      await apiPost({ action: 'delete', tab: state.tab, id: item.ID });
      if (state.tab === 'interim') state.interim = state.interim.filter((x) => x.ID !== item.ID);
      else if (state.tab === 'pmsmp') state.pmsmp = state.pmsmp.filter((x) => x.ID !== item.ID);
      else state.alternance = state.alternance.filter((x) => x.ID !== item.ID);
      state.selectedIds.delete(item.ID);
      renderAll();
      showToast('🗑️ Fiche supprimée', 'ok');
    } catch (err) {
      showToast('❌ ' + err.message, 'err');
    }
  }
}

$('crmTableWrap').addEventListener('change', handlePipelineChange);
$('crmTableWrap').addEventListener('click', handlePipelineClick);
$('crmKanbanWrap').addEventListener('change', handlePipelineChange);
$('crmKanbanWrap').addEventListener('click', handlePipelineClick);

// Templates tabs & save
$('tplTabs').addEventListener('click', (e) => {
  const t = e.target.closest('.tpl-tab');
  if (!t) return;
  state.tplTab = t.dataset.tpl;
  document.querySelectorAll('.tpl-tab').forEach((b) => b.classList.toggle('active', b.dataset.tpl === state.tplTab));
  document.querySelectorAll('.tpl-pane').forEach((p) => p.classList.toggle('active', p.id === 'tplPane-' + state.tplTab));
});

$('btnSaveConfig').addEventListener('click', async () => {
  const btn = $('btnSaveConfig');
  btn.disabled = true;
  try {
    await apiPost({
      action: 'save_config',
      config: {
        CV_INTERIM_ID: $('cfgCvInterim').value.trim(),
        CV_ALTERNANCE_ID: $('cfgCvAlternance').value.trim(),
        QUOTA_JOUR: $('cfgQuota').value.trim(),
        DELAI_RELANCE_JOURS: $('cfgDelai').value.trim(),
        OBJET_INTERIM: $('cfgObjInt').value.trim(),
        CORPS_INTERIM: $('cfgBodyInt').value.trim(),
        OBJET_INTERIM_RELANCE: $('cfgObjIntRel').value.trim(),
        CORPS_INTERIM_RELANCE: $('cfgBodyIntRel').value.trim(),
        OBJET_ALTERNANCE: $('cfgObjAlt').value.trim(),
        CORPS_ALTERNANCE: $('cfgBodyAlt').value.trim(),
        OBJET_ALTERNANCE_RELANCE: $('cfgObjAltRel').value.trim(),
        CORPS_ALTERNANCE_RELANCE: $('cfgBodyAltRel').value.trim(),
        OBJET_PMSMP: $('cfgObjPms').value.trim(),
        CORPS_PMSMP: $('cfgBodyPms').value.trim(),
        OBJET_PMSMP_RELANCE: $('cfgObjPmsRel').value.trim(),
        CORPS_PMSMP_RELANCE: $('cfgBodyPmsRel').value.trim()
      }
    });
    showToast('💾 Modèles & CV enregistrés', 'ok');
    await loadBootstrap(true);
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  } finally {
    btn.disabled = false;
  }
});

// Email composer events
$('segInitial').addEventListener('click', () => state.activeMailItem && fillEmailComposer(state.activeMailTab, state.activeMailItem, 'initial'));
$('segRelance').addEventListener('click', () => state.activeMailItem && fillEmailComposer(state.activeMailTab, state.activeMailItem, 'relance'));
$('segReply').addEventListener('click', () => state.activeMailItem && fillEmailComposer(state.activeMailTab, state.activeMailItem, 'reply'));
$('btnAiPersonalize').addEventListener('click', () => runAiEmailHelper('personalize'));
$('btnAiReply').addEventListener('click', () => runAiEmailHelper('reply'));
$('btnSendMail').addEventListener('click', () => dispatchEmail('send'));
$('btnCreateDraft').addEventListener('click', () => dispatchEmail('draft'));
$('btnCopyMail').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(`Objet : ${$('mailSubject').value}\n\n${$('mailBody').value}`);
    showToast('📋 Objet + message copiés !', 'ok');
  } catch {
    showToast('Impossible de copier automatiquement.', 'err');
  }
});

// Batch modal events
$('batchModeSend').addEventListener('click', () => {
  if (state.batchRunning) return;
  state.batchSendMode = 'send';
  updateBatchModeUI();
});
$('batchModeDraft').addEventListener('click', () => {
  if (state.batchRunning) return;
  state.batchSendMode = 'draft';
  updateBatchModeUI();
});
$('btnRunBatch').addEventListener('click', runBatchCampaign);
$('btnStopBatch').addEventListener('click', () => { state.batchStopFlag = true; });
$('btnCancelBatch').addEventListener('click', () => {
  if (state.batchRunning) {
    showToast('Clique sur ⏹ Arrêter avant de fermer.', 'err');
    return;
  }
  closeModal('batchModal');
});

// Thread modal events
$('btnPrepInterview').addEventListener('click', triggerInterviewPrep);
$('btnSaveInterviewDate').addEventListener('click', async () => {
  const item = state.activeThreadItem;
  if (!item) return;
  const dateVal = $('threadInterviewDate').value;
  try {
    const patch = { ID: item.ID, Date_Entretien: dateVal };
    if (dateVal && !['Entretien', 'Inscrit'].includes(item.Statut)) patch.Statut = 'Entretien';
    await apiPost({ action: 'update', tab: state.activeThreadTab, item: patch });
    item.Date_Entretien = dateVal;
    if (patch.Statut) item.Statut = patch.Statut;
    renderAll();
    showToast(dateVal ? `📅 Entretien enregistré le ${dateVal}` : 'Date effacée', 'ok');
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  }
});
$('btnReplyFromThread').addEventListener('click', () => {
  const item = state.activeThreadItem;
  const tab = state.activeThreadTab;
  if (!item) return;
  closeModal('threadModal');
  openEmailModal(tab, item, item.Thread_ID ? 'reply' : 'initial');
});

// Edit form submit
$('editForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('editId').value.trim();
  const item = {
    ID: id,
    Entreprise: $('editEntreprise').value.trim(),
    Priorite: $('editPriorite').value,
    Pole: $('editPole').value.trim(),
    Ville_Acces: $('editVille').value.trim(),
    Email: $('editEmail').value.trim(),
    Telephone: $('editTel').value.trim(),
    Portail_URL: $('editPortail').value.trim(),
    Statut: $('editStatut').value,
    Date_Entretien: $('editDateEntretien').value,
    Notes: $('editNotes').value.trim(),
    Resume_IA: $('editResumeIa').value.trim(),
    Action_IA: $('editActionIa').value.trim()
  };
  const btn = $('btnSaveTarget');
  btn.disabled = true;
  try {
    if (id) {
      await apiPost({ action: 'update', tab: state.tab, item });
      showToast('✅ Fiche mise à jour', 'ok');
    } else {
      await apiPost({ action: 'add', tab: state.tab, item });
      showToast('✅ Nouvelle cible ajoutée', 'ok');
    }
    closeModal('editModal');
    await loadBootstrap(true);
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  } finally {
    btn.disabled = false;
  }
});

// Settings API & Gemini key
$('btnSaveApi').addEventListener('click', async () => {
  const url = $('cfgApiUrl').value.trim();
  const token = $('cfgApiToken').value.trim();
  if (!url || !token) {
    showToast('Renseigne les deux champs.', 'err');
    return;
  }
  localStorage.setItem(STORAGE.API_URL, url);
  localStorage.setItem(STORAGE.API_TOKEN, token);
  closeModal('settingsModal');
  await loadBootstrap(false);
});

$('btnSaveGeminiKey').addEventListener('click', async () => {
  const key = $('cfgGeminiKey').value.trim();
  if (!key) {
    showToast('Colle ta clé API Gemini (AQ.… ou AIza…) avant de valider.', 'err');
    return;
  }
  const btn = $('btnSaveGeminiKey');
  btn.disabled = true;
  btn.textContent = '⏳ Test de la clé…';
  try {
    await apiPost({ action: 'set_gemini_key', apiKey: key });
    state.aiReady = true;
    $('cfgGeminiKey').value = '';
    renderChrome();
    openSettingsModal();
    showToast('🧠 Gemini IA activé et vérifié côté serveur !', 'ok');
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Activer & Tester Gemini IA';
  }
});

$('btnClearGeminiKey').addEventListener('click', async () => {
  if (!confirm('Retirer la clé Gemini IA du backend Apps Script ?')) return;
  try {
    await apiPost({ action: 'set_gemini_key', apiKey: '' });
    state.aiReady = false;
    renderChrome();
    openSettingsModal();
    showToast('Clé Gemini retirée.', '');
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  }
});

// Modal close wiring
document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.close === 'batchModal' && state.batchRunning) {
      showToast('Clique sur ⏹ Arrêter avant de fermer.', 'err');
      return;
    }
    closeModal(btn.dataset.close);
  });
});

document.querySelectorAll('.modal-backdrop').forEach((bg) => {
  bg.addEventListener('click', (e) => {
    if (e.target !== bg) return;
    if (bg.id === 'batchModal' && state.batchRunning) return;
    bg.classList.add('hidden');
  });
});

// ===== INIT =====
$('searchInput').value = '';
state.search = '';
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

try {
  const cached = JSON.parse(localStorage.getItem(STORAGE.CACHE) || 'null');
  if (cached) applyData(cached);
} catch {}

loadBootstrap(true);
