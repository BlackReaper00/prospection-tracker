const STORAGE = {
  API_URL: 'prosp2027_api_url',
  API_TOKEN: 'prosp2027_api_token',
  CACHE: 'prosp2027_cache_v1'
};

// URL par défaut du backend Apps Script (le code secret API_TOKEN reste strictement en localStorage)
const DEFAULT_API_URL = 'https://script.google.com/macros/s/AKfycbyQ-WcuCae3cyhK-i66c5fQoiAk4biR0Jfu2-iWB5YT3SxcAtF4y_X-nuIvVKQNurjU/exec';

const STATUSES = ['À contacter', 'Envoyé', 'Relancé', 'Répondu', 'Entretien', 'Inscrit', 'Refus / Clos'];

const state = {
  tab: 'interim',
  statusFilter: 'ALL',
  search: '',
  sender: '',
  today: new Date().toISOString().slice(0, 10),
  sentToday: 0,
  quota: 15,
  interim: [],
  alternance: [],
  pmsmp: [],
  ecoles: [],
  config: {},
  cvs: { interim: {}, alternance: {}, pmsmp: {} },
  activeMailItem: null,
  mailIsRelance: false
};

const $ = (id) => document.getElementById(id);

function getApiUrl() {
  return (localStorage.getItem(STORAGE.API_URL) || DEFAULT_API_URL || '').trim();
}

function getApiToken() {
  return (localStorage.getItem(STORAGE.API_TOKEN) || '').trim();
}

function showToast(msg, type = '') {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast ' + type;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 4200);
}

async function apiPost(body) {
  const url = getApiUrl();
  const token = getApiToken();
  if (!url || !token) {
    openModal('settingsModal');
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

function currentList() {
  if (state.tab === 'interim') return state.interim;
  if (state.tab === 'pmsmp') return state.pmsmp;
  return state.alternance;
}

function applyData(data) {
  state.sender = data.sender || '';
  state.today = data.today || new Date().toISOString().slice(0, 10);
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
    $('cardsList').innerHTML = `<div class="empty-state">Clique sur <b>⚙️</b> en haut à droite pour connecter ton backend Apps Script.</div>`;
    openModal('settingsModal');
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

function renderAll() {
  $('senderBadge').textContent = state.sender
    ? `Expéditeur Gmail : ${state.sender}`
    : (getApiToken() ? 'En attente de connexion — clique sur 🔄' : 'Non connecté — clique sur ⚙️ pour entrer ton code secret');

  $('countInterim').textContent = state.interim.length;
  $('countAlternance').textContent = state.alternance.length;
  $('countPmsmp').textContent = state.pmsmp.length;

  document.querySelectorAll('.mode-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.tab);
  });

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

  const list = currentList();
  $('kpiTodo').textContent = list.filter((x) => x.Statut === 'À contacter').length;
  $('kpiRelance').textContent = list.filter(isRelanceDue).length;
  $('kpiSent').textContent = list.filter((x) => x.Statut === 'Envoyé' || x.Statut === 'Relancé').length;
  $('kpiPositive').textContent = list.filter((x) => ['Répondu', 'Entretien', 'Inscrit'].includes(x.Statut)).length;

  document.querySelectorAll('#statusFilters .pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.status === state.statusFilter);
  });

  renderCards();
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderCards() {
  const q = state.search.trim().toLowerCase();
  const prioRank = { Haute: 0, Moyenne: 1, Basse: 2 };

  const filtered = currentList()
    .filter((item) => {
      if (state.statusFilter === '__RELANCE_DUE__') {
        if (!isRelanceDue(item)) return false;
      } else if (state.statusFilter === '__POSITIVE__') {
        if (!['Répondu', 'Entretien', 'Inscrit'].includes(item.Statut)) return false;
      } else if (state.statusFilter !== 'ALL') {
        if (item.Statut !== state.statusFilter) return false;
      }
      if (!q) return true;
      const hay = `${item.Entreprise} ${item.Pole} ${item.Ville_Acces} ${item.Email} ${item.Notes} ${item.Statut}`.toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => {
      const ra = isRelanceDue(a) ? 0 : 1;
      const rb = isRelanceDue(b) ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return (prioRank[a.Priorite] ?? 9) - (prioRank[b.Priorite] ?? 9);
    });

  if (!filtered.length) {
    $('cardsList').innerHTML = !state.sender
      ? `<div class="empty-state">🔑 <b>Connexion requise</b><br><br>Clique sur <b>⚙️</b> en haut à droite et colle ton code secret (<code>API_TOKEN</code>) pour charger tes 30 cibles et tes CV PDF.<br><br><button class="btn-primary" onclick="document.getElementById('btnSettings').click()">⚙️ Entrer mon code secret</button></div>`
      : `<div class="empty-state">Aucune fiche ne correspond à ce filtre.</div>`;
    return;
  }

  $('cardsList').innerHTML = filtered.map((item) => {
    const due = isRelanceDue(item);
    const statusOpts = STATUSES.map(
      (st) => `<option value="${esc(st)}" ${item.Statut === st ? 'selected' : ''}>${esc(st)}</option>`
    ).join('');

    const contacts = [];
    if (item.Email) {
      contacts.push(`<span class="chip-link">✉️ ${esc(item.Email)}</span>`);
    }
    if (item.Telephone) {
      const cleanTel = item.Telephone.replace(/\s+/g, '');
      contacts.push(`<a class="chip-link" href="tel:${esc(cleanTel)}">📞 ${esc(item.Telephone)}</a>`);
    }
    if (item.Portail_URL) {
      contacts.push(`<a class="chip-link" href="${esc(item.Portail_URL)}" target="_blank" rel="noopener">🌐 Portail ↗</a>`);
    }

    const mailBtnLabel = due
      ? '⏰ Relancer + CV'
      : item.Email
        ? '✉️ Mail + CV'
        : '✉️ Préparer mail';

    return `
      <article class="card ${due ? 'relance-due' : ''}" data-id="${esc(item.ID)}">
        <div class="card-top">
          <div>
            <h3 class="card-title">${esc(item.Entreprise)}</h3>
            <div class="card-pole">${esc(item.Pole || 'Secteur non précisé')}</div>
          </div>
          <select class="status-select" data-action="status" data-id="${esc(item.ID)}" data-status="${esc(item.Statut)}">
            ${statusOpts}
          </select>
        </div>

        <div class="badge-row">
          <span class="badge prio-${esc(item.Priorite || 'Moyenne')}">${esc(item.Priorite || 'Moyenne')}</span>
          ${due ? `<span class="badge badge-relance">⏰ Relance due (${esc(item.Date_Relance)})</span>` : ''}
          ${item.Date_Envoi ? `<span class="badge badge-date">Envoyé : ${esc(item.Date_Envoi)}</span>` : ''}
        </div>

        <div class="card-meta">
          ${item.Ville_Acces ? `<div>📍 ${esc(item.Ville_Acces)}</div>` : ''}
          ${contacts.length ? `<div class="contact-links">${contacts.join('')}</div>` : ''}
        </div>

        ${item.Notes ? `<div class="card-notes">${esc(item.Notes)}</div>` : ''}

        <div class="card-actions">
          <button class="btn-emerald btn-mail" data-action="mail" data-id="${esc(item.ID)}">${mailBtnLabel}</button>
          <button class="btn-secondary" data-action="edit" data-id="${esc(item.ID)}" title="Modifier">✏️</button>
          <button class="btn-danger" data-action="delete" data-id="${esc(item.ID)}" title="Supprimer">🗑️</button>
        </div>
      </article>
    `;
  }).join('');
}

function findItem(id) {
  return currentList().find((x) => x.ID === id);
}

function interpolate(tpl, item) {
  return String(tpl || '')
    .replace(/\{\{\s*Entreprise\s*\}\}/gi, item.Entreprise || '')
    .replace(/\{\{\s*Pole\s*\}\}/gi, item.Pole || 'informatique et tertiaire');
}

function fillEmailComposer(item, isRelance) {
  state.mailIsRelance = isRelance;
  $('segInitial').classList.toggle('active', !isRelance);
  $('segRelance').classList.toggle('active', isRelance);

  const keyMap = {
    interim: isRelance ? ['OBJET_INTERIM_RELANCE', 'CORPS_INTERIM_RELANCE'] : ['OBJET_INTERIM', 'CORPS_INTERIM'],
    alternance: isRelance ? ['OBJET_ALTERNANCE_RELANCE', 'CORPS_ALTERNANCE_RELANCE'] : ['OBJET_ALTERNANCE', 'CORPS_ALTERNANCE'],
    pmsmp: isRelance ? ['OBJET_PMSMP_RELANCE', 'CORPS_PMSMP_RELANCE'] : ['OBJET_PMSMP', 'CORPS_PMSMP']
  };
  const [objKey, bodyKey] = keyMap[state.tab] || keyMap.alternance;

  $('mailTo').value = item.Email || '';
  $('mailSubject').value = interpolate(state.config[objKey] || '', item);
  $('mailBody').value = interpolate(state.config[bodyKey] || '', item);

  const cv = state.cvs[state.tab] || {};
  $('mailCvLabel').textContent = cv.ok
    ? `Joindre automatiquement : ${cv.name} (${cv.sizeKb || '?'} Ko)`
    : `Joindre le CV PDF (vérifie l'ID Drive dans Modèles)`;
  $('mailAttachCv').checked = !isRelance;
}

function openEmailModal(item) {
  state.activeMailItem = item;
  $('emailModalTitle').textContent = `Mail — ${item.Entreprise}`;
  $('emailModalSub').textContent = state.sender
    ? `Envoi depuis ${state.sender}`
    : `Envoi via ton compte Apps Script`;
  const defaultRelance = item.Statut === 'Envoyé' || isRelanceDue(item);
  fillEmailComposer(item, defaultRelance);
  openModal('emailModal');
}

async function dispatchEmail(mode) {
  const item = state.activeMailItem;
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
    const ok = confirm(`Envoyer ce mail à ${to}${attachCv ? ' avec ton CV PDF' : ''} depuis ${state.sender || 'Gmail'} ?`);
    if (!ok) return;
  }

  const sendBtn = $('btnSendMail');
  const draftBtn = $('btnCreateDraft');
  sendBtn.disabled = true;
  draftBtn.disabled = true;

  try {
    // Sauvegarder l'email dans la fiche si l'utilisateur vient de l'ajouter
    if (to !== (item.Email || '').trim()) {
      await apiPost({ action: 'update', tab: state.tab, item: { ID: item.ID, Email: to } });
      item.Email = to;
    }

    const res = await apiPost({
      action: 'send_email',
      tab: state.tab,
      id: item.ID,
      to,
      subject,
      body,
      attachCv,
      mode,
      isRelance: state.mailIsRelance
    });

    if (mode === 'draft') {
      showToast(`📝 Brouillon créé dans Gmail${res.cvAttached ? ' (+ ' + res.cvAttached + ')' : ''} !`, 'ok');
    } else {
      item.Statut = res.newStatus;
      item.Date_Envoi = res.dateEnvoi;
      item.Date_Relance = res.dateRelance;
      if (res.threadId) item.Thread_ID = res.threadId;
      state.sentToday = Number(res.sentToday || state.sentToday + 1);
      renderAll();
      showToast(`🚀 Mail envoyé à ${to}${res.cvAttached ? '\n📎 ' + res.cvAttached : ''}`, 'ok');
    }
    closeModal('emailModal');
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  } finally {
    sendBtn.disabled = false;
    draftBtn.disabled = false;
  }
}

function openEditModal(item = null) {
  const newLabel = state.tab === 'interim'
    ? 'Nouvelle agence Intérim'
    : (state.tab === 'pmsmp' ? 'Nouvelle cible Stage PMSMP' : 'Nouvelle entreprise Alternance');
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
  $('editNotes').value = item ? item.Notes : '';
  openModal('editModal');
}

function openTemplatesModal() {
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
  openModal('templatesModal');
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
              <span class="badge ${admis ? 'prio-Basse' : 'badge-date'}" style="${admis ? 'background:var(--emerald-soft);color:#6ee7b7;' : ''}">${esc(av)}</span>
            </div>
            <div class="hint">${esc(ec['Formation / Poste'] || '')}</div>
            ${ville ? `<div class="hint">📍 ${esc(ville)}</div>` : ''}
            <div class="contact-links">
              ${email && email.includes('@') ? `<span class="chip-link">✉️ ${esc(email)}</span>` : ''}
              ${tel ? `<a class="chip-link" href="tel:${esc(tel.replace(/\s+/g, ''))}">📞 ${esc(tel)}</a>` : ''}
            </div>
            ${notes ? `<div class="card-notes">${esc(notes)}</div>` : ''}
          </div>`;
      }).join('')
    : '<div class="empty-state">Archive écoles vide (pense à mettre à jour le déploiement Apps Script si tu viens de l\'ajouter).</div>';
  openModal('schoolsModal');
}

function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) { $(id).classList.add('hidden'); }

// ===== EVENTS =====
document.querySelectorAll('.mode-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.tab = btn.dataset.tab;
    state.statusFilter = 'ALL';
    renderAll();
  });
});

document.querySelectorAll('.kpi-card').forEach((card) => {
  card.addEventListener('click', () => {
    state.statusFilter = card.dataset.quickFilter;
    renderAll();
  });
});

$('statusFilters').addEventListener('click', (e) => {
  const pill = e.target.closest('.pill');
  if (!pill) return;
  state.statusFilter = pill.dataset.status;
  renderAll();
});

$('searchInput').addEventListener('input', (e) => {
  if (e.target.hasAttribute('readonly')) {
    e.target.value = '';
    return;
  }
  state.search = e.target.value;
  renderCards();
});

$('btnAddTarget').addEventListener('click', () => openEditModal(null));
$('btnSchools').addEventListener('click', openSchoolsModal);
$('btnRefresh').addEventListener('click', () => loadBootstrap(false));
$('btnTemplates').addEventListener('click', openTemplatesModal);
$('btnSettings').addEventListener('click', () => {
  $('cfgApiUrl').value = DEFAULT_API_URL || getApiUrl();
  $('cfgApiToken').value = getApiToken();
  openModal('settingsModal');
});

$('btnCheckReplies').addEventListener('click', async () => {
  const btn = $('btnCheckReplies');
  btn.disabled = true;
  try {
    const res = await apiPost({ action: 'check_replies' });
    if (res.repliesFound > 0) {
      showToast(`🎉 ${res.repliesFound} nouvelle(s) réponse(s) détectée(s) !`, 'ok');
      await loadBootstrap(true);
    } else {
      showToast('📬 Aucune nouvelle réponse détectée sur les fils suivis.', '');
    }
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  } finally {
    btn.disabled = false;
  }
});

$('cardsList').addEventListener('change', async (e) => {
  const sel = e.target.closest('[data-action="status"]');
  if (!sel) return;
  const item = findItem(sel.dataset.id);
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
});

$('cardsList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn || btn.dataset.action === 'status') return;
  const item = findItem(btn.dataset.id);
  if (!item) return;

  if (btn.dataset.action === 'mail') openEmailModal(item);
  if (btn.dataset.action === 'edit') openEditModal(item);
  if (btn.dataset.action === 'delete') {
    if (!confirm(`Supprimer "${item.Entreprise}" de la liste ?`)) return;
    try {
      await apiPost({ action: 'delete', tab: state.tab, id: item.ID });
      if (state.tab === 'interim') state.interim = state.interim.filter((x) => x.ID !== item.ID);
      else if (state.tab === 'pmsmp') state.pmsmp = state.pmsmp.filter((x) => x.ID !== item.ID);
      else state.alternance = state.alternance.filter((x) => x.ID !== item.ID);
      renderAll();
      showToast('🗑️ Fiche supprimée', 'ok');
    } catch (err) {
      showToast('❌ ' + err.message, 'err');
    }
  }
});

$('segInitial').addEventListener('click', () => state.activeMailItem && fillEmailComposer(state.activeMailItem, false));
$('segRelance').addEventListener('click', () => state.activeMailItem && fillEmailComposer(state.activeMailItem, true));
$('btnSendMail').addEventListener('click', () => dispatchEmail('send'));
$('btnCreateDraft').addEventListener('click', () => dispatchEmail('draft'));
$('btnCopyMail').addEventListener('click', async () => {
  const txt = `Objet : ${$('mailSubject').value}\n\n${$('mailBody').value}`;
  try {
    await navigator.clipboard.writeText(txt);
    showToast('📋 Objet + message copiés !', 'ok');
  } catch {
    showToast('Impossible de copier automatiquement.', 'err');
  }
});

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
    Notes: $('editNotes').value.trim()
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
    showToast('💾 Modèles & configuration enregistrés', 'ok');
    closeModal('templatesModal');
    await loadBootstrap(true);
  } catch (err) {
    showToast('❌ ' + err.message, 'err');
  } finally {
    btn.disabled = false;
  }
});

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

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => closeModal(btn.dataset.close));
});

document.querySelectorAll('.modal-backdrop').forEach((bg) => {
  bg.addEventListener('click', (e) => {
    if (e.target === bg) bg.classList.add('hidden');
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
