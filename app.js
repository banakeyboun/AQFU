"use strict";

const TYPES = ["Pièce de fréquentiel", "Analyse complète", "Analyse par fonction"];
const TYPE_LABELS = {"Pièce de fréquentiel":"Fréquentiel", "Analyse complète":"Complète", "Analyse par fonction":"Fonction"};
const RESULTS = ["CONFORME", "DANS LE BE", "NON CONFORME"];
const RESULT_CLASS = {"CONFORME":"ok", "DANS LE BE":"be", "NON CONFORME":"no"};
const TABS = {fab:["▦", "Fabricant"], qua:["◉", "Qualité"], his:["◷", "Historique"], cfg:["⚙", "Configuration"]};
const TABLES = {at:"ateliers", li:"lignes", cu:"centres"};
const LABELS = {oui_non:"Oui / Non", choix:"Choix", texte:"Texte libre"};
const state = {
  tab:"fab", requests:[], config:{ateliers:[], lignes:[], centres:[], questions:[]},
  filters:{fab:{}, qua:{}, his:{}}, form:{at:"", li:"", cu:"", ty:TYPES[0], ar:false, co:""},
  selected:null, connected:false, busy:false, session:null,
  configView:{section:"organisation", atelier:null, ligne:null}
};
const $ = id => document.getElementById(id);
const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const ordered = rows => [...rows].sort((a,b) => (a.ordre - b.ordre) || String(a.id).localeCompare(String(b.id), "fr", {numeric:true}));
const same = (a,b) => String(a) === String(b);
const find = (rows,id) => rows.find(row => same(row.id,id));
const dateTime = value => value ? new Date(value).toLocaleString("fr-FR", {day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"}) : "—";
const localDate = value => { const d = new Date(value); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
const duration = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2,"0")}:${String(s % 60).padStart(2,"0")}`; };
const request = id => find(state.requests,id);
let sb, channel, toastTimer, loadVersion = 0, configVersion = 0, authVersion = 0;

function toast(message, error = false) {
  const el = $("toast"); el.textContent = message; el.className = `show${error ? " error" : ""}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = ""; }, 5000);
}
function badge(text, kind) { return `<span class="badge ${kind}">${escapeHTML(text)}</span>`; }
function button(label, action, id, cls = "secondary") {
  return `<button type="button" class="${cls}" data-action="${action}"${id == null ? "" : ` data-id="${escapeHTML(id)}"`}>${escapeHTML(label)}</button>`;
}
function field(label, inner, extra = "") {
  return `<div class="field ${extra}">${inner.startsWith('<div class="visual-choices"') ? `<span class="field-label">${label}</span>${inner}` : `<label>${label}${inner}</label>`}</div>`;
}
function head(title, subtitle, right = "") { return `<div class="card-head"><div><h2>${title}</h2>${subtitle ? `<p>${subtitle}</p>` : ""}</div>${right}</div>`; }
function empty(text) { return `<div class="empty"><span class="empty-icon">◌</span>${text}</div>`; }
function showDialog(title, subtitle, body, actions) {
  $("dialog-content").innerHTML = `<div class="modal-inner"><div class="modal-head"><div><h2 id="dialog-title">${title}</h2>${subtitle ? `<p>${subtitle}</p>` : ""}</div><button class="close" type="button" data-action="close" aria-label="Fermer">×</button></div>${body}<div class="modal-actions">${actions}</div></div>`;
  if (!$("dialog").open) $("dialog").showModal();
}
function closeDialog() { if ($("dialog").open) $("dialog").close(); }
function names(table, predicate = () => true, all = false) {
  return ordered(state.config[table].filter(x => predicate(x) && (all || x.actif))).map(x => x.nom);
}
function ateliers(all = false) { return names("ateliers", undefined, all); }
function lines(at, all = false) {
  const a = state.config.ateliers.find(x => x.nom === at);
  return a ? names("lignes", l => same(l.atelier_id,a.id), all) : [];
}
function centres(li, all = false, at = "") {
  const a = state.config.ateliers.find(x => x.nom === at);
  const l = state.config.lignes.find(x => x.nom === li && (!a || same(x.atelier_id,a.id)));
  return l ? names("centres", c => same(c.ligne_id,l.id), all) : [];
}
function allLines(at) { return at ? lines(at,true) : names("lignes", undefined, true); }
function allCentres(at, li) {
  if (li) return centres(li,true,at);
  const lineRows = state.config.lignes.filter(l => !at || state.config.ateliers.some(a => a.nom === at && same(a.id,l.atelier_id)));
  return [...new Set(ordered(state.config.centres.filter(c => lineRows.some(l => same(l.id,c.ligne_id)))).map(c => c.nom))];
}
function fixForm() {
  const f = state.form, a = ateliers();
  if (!a.includes(f.at)) f.at = a[0] || "";
  const l = lines(f.at); if (!l.includes(f.li)) f.li = l[0] || "";
  const c = centres(f.li,false,f.at); if (!c.includes(f.cu)) f.cu = c[0] || "";
}
function normalizeFiche(f) {
  if (Array.isArray(f)) return f;
  if (f && typeof f === "object") return [{l:"Outil changé",v:f.ou,c:f.ouc},{l:"Nettoyage des montages",v:f.ne,c:f.nec},{l:"Remesure d’un jeu",v:f.rm,c:f.rmc}].filter(x => x.v);
  return [];
}
function matches(r,k) {
  const f = state.filters[k];
  return (!f.at || r.atelier === f.at) && (!f.li || r.ligne === f.li) && (!f.cu || r.cu === f.cu) &&
    (!f.da || localDate(r.created_at) >= f.da) && (!f.fo || !!r.fiche);
}
function visualChoices(action, name, list, selected, label, allLabel) {
  const entries = allLabel ? [{value:"",label:allLabel}, ...list.map(value => ({value,label:value}))] : list.map(value => ({value,label:name === "ty" ? TYPE_LABELS[value] || value : value}));
  return `<div class="visual-choices" role="group" aria-label="${escapeHTML(label)}" tabindex="0">${entries.length ? entries.map(({value,label:caption}) => `<button type="button" class="visual-choice${value === (selected || "") ? " active" : ""}" data-action="${action}" data-name="${escapeHTML(name)}" data-value="${escapeHTML(value)}" aria-pressed="${value === (selected || "")}">${escapeHTML(caption)}</button>`).join("") : '<span class="choice-empty">Aucun élément disponible</span>'}</div>`;
}
function filters(k) {
  const f = state.filters[k];
  const group = (name,list,label,all) => `<div class="filter-group"><span class="field-label">${label}</span>${visualChoices("filter-choice",name,[...new Set(list)],f[name],label,all)}</div>`;
  return `<div class="filters visual-filters">${group("at",ateliers(true),"Atelier","Tous")}${group("li",allLines(f.at),"Ligne","Toutes")}${group("cu",allCentres(f.at,f.li),k === "fab" ? "CU" : "Centre","Tous")}${k === "fab" ? "" : `<div class="filter-extras">${k === "his" ? `<label class="filter-date">À partir du <input type="date" data-filter="da" value="${escapeHTML(f.da || "")}"></label><label class="filter-check"><input type="checkbox" data-filter="fo"${f.fo ? " checked" : ""}> Avec fiche</label>` : ""}${button("Effacer les filtres","clear-filters",null,"text-button")}</div>`}</div>`;
}
function status(r) {
  if (r.statut === "attente") return badge("En attente","wait");
  if (r.statut === "encours") return badge("En cours","run") + ` <span class="timer" data-since="${escapeHTML(r.debut || "")}">${r.debut ? duration(Date.now()-new Date(r.debut)) : "—"}</span>`;
  return badge(r.resultat || "Terminé",RESULT_CLASS[r.resultat] || "wait");
}
function requestCard(r, mode) {
  const isNC = r.statut === "fini" && r.resultat === "NON CONFORME";
  let action = mode === "qua" ? (r.statut === "attente" ? button("Lancer","start",r.id,"primary small-button") : button("Saisir le résultat","finish",r.id,"primary small-button")) :
    mode === "fab" && isNC ? button(r.fiche ? "Voir la fiche" : "Compléter la fiche","fiche",r.id,"secondary small-button") : "";
  return `<article class="request${r.arret && r.statut !== "fini" ? " priority" : ""}"><div class="request-main"><div class="request-title">${escapeHTML(r.ligne)} · ${escapeHTML(r.cu)}</div><div class="request-meta">${escapeHTML(r.atelier)} · ${escapeHTML(mode === "fab" ? TYPE_LABELS[r.type_mesure] || r.type_mesure : r.type_mesure)}<br>Demandé le ${dateTime(r.created_at)}</div>${r.commentaire ? `<div class="request-comment">${escapeHTML(r.commentaire)}</div>` : ""}${r.statut === "fini" && r.comm_qualite ? `<div class="request-comment">Caractéristiques : ${escapeHTML(r.comm_qualite)}</div>` : ""}</div><div class="request-actions">${r.arret ? badge("Ligne à l’arrêt","urgent") : ""}${status(r)}${mode === "fab" && isNC ? badge(r.fiche ? "Fiche remplie" : "Fiche à remplir",r.fiche ? "be" : "no") : ""}${action}</div></article>`;
}
function stats() {
  const all = state.requests, data = [["◷",all.filter(r => r.statut === "attente").length,"En attente"],["!",all.filter(r => r.statut === "attente" && r.arret).length,"Lignes à l’arrêt"],["◉",all.filter(r => r.statut === "encours").length,"En cours"],["✓",all.filter(r => r.statut === "fini").length,"Mesures finalisées"]];
  return `<div class="stats">${data.map(x => `<div class="stat"><span class="stat-icon">${x[0]}</span><div><strong>${x[1]}</strong><span>${x[2]}</span></div></div>`).join("")}</div>`;
}
function heading(title, description) { return `<div class="heading"><div><h1>${title}</h1><p>${description}</p></div><div class="date">${new Date().toLocaleDateString("fr-FR",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</div></div>`; }
function fabView() {
  fixForm(); const f = state.form;
  const select = (key, arr, label) => visualChoices("form-choice",key,arr,f[key],label);
  const current = state.requests.filter(r => matches(r,"fab") && r.statut !== "fini").sort((a,b) => new Date(b.created_at)-new Date(a.created_at));
  const done = state.requests.filter(r => matches(r,"fab") && r.statut === "fini").sort((a,b) => new Date(b.fin)-new Date(a.fin));
  return `<div class="layout fab-layout"><section class="card fab-form">${head("Nouvelle demande","")}<div class="form-grid">${field("Atelier",select("at",ateliers(),"Atelier"))}${field("Ligne de production",select("li",lines(f.at),"Ligne"))}${field("CU",select("cu",centres(f.li,false,f.at),"CU"))}${field("Type de mesure",select("ty",TYPES,"Type de mesure"))}<div class="field full"><span class="field-label">État de la ligne</span><div class="segmented"><button type="button" class="choice${!f.ar ? " active" : ""}" data-action="line-state" data-value="false" aria-pressed="${!f.ar}">● En production</button><button type="button" class="choice danger${f.ar ? " active" : ""}" data-action="line-state" data-value="true" aria-pressed="${f.ar}">! À l’arrêt · prioritaire</button></div></div>${field("Commentaire <small>· facultatif</small>",`<textarea data-form="co">${escapeHTML(f.co)}</textarea>`,"full")}</div>${button("Envoyer la demande →","add",null,"primary wide")}</section><section class="card fab-tracking">${head("Suivi des mesures","")}${filters("fab")}<div class="fab-groups"><section class="fab-group"><div class="section-title">Finalisées <span class="count">${done.length}</span></div><div class="list fab-list" tabindex="0" aria-label="Mesures finalisées">${done.length ? done.map(r => requestCard(r,"fab")).join("") : empty("Aucune mesure finalisée")}</div></section><section class="fab-group"><div class="section-title">En cours <span class="count">${current.length}</span></div><div class="list fab-list" tabindex="0" aria-label="Mesures en cours">${current.length ? current.map(r => requestCard(r,"fab")).join("") : empty("Aucune mesure en cours")}</div></section></div></section></div>`;
}
function qualityView() {
  const rows = state.requests.filter(r => matches(r,"qua"));
  const waiting = rows.filter(r => r.statut === "attente").sort((a,b) => Number(b.arret)-Number(a.arret) || new Date(a.created_at)-new Date(b.created_at));
  const running = rows.filter(r => r.statut === "encours").sort((a,b) => new Date(a.debut)-new Date(b.debut));
  return `${heading("Espace qualité","Prenez en charge les demandes et transmettez vos résultats.")}${stats()}<section class="card" style="margin-bottom:20px">${head("Filtrer les demandes","Affinez la liste par atelier, ligne ou centre.")}${filters("qua")}</section><div class="columns"><section class="card">${head("En attente","Les lignes à l’arrêt apparaissent en premier.",`<span class="count">${waiting.length}</span>`)}<div class="list">${waiting.length ? waiting.map(r => requestCard(r,"qua")).join("") : empty("Aucune mesure en attente.")}</div></section><section class="card">${head("Mesures en cours","Saisissez le résultat dès la mesure terminée.",`<span class="count">${running.length}</span>`)}<div class="list">${running.length ? running.map(r => requestCard(r,"qua")).join("") : empty("Aucune mesure en cours.")}</div></section></div>`;
}
function detail(r) {
  const entries = [["Atelier",escapeHTML(r.atelier)],["Ligne",escapeHTML(r.ligne)],["Centre / tronçon",escapeHTML(r.cu)],["Type de mesure",escapeHTML(r.type_mesure)],["Ligne à l’arrêt",r.arret ? "Oui" : "Non"],["Demande",`${dateTime(r.created_at)}${r.commentaire ? ` · ${escapeHTML(r.commentaire)}` : ""}`],["Début → fin",`${dateTime(r.debut)} → ${dateTime(r.fin)}${r.debut && r.fin ? ` (${duration(new Date(r.fin)-new Date(r.debut))})` : ""}`],["Résultat",status(r)],["Caractéristiques",escapeHTML(r.comm_qualite || "—")]];
  const fiche = normalizeFiche(r.fiche);
  return `${head("Détail de la mesure","Toutes les informations de la demande.")}<dl class="detail-grid">${entries.map(([k,v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl><div class="section-title">Fiche d’analyse</div>${r.fiche ? `<dl class="detail-grid">${fiche.map(x => `<dt>${escapeHTML(x.l)}</dt><dd>${escapeHTML(x.v || "—")}${x.c ? ` · ${escapeHTML(x.c)}` : ""}</dd>`).join("")}</dl>` : `<p class="muted">Pas de fiche d’analyse pour cette mesure.</p>`}${r.resultat === "NON CONFORME" ? button(r.fiche ? "Modifier la fiche" : "Compléter la fiche","fiche",r.id,"secondary") : ""}`;
}
function historyView() {
  const rows = state.requests.filter(r => r.statut === "fini" && matches(r,"his")).sort((a,b) => new Date(b.fin)-new Date(a.fin));
  const selected = rows.find(r => same(r.id,state.selected));
  const list = rows.map(r => `<button type="button" class="request list-button${selected && same(selected.id,r.id) ? " selected" : ""}" data-action="select-history" data-id="${escapeHTML(r.id)}"><span class="request-main"><span class="request-title">${escapeHTML(r.ligne)} · ${escapeHTML(r.cu)}</span><span class="request-meta" style="display:block">${dateTime(r.fin)} · ${escapeHTML(r.atelier)} · ${escapeHTML(r.type_mesure)}</span></span>${badge(r.resultat,RESULT_CLASS[r.resultat] || "wait")}${r.fiche ? badge("Fiche","run") : ""}</button>`).join("");
  return `${heading("Historique des mesures","Consultez les résultats et les fiches d’analyse.")}<section class="card" style="margin-bottom:20px">${head("Rechercher une mesure","La date correspond à la date de demande.")}${filters("his")}</section><div class="columns"><section class="card">${head("Mesures finalisées","Sélectionnez une mesure pour voir son détail.",`<span class="count">${rows.length}</span>`)}<div class="list">${list || empty("Aucune mesure ne correspond aux filtres.")}</div></section><section class="card">${selected ? detail(selected) : empty("Sélectionnez une mesure pour afficher son détail.")}</section></div>`;
}
function configSelection() {
  const view = state.configView;
  const ats = ordered(state.config.ateliers);
  let at = find(ats,view.atelier);
  if (!at) at = ats[0] || null;
  view.atelier = at?.id ?? null;
  const lis = at ? ordered(state.config.lignes.filter(l => same(l.atelier_id,at.id))) : [];
  let li = find(lis,view.ligne);
  if (!li) li = lis[0] || null;
  view.ligne = li?.id ?? null;
  return {ats,at,lis,li,cs:li ? ordered(state.config.centres.filter(c => same(c.ligne_id,li.id))) : []};
}
function configControls(item,kind) {
  return item ? `<div class="config-controls">${button("Renommer",`rename-${kind}`,item.id,"secondary small-button")}${button(item.actif ? "Masquer" : "Réactiver",`toggle-${kind}`,item.id,"secondary small-button")}</div>` : "";
}
function configList(rows, selected, action, label) {
  if (!rows.length) return `<p class="config-empty">Aucun élément pour le moment.</p>`;
  return `<div class="config-list" role="group" aria-label="${label}">${rows.map(item => `<button type="button" class="config-item${selected && same(item.id,selected.id) ? " selected" : ""}" data-action="${action}" data-id="${escapeHTML(item.id)}" aria-pressed="${!!selected && same(item.id,selected.id)}"><span>${escapeHTML(item.nom)}${item.actif ? "" : ' <span class="hidden-mark">Masqué</span>'}</span><span aria-hidden="true">›</span></button>`).join("")}</div>`;
}
function organisationView() {
  const {ats,at,lis,li,cs} = configSelection();
  const centresList = cs.map(c => `<div class="config-centre${c.actif ? "" : " inactive"}"><span>${escapeHTML(c.nom)} ${c.actif ? "" : badge("Masqué","wait")}</span>${configControls(c,"cu")}</div>`).join("");
  return `<section class="card">${head("Organisation de l’atelier","Choisissez un atelier puis une ligne pour modifier leurs éléments. Masquer conserve l’historique.")}<div class="config-explorer"><section class="config-panel"><div class="config-panel-head"><h3>1 · Ateliers <span class="count">${ats.length}</span></h3>${button("+ Ajouter","add-atelier",null,"secondary small-button")}</div>${configList(ats,at,"config-atelier","Ateliers")}${configControls(at,"at")}</section><section class="config-panel"><div class="config-panel-head"><h3>2 · Lignes <span class="count">${lis.length}</span></h3>${at ? button("+ Ajouter","add-line",at.id,"secondary small-button") : ""}</div><p class="config-context">${at ? escapeHTML(at.nom) : "Choisissez un atelier"}</p>${at ? configList(lis,li,"config-ligne","Lignes") : ""}${configControls(li,"li")}</section><section class="config-panel"><div class="config-panel-head"><h3>3 · Centres <span class="count">${cs.length}</span></h3>${li ? button("+ Ajouter","add-centre",li.id,"secondary small-button") : ""}</div><p class="config-context">${li ? escapeHTML(li.nom) : "Choisissez une ligne"}</p><div class="config-centres">${li ? centresList || '<p class="config-empty">Aucun centre pour le moment.</p>' : ""}</div></section></div></section>`;
}
function questionsView() {
  const questions = ordered(state.config.questions).map((q,i,rows) => `<div class="config-row${q.actif ? "" : " inactive"}"><div class="request-main"><div class="request-title">${escapeHTML(q.libelle)} ${q.actif ? "" : badge("Masquée","wait")}</div><div class="request-meta">${escapeHTML(LABELS[q.type] || q.type)}${q.type === "choix" ? ` · ${escapeHTML((q.options || []).join(" / "))}` : ""}${q.type !== "texte" && q.commentaire ? " · avec commentaire" : ""}</div></div><div class="config-controls"><button type="button" class="secondary small-button" data-action="move-up" data-id="${escapeHTML(q.id)}" aria-label="Monter ${escapeHTML(q.libelle)}"${i === 0 ? " disabled" : ""}>↑</button><button type="button" class="secondary small-button" data-action="move-down" data-id="${escapeHTML(q.id)}" aria-label="Descendre ${escapeHTML(q.libelle)}"${i === rows.length - 1 ? " disabled" : ""}>↓</button>${button("Modifier","edit-question",q.id,"secondary small-button")}${button(q.actif ? "Masquer" : "Réactiver","toggle-question",q.id,"secondary small-button")}</div></div>`).join("");
  return `<section class="card">${head("Questions de la fiche d’analyse","Ces questions sont proposées pour les mesures non conformes.",button("+ Ajouter une question","new-question",null,"primary small-button"))}${questions || empty("Aucune question configurée.")}</section>`;
}
function configView() {
  const section = state.configView.section;
  return `${heading("Configuration","Gérez votre organisation et les questions de la fiche d’analyse.")}<div class="config-tabs" role="group" aria-label="Rubriques de configuration"><button type="button" class="config-tab${section === "organisation" ? " active" : ""}" data-action="config-section" data-value="organisation" aria-pressed="${section === "organisation"}">◫ &nbsp;Ateliers et lignes</button><button type="button" class="config-tab${section === "questions" ? " active" : ""}" data-action="config-section" data-value="questions" aria-pressed="${section === "questions"}">☷ &nbsp;Questions d’analyse <span class="count">${state.config.questions.length}</span></button></div>${section === "organisation" ? organisationView() : questionsView()}`;
}
function render() {
  if (!state.session) return loginView();
  const scrollPositions = [...document.querySelectorAll(".fab-list")].map(el => el.scrollTop);
  const [icon,title] = TABS[state.tab];
  $("root").innerHTML = `<div class="shell"><aside class="sidebar"><div class="brand"><span class="brand-icon">◈</span><span>Mesures<small>Suivi atelier</small></span></div><div><p class="side-label">Navigation</p><nav class="nav" aria-label="Navigation principale">${Object.entries(TABS).map(([key,v]) => `<button type="button" class="${state.tab === key ? "active" : ""}" data-action="tab" data-value="${key}"${state.tab === key ? ' aria-current="page"' : ""}><span class="nav-icon">${v[0]}</span>${v[1]}</button>`).join("")}</nav></div><div class="sidebar-bottom">${button("↪  Déconnexion","logout",null,"logout")}</div></aside><div class="workspace${state.tab === "fab" ? " fabrication" : ""}">${state.tab === "fab" ? "" : `<header class="topbar"><div><span class="eyebrow">Suivi des mesures</span><strong>${icon} &nbsp;${title}</strong></div><div class="connection"><span class="dot${state.connected ? "" : " warning"}"></span>${state.connected ? "Mise à jour en direct" : "Direct indisponible"}</div></header>`}<main class="content">${state.tab === "fab" ? fabView() : state.tab === "qua" ? qualityView() : state.tab === "his" ? historyView() : configView()}</main></div></div>`;
  document.querySelectorAll(".fab-list").forEach((el,i) => { el.scrollTop = scrollPositions[i] || 0; });
}
function loginView() {
  $("root").innerHTML = `<main class="login-page"><section class="card login-card"><div class="brand"><span class="brand-icon">◈</span><span>Mesures<small>Suivi atelier</small></span></div><h1>Bonjour 👋</h1><p class="muted">Connectez-vous pour accéder au suivi des mesures.</p><form id="login-form">${field("Adresse e-mail",'<input type="email" name="email" autocomplete="username" required placeholder="nom@entreprise.fr">')}${field("Mot de passe",'<input type="password" name="password" autocomplete="current-password" required placeholder="Votre mot de passe">')}<button class="primary wide" type="submit">Se connecter →</button></form></section></main>`;
}
function choices(name, values, selected, danger = false) {
  return `<div class="segmented" role="group" aria-label="${escapeHTML(name)}">${values.map(v => `<button type="button" class="choice${danger && v === "NON CONFORME" ? " danger" : ""}${v === selected ? " active" : ""}" data-action="choice" data-name="${escapeHTML(name)}" data-value="${escapeHTML(v)}" aria-pressed="${v === selected}">${escapeHTML(v)}</button>`).join("")}</div>`;
}
function selectedChoice(name) { const el = [...$("dialog").querySelectorAll('[data-action="choice"].active')].find(x => x.dataset.name === name); return el ? el.dataset.value : ""; }
function resultDialog(id) {
  const r = request(id); if (!r || r.statut !== "encours") return toast("Cette mesure n’est plus en cours.",true);
  showDialog("Résultat de mesure",`${escapeHTML(r.atelier)} · ${escapeHTML(r.ligne)} · ${escapeHTML(r.cu)}<br>${escapeHTML(r.type_mesure)}`,
    `<div class="field"><span class="field-label">Quel est le résultat ?</span>${choices("result",RESULTS,"",true)}</div>${field("Commentaire qualité <small>· facultatif</small>",'<textarea id="result-comment" placeholder="Précisez les caractéristiques concernées…"></textarea>')}`,
    `${button("Annuler","close")}${button("Valider le résultat","save-result",id,"primary")}`);
}
function ficheDialog(id) {
  const r = request(id); if (!r) return toast("Cette mesure n’existe plus.",true);
  const answers = normalizeFiche(r.fiche), qs = ordered(state.config.questions.filter(q => q.actif));
  let content = qs.length ? "" : empty("Aucune question active. Ajoutez-en dans Configuration.");
  qs.forEach(q => {
    const ans = answers.find(x => same(x.q,q.id) || (x.q == null && x.l === q.libelle)) || {};
    const input = q.type === "texte" ? `<textarea data-answer="${escapeHTML(q.id)}">${escapeHTML(ans.v || "")}</textarea>` :
      `${choices(`q-${q.id}`,q.type === "choix" ? (q.options || []) : ["OUI","NON"],ans.v)}${q.commentaire ? `<textarea data-comment="${escapeHTML(q.id)}" style="margin-top:8px" placeholder="Commentaire">${escapeHTML(ans.c || "")}</textarea>` : ""}`;
    content += `<div class="field"><span class="field-label">${escapeHTML(q.libelle)}</span>${input}</div>`;
  });
  showDialog("Fiche d’analyse",`${escapeHTML(r.atelier)} · ${escapeHTML(r.ligne)} · ${escapeHTML(r.cu)}<br>Caractéristiques : ${escapeHTML(r.comm_qualite || "—")}`,content,`${button("Fermer","close")}${button("Enregistrer la fiche","save-fiche",id,"primary")}`);
}
function textDialog(title, value, action, id) {
  showDialog(escapeHTML(title),"",field("Nom",`<input id="config-name" value="${escapeHTML(value)}" maxlength="200" autofocus>`),`${button("Annuler","close")}${button("Enregistrer",action,id,"primary")}`);
}
function questionDialog(id) {
  const q = id == null ? {libelle:"",type:"oui_non",options:[],commentaire:true} : find(state.config.questions,id);
  if (!q) return toast("Cette question n’existe plus.",true);
  showDialog(id == null ? "Nouvelle question" : "Modifier la question","Personnalisez la fiche d’analyse.",
    `${field("Question",`<input id="question-label" value="${escapeHTML(q.libelle)}">`)}<div class="field"><span class="field-label">Type de réponse</span>${choices("question-type",Object.values(LABELS),LABELS[q.type])}</div>${field("Choix possibles <small>· un par ligne, pour le type Choix</small>",`<textarea id="question-options" placeholder="Un choix par ligne">${escapeHTML((q.options || []).join("\n"))}</textarea>`)}<div class="field"><span class="field-label">Commentaire</span>${choices("question-comment",["Avec commentaire","Sans commentaire"],q.commentaire ? "Avec commentaire" : "Sans commentaire")}</div>`,
    `${button("Annuler","close")}${button("Enregistrer","save-question",id,"primary")}`);
}

async function loadRequests() {
  const version = ++loadVersion, auth = authVersion;
  const result = await sb.from("demandes").select("*").order("created_at",{ascending:false});
  if (version !== loadVersion || auth !== authVersion || !state.session) return false;
  if (result.error) { toast(`Chargement des demandes impossible : ${result.error.message}`,true); return false; }
  const old = new Map(state.requests.map(r => [String(r.id),r.statut]));
  state.requests = result.data;
  const started = state.requests.find(r => old.get(String(r.id)) === "attente" && r.statut === "encours");
  if (started) toast(`Mesure lancée : ${started.ligne} · ${started.cu}`);
  render(); return true;
}
async function loadConfig() {
  const version = ++configVersion, auth = authVersion;
  const tables = ["ateliers","lignes","centres","questions"];
  const results = await Promise.all(tables.map(t => sb.from(t).select("*")));
  if (version !== configVersion || auth !== authVersion || !state.session) return false;
  const error = results.find(r => r.error);
  if (error) { toast(`Chargement de la configuration impossible : ${error.error.message}`,true); return false; }
  tables.forEach((t,i) => { state.config[t] = results[i].data; });
  fixForm(); render(); return true;
}
async function mutate(operation, success, refresh = loadRequests) {
  if (state.busy) return false;
  state.busy = true;
  try {
    const result = await operation();
    if (result.error) { toast(`Opération impossible : ${result.error.message}`,true); return false; }
    if (result.data && !result.data.length) { toast("Cette donnée a déjà changé. Actualisation en cours.",true); await refresh(); return false; }
    if (success) toast(success);
    await refresh(); return true;
  } catch (error) { toast(`Connexion impossible : ${error.message}`,true); return false; }
  finally { state.busy = false; }
}
async function addRequest() {
  const f = state.form;
  if (!f.at || !f.li || !f.cu) return toast("Configurez et choisissez un atelier, une ligne et un centre.",true);
  const row = {atelier:f.at,ligne:f.li,cu:f.cu,arret:f.ar,type_mesure:f.ty,commentaire:f.co};
  if (await mutate(() => sb.from("demandes").insert(row),"Demande envoyée à la qualité.")) { f.ar = false; f.co = ""; render(); }
}
async function start(id) {
  await mutate(() => sb.from("demandes").update({statut:"encours",debut:new Date().toISOString()}).eq("id",id).eq("statut","attente").select(),"Mesure lancée.");
}
async function saveResult(id) {
  const result = selectedChoice("result"); if (!result) return toast("Choisissez un résultat.",true);
  const comment = $("result-comment").value;
  if (await mutate(() => sb.from("demandes").update({statut:"fini",fin:new Date().toISOString(),resultat:result,comm_qualite:comment}).eq("id",id).eq("statut","encours").select(),`Résultat transmis : ${result}`)) closeDialog();
}
async function saveFiche(id) {
  const r = request(id); if (!r) return toast("Cette mesure n’existe plus.",true);
  const qs = ordered(state.config.questions.filter(q => q.actif)), old = normalizeFiche(r.fiche);
  const valueFor = (attr,id) => [...$("dialog").querySelectorAll(`[data-${attr}]`)].find(e => same(e.dataset[attr],id))?.value || "";
  const out = qs.map(q => ({q:q.id,l:q.libelle,v:q.type === "texte" ? valueFor("answer",q.id) : selectedChoice(`q-${q.id}`),c:q.type !== "texte" && q.commentaire ? valueFor("comment",q.id) : ""}));
  old.forEach(x => { if (!qs.some(q => same(x.q,q.id) || (x.q == null && x.l === q.libelle))) out.push(x); });
  if (await mutate(() => sb.from("demandes").update({fiche:out}).eq("id",id).eq("statut","fini").eq("resultat","NON CONFORME").select(),"Fiche d’analyse enregistrée.")) closeDialog();
}
const nextOrder = rows => rows.reduce((max,x) => Math.max(max,Number(x.ordre) || 0),0) + 1;
async function saveName(action,id) {
  const name = $("config-name").value.trim();
  if (!name) return toast("Saisissez un nom.",true);
  if (action.startsWith("create-")) {
    const kind = action.slice(7), table = TABLES[kind];
    const row = {nom:name,ordre:nextOrder(state.config[table])};
    if (kind === "li") row.atelier_id = find(state.config.ateliers,id)?.id;
    if (kind === "cu") row.ligne_id = find(state.config.lignes,id)?.id;
    if (kind !== "at" && !(row.atelier_id || row.ligne_id)) return toast("L’élément parent n’existe plus.",true);
    const create = async () => {
      const result = await sb.from(table).insert(row).select();
      const created = result.data?.[0];
      if (created && kind === "at") { state.configView.atelier = created.id; state.configView.ligne = null; }
      if (created && kind === "li") state.configView.ligne = created.id;
      return result;
    };
    if (await mutate(create,"Élément ajouté.",loadConfig)) closeDialog();
    return;
  }
  const kind = action.slice(12), table = TABLES[kind], item = find(state.config[table],id);
  if (!item) return toast("Cet élément n’existe plus.",true);
  if (item.nom === name) return closeDialog();
  const oldName = item.nom, line = kind === "cu" ? find(state.config.lignes,item.ligne_id) : null;
  const atelier = kind === "li" ? find(state.config.ateliers,item.atelier_id) : line ? find(state.config.ateliers,line.atelier_id) : null;
  if (kind !== "at" && !atelier) return toast("Impossible de retrouver l’atelier associé.",true);
  if (!await mutate(() => sb.from(table).update({nom:name}).eq("id",id).select(),null,loadConfig)) return;
  closeDialog();
  let query = sb.from("demandes").update({[kind === "at" ? "atelier" : kind === "li" ? "ligne" : "cu"]:name});
  if (kind === "at") query = query.eq("atelier",oldName);
  if (kind === "li") query = query.eq("atelier",atelier.nom).eq("ligne",oldName);
  if (kind === "cu") query = query.eq("atelier",atelier.nom).eq("ligne",line.nom).eq("cu",oldName);
  const result = await query;
  if (result.error) toast(`Nom modifié, mais historique non mis à jour : ${result.error.message}`,true);
  else { toast("Nom et historique mis à jour."); await loadRequests(); }
}
async function toggleConfig(kind,id) {
  const table = TABLES[kind], item = find(state.config[table],id);
  if (!item) return toast("Cet élément n’existe plus.",true);
  await mutate(() => sb.from(table).update({actif:!item.actif}).eq("id",id).select(),"Configuration mise à jour.",loadConfig);
}
async function saveQuestion(id) {
  const label = $("question-label").value.trim(), typeLabel = selectedChoice("question-type");
  const type = Object.keys(LABELS).find(key => LABELS[key] === typeLabel);
  const opts = $("question-options").value.split(/\n|,/).map(x => x.trim()).filter(Boolean);
  if (!label) return toast("Saisissez la question.",true);
  if (!type) return toast("Choisissez un type de réponse.",true);
  if (type === "choix" && opts.length < 2) return toast("Indiquez au moins deux choix.",true);
  const row = {libelle:label,type,options:type === "choix" ? opts : [],commentaire:selectedChoice("question-comment") === "Avec commentaire"};
  const op = id == null ? () => sb.from("questions").insert({...row,ordre:nextOrder(state.config.questions)}) : () => sb.from("questions").update(row).eq("id",id).select();
  if (await mutate(op,"Question enregistrée.",loadConfig)) closeDialog();
}
async function moveQuestion(id,step) {
  const rows = ordered(state.config.questions), index = rows.findIndex(q => same(q.id,id)), target = index + step;
  if (index < 0 || target < 0 || target >= rows.length) return;
  const reordered = [...rows]; [reordered[index],reordered[target]] = [reordered[target],reordered[index]];
  if (state.busy) return; state.busy = true;
  try {
    for (let i = 0; i < reordered.length; i++) {
      if (reordered[i].ordre === i + 1) continue;
      const result = await sb.from("questions").update({ordre:i+1}).eq("id",reordered[i].id).select();
      if (result.error || !result.data?.length) { toast(`Réorganisation partielle : ${result.error?.message || "question introuvable"}`,true); await loadConfig(); return; }
    }
    await loadConfig(); toast("Ordre des questions mis à jour.");
  } finally { state.busy = false; }
}
async function initSession(session) {
  state.session = session; ++authVersion;
  if (!session) {
    state.requests = []; state.config = {ateliers:[],lignes:[],centres:[],questions:[]};
    state.connected = false; state.tab = "fab"; state.selected = null;
    state.filters = {fab:{},qua:{},his:{}};
    state.form = {at:"",li:"",cu:"",ty:TYPES[0],ar:false,co:""};
    state.configView = {section:"organisation",atelier:null,ligne:null};
    loginView(); return;
  }
  $("root").innerHTML = '<div class="loading">Chargement de votre espace…</div>';
  await Promise.all([loadConfig(),loadRequests()]);
  if (!state.session) return;
  if (channel) await sb.removeChannel(channel);
  channel = sb.channel("demandes-live").on("postgres_changes",{event:"*",schema:"public",table:"demandes"},() => { loadRequests().catch(reportError); });
  ["ateliers","lignes","centres","questions"].forEach(table => { channel = channel.on("postgres_changes",{event:"*",schema:"public",table},() => { loadConfig().catch(reportError); }); });
  channel.subscribe(status => { state.connected = status === "SUBSCRIBED"; if (state.session) render(); });
  render();
}
function reportError(error) { toast(`Une erreur est survenue : ${error.message || error}`,true); }
function setFilter(key,value) {
  const f = state.filters[state.tab]; f[key] = value;
  if (key === "at" && f.li && !allLines(f.at).includes(f.li)) f.li = "";
  if ((key === "at" || key === "li") && f.cu && !allCentres(f.at,f.li).includes(f.cu)) f.cu = "";
}
function restoreChoiceFocus(action, name, value) {
  const target = [...document.querySelectorAll(`[data-action="${action}"]`)].find(x => x.dataset.name === name && x.dataset.value === value);
  if (target) { target.scrollIntoView({block:"nearest",inline:"nearest"}); target.focus({preventScroll:true}); }
}
function restoreConfigFocus(action,value) {
  const target = [...document.querySelectorAll(`[data-action="${action}"]`)].find(x => (x.dataset.id ?? x.dataset.value) === value);
  if (target) { target.scrollIntoView({block:"nearest",inline:"nearest"}); target.focus({preventScroll:true}); }
}
async function dispatch(e) {
  const el = e.target.closest("[data-action]"); if (!el) return;
  const action = el.dataset.action, id = el.dataset.id;
  if (action === "tab") { state.tab = el.dataset.value; render(); }
  else if (action === "logout") {
    const result = await sb.auth.signOut();
    if (result.error) return toast(`Déconnexion impossible : ${result.error.message}`,true);
    if (channel) { await sb.removeChannel(channel); channel = null; }
    closeDialog(); await initSession(null);
  } else if (action === "clear-filters") { state.filters[state.tab] = {}; render(); }
  else if (action === "form-choice") {
    const key = el.dataset.name, value = el.dataset.value;
    state.form[key] = value;
    if (key === "at") { state.form.li = ""; state.form.cu = ""; }
    if (key === "li") state.form.cu = "";
    render(); restoreChoiceFocus(action,key,value);
  }
  else if (action === "filter-choice") {
    const key = el.dataset.name, value = el.dataset.value;
    setFilter(key,value); render(); restoreChoiceFocus(action,key,value);
  }
  else if (action === "config-section") { const value = el.dataset.value; state.configView.section = value; render(); restoreConfigFocus(action,value); }
  else if (action === "config-atelier") { state.configView.atelier = id; state.configView.ligne = null; render(); restoreConfigFocus(action,id); }
  else if (action === "config-ligne") { state.configView.ligne = id; render(); restoreConfigFocus(action,id); }
  else if (action === "line-state") { state.form.ar = el.dataset.value === "true"; render(); }
  else if (action === "choice") {
    el.parentElement.querySelectorAll('[data-action="choice"]').forEach(x => { x.classList.remove("active"); x.setAttribute("aria-pressed","false"); });
    el.classList.add("active"); el.setAttribute("aria-pressed","true");
  } else if (action === "close") closeDialog();
  else if (action === "add") await addRequest();
  else if (action === "start") await start(id);
  else if (action === "finish") resultDialog(id);
  else if (action === "save-result") await saveResult(id);
  else if (action === "fiche") ficheDialog(id);
  else if (action === "save-fiche") await saveFiche(id);
  else if (action === "select-history") { state.selected = id; render(); }
  else if (action === "add-atelier") textDialog("Nouvel atelier","","create-at");
  else if (action === "add-line") textDialog("Nouvelle ligne","","create-li",id);
  else if (action === "add-centre") textDialog("Nouveau centre / tronçon","","create-cu",id);
  else if (action.startsWith("create-") || action.startsWith("save-rename-")) await saveName(action,id);
  else if (action.startsWith("rename-")) { const kind = action.slice(7), item = find(state.config[TABLES[kind]],id); if (item) textDialog(`Renommer « ${item.nom} »`,item.nom,`save-rename-${kind}`,id); else toast("Cet élément n’existe plus.",true); }
  else if (action.startsWith("toggle-") && action !== "toggle-question") await toggleConfig(action.slice(7),id);
  else if (action === "toggle-question") { const q = find(state.config.questions,id); if (q) await mutate(() => sb.from("questions").update({actif:!q.actif}).eq("id",id).select(),"Question mise à jour.",loadConfig); }
  else if (action === "new-question") questionDialog(null);
  else if (action === "edit-question") questionDialog(id);
  else if (action === "save-question") await saveQuestion(id);
  else if (action === "move-up" || action === "move-down") await moveQuestion(id,action === "move-up" ? -1 : 1);
}
document.addEventListener("click", e => { dispatch(e).catch(reportError); });
document.addEventListener("input", e => {
  if (e.target.dataset.form === "co") state.form.co = e.target.value;
});
document.addEventListener("change", e => {
  const el = e.target;
  if (el.dataset.filter) {
    setFilter(el.dataset.filter,el.type === "checkbox" ? el.checked : el.value);
    render();
  }
});
document.addEventListener("submit", e => {
  if (e.target.id !== "login-form") return;
  e.preventDefault();
  const form = e.target, button = form.querySelector("button"), values = new FormData(form);
  button.disabled = true;
  sb.auth.signInWithPassword({email:String(values.get("email")).trim(),password:String(values.get("password"))}).then(async result => {
    if (result.error) { toast(`Connexion impossible : ${result.error.message}`,true); return; }
    await initSession(result.data.session);
  }).catch(reportError).finally(() => { button.disabled = false; });
});
$("dialog").addEventListener("click", e => { if (e.target === $("dialog")) closeDialog(); });
setInterval(() => { document.querySelectorAll("[data-since]").forEach(el => { if (el.dataset.since) el.textContent = duration(Date.now()-new Date(el.dataset.since)); }); },1000);
async function boot() {
  if (typeof supabase === "undefined") throw new Error("La bibliothèque Supabase n’a pas pu être chargée. Vérifiez votre connexion Internet.");
  if (typeof SB_URL === "undefined" || typeof SB_KEY === "undefined") throw new Error("Le fichier config.js est manquant ou incomplet. Placez votre config.js d’origine à côté de index.html.");
  sb = supabase.createClient(SB_URL,SB_KEY);
  const result = await sb.auth.getSession();
  if (result.error) throw result.error;
  await initSession(result.data.session);
}
boot().catch(error => {
  $("root").innerHTML = `<main class="login-page"><section class="card login-card"><h1>Connexion indisponible</h1><p class="muted">${escapeHTML(error.message)}</p><button class="primary" type="button" onclick="location.reload()">Réessayer</button></section></main>`;
});
