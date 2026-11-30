// Gutthann Board — Kanban-Frontend fuer das Agentic OS.
// Daten: lotse Edge Function (JWT-verifiziert) -> assistant_*-RPCs. Design: Marcels
// Standalone-Entwurf vom 23.07.2026, Farbwelt "datum" (Ink / #E8E8E6 / Lime).

const SUPA = 'https://lzrfyxejlejxfpvqpket.supabase.co';
const ANON = 'sb_publishable_adwNO1cSP6M2OmOV-8t_1g_lmGuj40V';
const LOTSE = SUPA + '/functions/v1/lotse';

const PROJ_DOTS = ['#D08427', '#3D78C2', '#5FA132', '#D24A7E', '#7C4FD0', '#1FA095', '#C2543D'];
const AV_COLORS = ['#1C1C1A', '#8FA3B9', '#7C9464', '#B98F9C', '#9C8FB9', '#A66A12', '#6E8F8A'];
const CHIPS = {
  rueckfrage: { txt: 'Rückfrage an dich', bg: '#E29A2E', fg: '#231602', dot: '#231602', anim: false },
  arbeitet: { txt: 'Agent arbeitet', bg: '#E8F5C4', fg: '#3E5312', dot: '#7CA928', anim: true },
  fertig: { txt: 'Fertig', bg: 'rgba(28,28,26,.07)', fg: '#4F7A4B', dot: '#4F7A4B', anim: false },
  fehlgeschlagen: { txt: 'Fehlgeschlagen', bg: '#F4E0DC', fg: '#B4432E', dot: '#B4432E', anim: false },
  // Migration 195: Karte hat ein Agent ohne Auftrag uebernommen und fertig abgelegt.
  selbst: { txt: 'Selbst erledigt', bg: '#EEF1E4', fg: '#4E6117', dot: '#4E6117', anim: false },
  // Migration 211: ein Agent verfolgt die Karte und schreibt sie mit jedem neuen Dokument fort.
  beobachtet: { txt: 'Beobachtet', bg: '#EEF1E4', fg: '#4E6117', dot: '#4E6117', anim: false },
};

// Tags (Migration 155): freie Etiketten an der Karte — auf dem VgV-Board vor allem
// "mit wem laeuft das Verfahren" (ARGE) und "sind wir federfuehrend". Gedeckte
// Farbwelt wie die uebrigen Chips; kein Lime, das gehoert dem Agenten-Status.
const TAG_FARBEN = {
  stein: { bg: '#ECECE8', fg: '#5A5A52' },
  oliv: { bg: '#E4EBD2', fg: '#4E6117' },
  sand: { bg: '#F3E7CE', fg: '#7A5A12' },
  ziegel: { bg: '#F4E0DC', fg: '#A03A26' },
  himmel: { bg: '#DDE6EE', fg: '#3A5872' },
  flieder: { bg: '#E6E0EC', fg: '#5B4A72' },
};
const TAG_FARBE_STD = 'stein';
function tagFarbe(f) { return TAG_FARBEN[f] || TAG_FARBEN[TAG_FARBE_STD]; }

const S = {
  session: null, liste: null, projects: [],
  active: null, // {typ:'board'|'projekt', id, name}
  ansicht: 'board', // im Projekt: 'board' (Aufgaben) oder 'dash' (Projekt-Dashboard)
  board: null, detail: null, drag: null, spaltenDrag: null, newCardCol: null, newCardText: '', poll: null,
  melde: null, // Glocke: {offen, eintraege} aus assistant_benachrichtigungen
  chatPoll: null, komEntwurf: '', // schneller Takt + Kommentarentwurf, solange der Agent schreibt
  zuruf: null, // {todoId, seit} — abgesetzter @agent-Zuruf, auf den noch keine Antwort da ist
  komAnzahl: null, komNeu: false, // Chat: Zahl beim letzten Zeichnen + eigene Nachricht unterwegs -> weich ans Ende
  komAuf: new Set(), // Kommentare, die der Nutzer aufgeklappt hat — ueberlebt das Neuzeichnen
  zeigeAlt: {}, // je Spalte: sind die Karten mit abgelaufener Abgabefrist aufgeklappt?
  tags: { liste: [], proKarte: {} }, // Etiketten des offenen Boards (assistant_board_tags)
  live: null, // Sprach-Moderator: {zustand:'aus'|'verbindet'|'spricht', pc, dc, stream, audio, zeilen}
};

// ---------- Dialoge ----------
// Ersetzen alert / confirm / prompt. Gleiche Aufrufform, nur dass die beiden
// fragenden ein Promise liefern und deshalb mit await stehen. Liegen hier in
// app.js (klassisches Skript), damit auch dashboard.js (Modul) sie sieht.
function uiEsc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function uiModal(inhalt, fertig, breit) {
  const o = document.createElement('div');
  o.className = 'uidlg';
  o.innerHTML = '<div class="uidlg-karte' + (breit ? ' breit' : '') + '">' + inhalt + '</div>';
  document.body.appendChild(o);
  const schliessen = (wert) => { document.removeEventListener('keydown', taste, true); o.remove(); fertig(wert); };
  const taste = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); schliessen(null); }
    else if (e.key === 'Enter') {
      // In einem mehrzeiligen Feld gehoert Enter dem Text — sonst liesse sich kein
      // Absatz setzen und der Dialog schloesse beim ersten Umbruch. Strg+Enter uebernimmt.
      if (e.target && e.target.tagName === 'TEXTAREA' && !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault(); e.stopPropagation(); o.querySelector('[data-ui="ok"]').click();
    }
  };
  document.addEventListener('keydown', taste, true);
  o.onclick = (e) => { if (e.target === o) schliessen(null); };
  return { o, schliessen };
}

// Ja/Nein. Liefert true nur bei ausdruecklicher Zustimmung — Esc und Klick
// daneben gelten als Nein, genau wie beim Browser-confirm.
function uiFrage(text, opt) {
  opt = opt || {};
  return new Promise(fertig => {
    const { o, schliessen } = uiModal(
      '<div class="uidlg-t">' + uiEsc(opt.titel || 'Bitte bestätigen') + '</div>' +
      '<div class="uidlg-x">' + uiEsc(text) + '</div>' +
      '<div class="uidlg-akt">' +
      '<button class="uidlg-b hell" data-ui="nein">' + uiEsc(opt.abbruch || 'Abbrechen') + '</button>' +
      '<button class="uidlg-b' + (opt.gefahr ? ' rot' : '') + '" data-ui="ok">' + uiEsc(opt.ok || 'Ja') + '</button>' +
      '</div>', w => fertig(w === true));
    o.querySelector('[data-ui="ok"]').onclick = () => schliessen(true);
    o.querySelector('[data-ui="nein"]').onclick = () => schliessen(false);
    o.querySelector('[data-ui="ok"]').focus();
  });
}

// Texteingabe. Liefert den Text oder null bei Abbruch — wie prompt().
function uiEingabe(text, vorbelegt, opt) {
  opt = opt || {};
  return new Promise(fertig => {
    const { o, schliessen } = uiModal(
      '<div class="uidlg-t">' + uiEsc(text) + '</div>' +
      (opt.mehrzeilig
        ? '<textarea class="uidlg-i uidlg-ta">' + uiEsc(vorbelegt || '') + '</textarea>' +
          '<div class="uidlg-hint">Strg+Enter übernimmt · Esc bricht ab</div>'
        : '<input class="uidlg-i" value="' + uiEsc(vorbelegt || '') + '">') +
      '<div class="uidlg-akt">' +
      '<button class="uidlg-b hell" data-ui="nein">Abbrechen</button>' +
      '<button class="uidlg-b" data-ui="ok">' + uiEsc(opt.ok || 'Übernehmen') + '</button>' +
      '</div>', w => fertig(w), opt.mehrzeilig);
    const f = o.querySelector('.uidlg-i');
    o.querySelector('[data-ui="ok"]').onclick = () => schliessen(f.value);
    o.querySelector('[data-ui="nein"]').onclick = () => schliessen(null);
    if (opt.mehrzeilig) {
      // Das Feld ist beim Oeffnen so hoch wie sein Inhalt — man soll den ganzen Text
      // sehen, ohne im Feld zu scrollen (Marcel, 25.08.). Gedeckelt bei 60 % der
      // Fensterhoehe, damit Ueberschrift und Knoepfe sichtbar bleiben.
      const wachse = () => { f.style.height = 'auto'; f.style.height = Math.min(f.scrollHeight, Math.round(innerHeight * 0.6)) + 'px'; };
      f.addEventListener('input', wachse); wachse();
      // Cursor ans Ende statt alles markieren: ein Tastendruck soll nicht den
      // ganzen Bestandstext loeschen, den man gerade korrigieren will.
      f.focus(); f.setSelectionRange(f.value.length, f.value.length);
    } else { f.focus(); f.select(); }
  });
}

// Meldungen unten stapeln statt übereinanderlegen (11.11.2026): neue Meldung unten, ältere rücken hoch,
// höchstens drei sichtbar. Mit der Maus darüber bleibt der ganze Stapel stehen, damit man zu Ende lesen kann.
function uiToastZeigen(t, ms) {
  let s = document.getElementById('uitoast-stapel');
  if (!s) {
    s = document.createElement('div'); s.id = 'uitoast-stapel';
    s.addEventListener('mouseenter', () => { s.dataset.halt = '1'; });
    s.addEventListener('mouseleave', () => { delete s.dataset.halt; });
    document.body.appendChild(s);
  }
  s.appendChild(t);
  while (s.children.length > 3) s.firstElementChild.remove();
  let rest = ms;
  const takt = setInterval(() => {
    if (!t.isConnected) return clearInterval(takt);
    if (s.dataset.halt) return;
    rest -= 200;
    if (rest <= 0) { clearInterval(takt); t.classList.add('weg'); setTimeout(() => t.remove(), 400); }
  }, 200);
}
// Kurze Meldung unten. Bleibt liegen, bis sie von selbst geht oder angeklickt wird.
function uiHinweis(text, art) {
  const t = document.createElement('div');
  t.className = 'uitoast' + (art === 'ok' ? ' ok' : '');
  t.textContent = String(text ?? '');
  t.onclick = () => t.remove();
  uiToastZeigen(t, art === 'ok' ? 2600 : 5400);
}
window.uiFrage = uiFrage; window.uiEingabe = uiEingabe; window.uiHinweis = uiHinweis;

// Löschfenster mit Umhängen (26.10.2026, Marcel; gleicher Aufbau wie im Terminplan): oben ein Satz, was nach dem
// Löschen gilt. Was nach Standard läuft, steht zusammen in EINER Zeile („anzeigen“); nur Geändertes als eigene Zeile
// mit „ändern“. „ändern“ öffnet EIN Feld: Vorschläge mit Grund, alle Ziele, Tippen filtert, unten die Sonderwege.
// opt: { titel, satz(E), zeilen: [{ k, standard, ziele: [{w, name}], vorschlaege: [{w, grund}], extras: [[w, text]],
//        text(w) → {art: gruen|grau|rot|orange, html} }], ruhigText(n), sammel: {label, ziele}, ok } → Promise<E | null>
function uiLoeschFenster(opt) {
  return new Promise((fertig) => {
    const Z = opt.zeilen || [];
    const E = Object.fromEntries(Z.map((z) => [z.k, z.standard]));
    let offen = null, ruhigZeigen = false;
    const o = document.createElement('div');
    o.className = 'uidlg';
    o.innerHTML = '<div class="uidlg-karte breit ulf"><div class="uidlg-t">' + uiEsc(opt.titel) + '</div><div class="ulf-satz"></div>'
      + '<div class="ulf-liste"></div><div class="uidlg-akt"><button class="uidlg-b hell" data-ui="nein">Abbrechen</button>'
      + '<button class="uidlg-b rot" data-ui="ok">' + uiEsc(opt.ok || 'Löschen') + '</button></div></div>';
    document.body.appendChild(o);
    const schliessen = (ja) => { document.removeEventListener('keydown', taste, true); o.remove(); fertig(ja ? E : null); };
    const taste = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (offen != null) { offen = null; zeichnen(); } else schliessen(false); }
      else if (e.key === 'Enter' && !(e.target && e.target.classList?.contains('ulf-suche'))) { e.preventDefault(); e.stopPropagation(); schliessen(true); }
    };
    document.addEventListener('keydown', taste, true);
    o.onclick = (e) => { if (e.target === o) schliessen(false); };
    o.querySelector('[data-ui="ok"]').onclick = () => schliessen(true);
    o.querySelector('[data-ui="nein"]').onclick = () => schliessen(false);
    const feld = (ort, ziele, vorschlaege, extras, setzen) => {
      ort.innerHTML = '<input class="ulf-suche" placeholder="Suchen" spellcheck="false"><div class="ulf-auswahl"></div>';
      const inp = ort.querySelector('input'), aus = ort.querySelector('.ulf-auswahl');
      const malen = () => {
        const q = inp.value.trim().toLowerCase(), passt = (z) => !q || z.name.toLowerCase().includes(q);
        const name = (w) => ziele.find((z) => z.w === w)?.name || w;
        const vor = vorschlaege.filter((v) => ziele.some((z) => z.w === v.w) && passt({ name: name(v.w) }));
        const rest = ziele.filter((z) => passt(z) && !vor.some((v) => v.w === z.w));
        let h = '';
        if (vor.length) h += '<div class="ulf-gruppe">Vorschlag</div>' + vor.map((v) => '<button data-w="' + uiEsc(v.w) + '">' + uiEsc(name(v.w)) + '<small>' + uiEsc(v.grund) + '</small></button>').join('');
        if (rest.length) h += '<div class="ulf-gruppe">' + (q ? 'Treffer' : 'Alle') + '</div>' + rest.slice(0, 150).map((z) => '<button data-w="' + uiEsc(z.w) + '">' + uiEsc(z.name) + '</button>').join('');
        if (q && !vor.length && !rest.length) h += '<div class="ulf-kein">Kein passendes Ziel</div>';
        if (extras.length) h += '<div class="ulf-trenner"></div>' + extras.map(([w, t]) => '<button data-w="' + uiEsc(w) + '" class="ulf-extra">' + uiEsc(t) + '</button>').join('');
        aus.innerHTML = h;
        aus.querySelectorAll('button').forEach((b) => b.addEventListener('mousedown', (ev) => { ev.preventDefault(); setzen(b.dataset.w); }));
      };
      inp.addEventListener('input', malen);
      inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); const b = aus.querySelector('button'); if (b) setzen(b.dataset.w); } });
      malen(); inp.focus();
    };
    const zeichnen = () => {
      o.querySelector('.ulf-satz').innerHTML = opt.satz(E);
      const ruhig = Z.filter((z) => E[z.k] === z.standard && offen !== z.k), wichtig = Z.filter((z) => !ruhig.includes(z));
      const zeile = (z) => { const t = z.text(E[z.k]); return '<div class="ulf-zeile ulf-' + t.art + '" data-k="' + uiEsc(z.k) + '"><div class="ulf-zsatz"><span class="ulf-punkt"></span><span class="ulf-text">' + t.html
        + '</span><button class="ulf-link ulf-aendern">' + (offen === z.k ? 'schließen' : 'ändern') + '</button></div><div class="ulf-feld"></div></div>'; };
      let h = wichtig.map(zeile).join('');
      if (ruhig.length) h += ruhigZeigen ? ruhig.map(zeile).join('')
        : '<div class="ulf-zeile ulf-grau"><div class="ulf-zsatz"><span class="ulf-punkt"></span><span class="ulf-text">' + opt.ruhigText(ruhig.length) + '</span><button class="ulf-link ulf-auf">anzeigen</button></div></div>';
      if (opt.sammel && Z.length > 1) h += '<div class="ulf-sammel"><button class="ulf-link ulf-alle">' + uiEsc(opt.sammel.label) + '</button><div class="ulf-feld ulf-alle-feld"></div></div>';
      const liste = o.querySelector('.ulf-liste');
      liste.innerHTML = h;
      liste.querySelector('.ulf-auf')?.addEventListener('click', () => { ruhigZeigen = true; zeichnen(); });
      liste.querySelector('.ulf-alle')?.addEventListener('click', () => { offen = offen === '*' ? null : '*'; zeichnen(); });
      Z.forEach((z) => {
        const el = liste.querySelector('.ulf-zeile[data-k="' + CSS.escape(z.k) + '"]');
        if (!el) return;
        el.querySelector('.ulf-aendern').addEventListener('click', () => { offen = offen === z.k ? null : z.k; zeichnen(); });
        if (offen === z.k) feld(el.querySelector('.ulf-feld'), z.ziele, z.vorschlaege || [], z.extras || [], (w) => { E[z.k] = w; offen = null; ruhigZeigen = ruhigZeigen || w === z.standard; zeichnen(); });
      });
      if (offen === '*') feld(liste.querySelector('.ulf-alle-feld'), opt.sammel.ziele, [], [], (w) => { Z.forEach((z) => { if (z.ziele.some((x) => x.w === w)) E[z.k] = w; }); offen = null; zeichnen(); });
    };
    zeichnen();
    o.querySelector('[data-ui="ok"]').focus();
  });
}
// Meldung unten mit „Rückgängig“ für gelöschte Spalten und Etiketten (assistant_loeschen_rueckgaengig, Migr. 266)
function uiRueckgaengig(text, protokollId, danach) {
  const t = document.createElement('div');
  t.className = 'uitoast ok ulf-toast';
  t.innerHTML = '<span>' + uiEsc(text) + '</span>' + (protokollId ? '<button>Rückgängig</button>' : '');
  t.querySelector('button')?.addEventListener('click', async () => {
    t.remove();
    const r = await restRpc('assistant_loeschen_rueckgaengig', { protokoll_id: protokollId }).catch((e) => ({ fehler: e.message }));
    if (r?.fehler) uiHinweis(r.fehler); else uiHinweis('Zurückgeholt: „' + r.name + '“', 'ok');
    if (danach) await danach();
  });
  uiToastZeigen(t, 9000);
}
window.uiLoeschFenster = uiLoeschFenster; window.uiRueckgaengig = uiRueckgaengig;

// ---------- API ----------
function saveSession(s) { S.session = s; localStorage.setItem('gb_session', JSON.stringify(s)); }
function loadSession() { try { S.session = JSON.parse(localStorage.getItem('gb_session')); } catch { S.session = null; } }

async function authLogin(email, pw) {
  const r = await fetch(SUPA + '/auth/v1/token?grant_type=password', {
    method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: pw }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_description || j.msg || 'Anmeldung fehlgeschlagen');
  saveSession({ access_token: j.access_token, refresh_token: j.refresh_token, email });
}

async function authRefresh() {
  if (!S.session?.refresh_token) return false;
  const r = await fetch(SUPA + '/auth/v1/token?grant_type=refresh_token', {
    method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: S.session.refresh_token }),
  });
  if (!r.ok) return false;
  const j = await r.json();
  saveSession({ access_token: j.access_token, refresh_token: j.refresh_token, email: S.session.email });
  return true;
}

async function lotse(action, body = {}, retried = false) {
  let r;
  try {
    r = await fetch(LOTSE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + (S.session?.access_token || '') },
      body: JSON.stringify({ action, ...body }),
    });
  } catch (e) {
    // Kaltstart/Netz-Huester: einmal kurz warten und wiederholen — aber NUR bei
    // Lese-Aktionen. Eine wiederholte Mutation, deren Antwort nur verloren ging,
    // wuerde doppelt ausgefuehrt (doppelte Karte, doppelter Kommentar).
    const READS = ['board', 'board_liste', 'projects', 'todo_detail', 'todo_list', 'vgv_dashboard', 'mein_radar', 'kalender', 'agent_laeufe', 'benachrichtigungen', 'dev_liste'];
    if (!retried && READS.includes(action)) { await new Promise((s2) => setTimeout(s2, 900)); return lotse(action, body, true); }
    throw e;
  }
  const j = await r.json().catch(() => ({}));
  if (j && j.error && /Anmeldung erforderlich/.test(j.error)) {
    if (!retried && await authRefresh()) return lotse(action, body, true);
    showLogin(); throw new Error('Sitzung abgelaufen');
  }
  // lotse liefert Transportfehler als {error} mit HTTP 200, die RPCs App-Fehler als
  // {fehler} — vereinheitlichen, damit jede r.fehler-Pruefung beide Kanaele sieht.
  if (j && j.error && !j.fehler) j.fehler = j.error;
  return j;
}

// Mutation mit zentraler Fehlermeldung: Aktionen ohne eigene Fehlerbehandlung liefen
// bisher still ins Leere (Aktion sah erfolgreich aus, nichts passierte).
async function mut(action, body = {}) {
  let r;
  try { r = await lotse(action, body); }
  catch (e) { r = { fehler: e.message || 'Netzwerkfehler' }; }
  if (r && r.fehler) uiHinweis(r.fehler);
  return r;
}

// ---------- Helfer ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'style') n.style.cssText = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) n.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined) n.append(k.nodeType ? k : document.createTextNode(k));
  return n;
}
function initialen(name) {
  const t = String(name).replace(/^user:/, '').split(/[.\s@_-]+/).filter(Boolean);
  return ((t[0]?.[0] || '') + (t[1]?.[0] || t[0]?.[1] || '')).toUpperCase();
}
function avColor(name) { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return AV_COLORS[h % AV_COLORS.length]; }
// Personen kommen als {kurz, name} (Migration 53). Angezeigt wird der Klarname, gespeichert
// bleibt die Kurzform. Farbe haengt an der Kurzform, damit sie sich nie aendert.
function personListe() { return (S.liste?.personen || []).map((p) => (typeof p === 'string' ? { kurz: p, name: p } : p)); }
function personName(kurz) { return personListe().find((p) => p.kurz === kurz)?.name || String(kurz).replace(/^user:/, ''); }
// Sucht Kuerzel UND jedes Wort des Namens ab dem Anfang: "ni" findet Nina Kellner, "kel" auch.
function personTrifft(p, q) {
  return !q || p.kurz.startsWith(q) || p.name.toLowerCase().split(/[\s-]+/).some((w) => w.startsWith(q));
}
// Agenten-Nachrichten tragen, wer den Agenten beauftragt hat (Marcel, 03.11.; auftrag_von
// leitet assistant_todo_detail seit Migr. 294 ab).
function komIstAgent(k) { return k.von === 'agent' || k.von === 'claude' || k.von === 'tony'; }
function komAbsender(k) {
  if (k.von === 'tony') return 'Tony';
  if (k.von === 'agent' || k.von === 'claude') return k.auftrag_von ? 'Claude von ' + personName(k.auftrag_von).split(' ')[0] : 'Claude';
  return personName(k.von);
}
function projDot(name) { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PROJ_DOTS[h % PROJ_DOTS.length]; }
function statusVon(t) {
  // agent_status traegt sowohl den Delegations-Fluss (delegiert=true) als auch die
  // Spalten-Automatik (delegiert=false, Karte in programmierter Spalte).
  if (!t.agent_status) return null;
  if (t.agent_status === 'wartet_info') return 'rueckfrage';
  if (t.agent_status === 'laeuft' || t.agent_status === 'wartet') return 'arbeitet';
  if (t.agent_status === 'fertig') return 'fertig';
  if (t.agent_status === 'fehlgeschlagen') return 'fehlgeschlagen';
  return null;
}
function fmtDatum(iso) {
  if (!iso) return null;
  const d = new Date(iso + 'T00:00:00'); const heute = new Date(); heute.setHours(0, 0, 0, 0);
  const diff = Math.round((d - heute) / 86400000);
  if (diff === 0) return { txt: 'Heute', urgent: true };
  if (diff === 1) return { txt: 'Morgen', urgent: true };
  if (diff < 0) return { txt: d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' überfällig', urgent: true };
  return { txt: d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }), urgent: false };
}
// Papierkorb einer aussortierten VgV-Karte (Migration 120): 24 Stunden sichtbar.
// Liefert null (nicht im Papierkorb), 'abgelaufen' oder den Reststunden-Text.
function papierkorbRest(t) {
  const ab = t && t.vgv_papierkorb;
  if (!ab) return null;
  const weg = Date.parse(String(ab)) + 24 * 3600 * 1000;
  if (!Number.isFinite(weg)) return null;
  const stunden = Math.floor((weg - Date.now()) / 3600000);
  if (stunden < 0) return 'abgelaufen';
  return stunden >= 1 ? 'noch ' + stunden + ' h' : 'nur noch Minuten';
}

// Abgabefrist einer VgV-Karte ('JJJJ-MM-TT HH:MM' oder ISO) -> Kachel-Text + Dringlichkeit
function vgvRest(frist) {
  if (!frist) return null;
  const d = new Date(String(frist).replace(' ', 'T'));
  if (isNaN(d)) return null;
  const heute = new Date(); heute.setHours(0, 0, 0, 0);
  const d0 = new Date(d); d0.setHours(0, 0, 0, 0);
  const tage = Math.round((d0 - heute) / 86400000);
  const dat = d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  // Ampel (Marcels Regel 26.08.): bis 7 Tage rot, bis 14 orange, darueber gruen.
  // Eine abgelaufene Frist ist keine Ampelstufe, sondern ein Ausschlussgrund.
  const ampel = tage < 0 ? 'vorbei' : tage <= 7 ? 'rot' : tage <= 14 ? 'orange' : 'gruen';
  if (tage < 0) return { txt: `Abgabe ${dat} vorbei`, tage, ampel };
  if (tage === 0) return { txt: 'Abgabe HEUTE', tage, ampel };
  return { txt: `Abgabe ${dat} · ${tage} Tg`, tage, ampel };
}
// Eine Farbtafel fuer ALLE Stellen, an denen eine Abgabefrist steht — Kachel, Dashboard,
// Kartendetail. Nur so heisst dieselbe Farbe ueberall dasselbe.
const AMPEL = {
  rot:    { bg: '#F7DDD6', fg: '#A8341C', dot: '#C2543D', wort: 'dringend' },
  orange: { bg: '#FBEFDA', fg: '#8A5606', dot: '#D08427', wort: 'bald' },
  gruen:  { bg: '#EDF3E1', fg: '#3C5D1E', dot: '#5FA132', wort: 'Zeit' },
  vorbei: { bg: '#ECECE8', fg: '#75756E', dot: '#9A9A93', wort: 'vorbei' },
};
// Abgelaufen heisst: raus aus der Sichtung. Ohne Frist ist NICHT abgelaufen — eine
// fehlende Frist ist eine Luecke in den Unterlagen, kein vergangener Termin.
function fristVorbei(frist) {
  const r = vgvRest(frist);
  return !!r && r.tage < 0;
}
// Ampel-Plakette: Punkt + Text in einem, damit die Stufe auch ohne Farbsehen lesbar ist.
function ampelChip(rest, klasse) {
  const f = AMPEL[rest.ampel] || AMPEL.gruen;
  return el('span', { class: (klasse || 'vtag') + ' ampel', style: `background:${f.bg};color:${f.fg}`,
    title: rest.txt + ' — ' + (rest.ampel === 'rot' ? 'unter 7 Tagen: dringend'
      : rest.ampel === 'orange' ? '8 bis 14 Tage: bald dran' : 'mehr als 14 Tage: noch Zeit') },
    el('span', { class: 'adot', style: `background:${f.dot}` }),
    rest.tage < 0 ? 'vorbei' : rest.tage === 0 ? 'HEUTE' : rest.tage + ' Tg');
}
function ctxMenu(x, y, items) {
  closeCtx();
  const m = el('div', { class: 'ctx' });
  for (const it of items) {
    if (it.note) m.append(el('div', { class: 'note' }, it.note));
    else m.append(el('button', { class: it.danger ? 'danger' : '', onclick: () => { closeCtx(); it.do(); } }, it.txt));
  }
  document.getElementById('ctx-root').append(m);
  // Erst nach dem Einhaengen an der ECHTEN Groesse klemmen — lange Menues
  // (Projektliste) ragten sonst unter den Viewport.
  m.style.left = Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8)) + 'px';
  setTimeout(() => addEventListener('click', closeCtx, { once: true }));
}
function closeCtx() { document.getElementById('ctx-root').innerHTML = ''; }

// ---------- Laden ----------
async function ladeAlles() {
  const [liste, projs] = await Promise.all([lotse('board_liste'), lotse('projects')]);
  S.liste = liste; S.projects = projs.projects || [];
  // Startansicht ist "Mein Radar" (Wunsch der Mitarbeiter, 24.08.): erst sehen, was
  // ueberall fuer mich offen ist -- dann hineinklicken. Die Boards bleiben, wo sie waren.
  if (!S.active) S.active = { typ: 'radar', id: null, name: 'Mein Dashboard' };
  renderSidebar();
  await ladeBoard();
}
let ladeToken = 0; // verwirft veraltete Antworten bei schnellem Board-Wechsel
async function ladeBoard() {
  if (!S.active) return;
  const token = ++ladeToken;
  ladeMeldungen(); // blockiert nichts; zeichnet die Topbar selbst nach
  if (S.active.typ === 'vergabe') return;
  if (S.active.typ === 'stunden') { await stundenLade(STD.ziel); return; }
  if (S.active.typ === 'radar') {
    const d = await lotse('mein_radar').catch(() => ({ fehler: 'Netzwerkfehler' }));
    if (token !== ladeToken) return;
    // Frontend und Lotse gehen nie exakt gleichzeitig raus. Kennt der Lotse die
    // Aktion noch nicht, soll niemand vor einer englischen Fehlermeldung stehen.
    // Beim automatischen Start faellt die App aufs eigene Board zurueck -- wer aber
    // BEWUSST auf "Mein Dashboard" klickt, wird nicht weggeschoben (das fuehlt sich
    // wie ein Fehler an, Marcels Befund 24.08.), sondern liest, was noch fehlt.
    if (d.fehler && /unknown action/i.test(d.fehler)) {
      const hinweis = 'Das Dashboard ist noch nicht fertig freigeschaltet — der Server-Teil dazu '
        + 'fehlt noch. Deine Aufgaben findest du solange auf den Boards links.';
      if (!S.radarGeklickt && S.liste?.boards?.length) {
        const b0 = S.liste.boards[0];
        uiHinweis(hinweis);
        await wechsle('board', b0.id, b0.name);
        return;
      }
      S.radar = { fehler: hinweis }; S.board = null;
      renderSidebar(); renderTopbar(); zeigeAnsicht('board'); renderRadar();
      return;
    }
    S.radar = d; S.board = null;
    renderSidebar(); renderTopbar(); zeigeAnsicht('board'); renderRadar();
    return;
  }
  const b = S.active.typ === 'projekt'
    ? await lotse('board', { projekt: S.active.name })
    : await lotse('board', { board_id: S.active.id });
  if (token !== ladeToken) return; // inzwischen wurde ein anderes Board angefordert
  S.board = b;
  renderTopbar(); renderBoard();
  // Etiketten nachladen (eigener kurzer Aufruf, damit assistant_board unangetastet
  // bleibt). Faellt er aus, steht das Board trotzdem — nur ohne Tag-Chips.
  ladeTags(b.board_id, token);
  // Agenten-Taskbar nachladen (blockiert das Board nicht; Fehler sind egal)
  lotse('agent_laeufe').then((r) => {
    if (token !== ladeToken) return;
    S.laeufe = r.laeufe || [];
    renderTopbar();
  }).catch(() => {});
}
// ---------- Tags ----------
// Eine Abfrage je Board; das Ergebnis liegt in S.tags und wird beim Zeichnen
// ueber die Karten gelegt. token verwirft Antworten zu einem Board, das der
// Nutzer inzwischen verlassen hat.
async function ladeTags(boardId, token) {
  if (!boardId) { S.tags = { liste: [], proKarte: {} }; return; }
  let d;
  try { d = await restRpc('assistant_board_tags', { p_board_id: boardId }); }
  catch { return; } // Board ohne Tags ist kein Fehlerfall fuer den Nutzer
  if (token !== undefined && token !== ladeToken) return;
  if (!d || d.fehler) return;
  const proKarte = {};
  const nachId = Object.fromEntries((d.tags || []).map((t) => [t.id, t]));
  for (const z of d.karten || []) {
    const tag = nachId[z.tag_id];
    if (!tag) continue;
    (proKarte[z.todo_id] ||= []).push(tag);
  }
  S.tags = { liste: d.tags || [], proKarte, ff: new Set(d.federfuehrend || []) };
  renderBoard();
}

function tagsVon(todoId) { return S.tags?.proKarte?.[todoId] || []; }
function istFederfuehrend(todoId) { return !!S.tags?.ff?.has(todoId); }

// Federfuehrung ist eine Ja/Nein-Aussage, kein freier Tag — deshalb ein Schalter
// (Migration 157). Er steht nur an VgV-Karten; ausserhalb eines Verfahrens gibt es
// keine Federfuehrung.
function ffSchalter(todoId, danach) {
  const an = istFederfuehrend(todoId);
  const s = el('button', {
    class: 'ffsw' + (an ? ' an' : ''),
    title: an ? 'GHIW führt das Verfahren federführend — klicken zum Ausschalten'
              : 'GHIW ist nicht federführend — klicken zum Einschalten',
    onclick: async (e) => {
      e.stopPropagation();
      s.disabled = true;
      const r = await restRpc('assistant_federfuehrend_setzen', { p_todo_id: todoId, p_wert: !an })
        .catch((err) => ({ fehler: err.message }));
      s.disabled = false;
      if (r?.fehler) { uiHinweis(r.fehler); return; }
      await danach();
    },
  });
  s.append(el('span', { class: 'ffknauf' }), el('span', { class: 'fftxt' }, 'federführend'));
  return s;
}

// Chip-Zeile fuer Board-Kachel und Kartendetail. onWeg != null blendet das ✕ ein.
function tagChips(todoId, onWeg) {
  const tags = tagsVon(todoId);
  if (!tags.length && !onWeg) return null;
  const row = el('div', { class: 'tagrow' });
  for (const t of tags) {
    const f = tagFarbe(t.farbe);
    const chip = el('span', { class: 'tagc', style: `background:${f.bg};color:${f.fg}`, title: t.name }, t.name);
    if (onWeg) chip.append(el('button', { class: 'tagx', title: 'Tag von dieser Karte nehmen',
      onclick: (e) => { e.stopPropagation(); onWeg(t); } }, '✕'));
    row.append(chip);
  }
  return row;
}

// Tag setzen: erst die Etiketten anbieten, die es auf diesem Board schon gibt
// (so bleibt "ARGE: SPP" ein Tag und wird nicht zu drei Schreibweisen), darunter
// der Weg zu einem neuen.
function tagMenu(x, y, todoId, danach) {
  const drauf = new Set(tagsVon(todoId).map((t) => t.id));
  const setze = async (name, farbe) => {
    const r = await restRpc('assistant_tag_setzen', { p_todo_id: todoId, p_name: name, p_farbe: farbe })
      .catch((e) => ({ fehler: e.message }));
    if (r?.fehler) { uiHinweis(r.fehler); return; }
    await danach();
  };
  const items = S.tags.liste.filter((t) => !drauf.has(t.id))
    .map((t) => ({ txt: t.name, do: () => setze(t.name, t.farbe) }));
  items.push({ txt: items.length ? '＋ Neuer Tag…' : '＋ Ersten Tag anlegen…', do: async () => {
    const name = await uiEingabe('Name des Tags (z.B. "ARGE: SPP" oder "federführend"):');
    if (!name?.trim()) return;
    const farben = Object.keys(TAG_FARBEN);
    ctxMenu(x, y, farben.map((f) => ({ txt: '● ' + f, do: () => setze(name.trim(), f) })));
  } });
  // Aufraeumen: der einzige Weg, einen Vertipper wieder aus dem Board zu bekommen —
  // abgenommene Tags bleiben seit Migration 156 sonst dauerhaft stehen.
  if (S.tags.liste.length) items.push({ txt: 'Tag aus dem Board löschen…', danger: true, do: () => setTimeout(() => {
    ctxMenu(x, y, S.tags.liste.map((t) => ({ txt: t.name, danger: true, do: () => etikettLoeschenFenster(t, danach) })));
  }) });
  ctxMenu(x, y, items);
}

async function wechsle(typ, id, name) {
  S.active = { typ, id, name }; S.board = null;
  if (typ === 'radar') S.radarGeklickt = true;
  S.kal = null; // Kalender-Monat gehoert zum alten Projekt
  // Halboffene Neue-Karte-Zeile gehoert zum alten Board — sonst blockiert ihr
  // Poll-Guard den Auto-Refresh dauerhaft.
  S.newCardCol = null; S.newCardText = '';
  zeigeAnsicht(typ === 'projekt' ? 'dash' : 'board'); // Projekt oeffnet mit dem Dashboard (Marcel 26.10.)
  renderSidebar(); renderTopbar();
  if (typ === 'vergabe') return; // Vergabeuebersicht hat kein Board zu laden
  renderBoard(); await ladeBoard();
}

// Umschalten zwischen Aufgaben-Board und Projekt-Dashboard. Beide leben im selben
// Hauptbereich; das Dashboard bekommt beim ersten Aufruf die Sitzung der Huelle.
function zeigeAnsicht(welche) {
  S.ansicht = welche;
  const dash = document.getElementById('dash-root');
  const board = document.getElementById('board');
  const kal = document.getElementById('kal-root');
  const term = document.getElementById('termin-root');
  const avaRoot = document.getElementById('ava-root');
  if (!dash || !board) return;
  const radar = document.getElementById('radar-root');
  const istProjekt = S.active?.typ === 'projekt';
  const istRadar = S.active?.typ === 'radar';
  const istVergabe = S.active?.typ === 'vergabe';
  const vergabeRoot = document.getElementById('vergabe-root');
  const istStunden = S.active?.typ === 'stunden';
  const stundenRoot = document.getElementById('stunden-root');
  const dashAn = welche === 'dash' && istProjekt;
  const kalAn = welche === 'kal' && istProjekt;
  const termAn = welche === 'termin' && istProjekt;
  const avaAn = welche === 'ava' && istProjekt;
  board.style.display = (dashAn || kalAn || termAn || avaAn || istRadar || istVergabe || istStunden) ? 'none' : '';
  if (vergabeRoot) vergabeRoot.hidden = !istVergabe;
  if (istVergabe) ladeVergabe();
  if (stundenRoot) stundenRoot.hidden = !istStunden;
  document.body.classList.toggle('st-offen', istStunden);
  if (istStunden) renderStunden();
  dash.hidden = !dashAn;
  if (kal) kal.hidden = !kalAn;
  if (term) term.hidden = !termAn;
  if (avaRoot) avaRoot.hidden = !avaAn;
  if (radar) radar.hidden = !istRadar;
  if (dashAn && window.dashStart) window.dashStart(S.session, S.active.id);
  if (kalAn) renderKalender();
  if (termAn) renderTerminplan();
  if (avaAn) renderAva();
  renderTopbar();
  verlaufMerken();
}

// ---------- Browser-Zurück (02.11.2026, Mitarbeiter-Befund: „Zurück springt immer ganz raus") ----------
// Jeder Wechsel von Board, Projekt oder Reiter wird ein Eintrag im Browser-Verlauf.
// Zurück bei offener Karte schließt erst die Karte und bleibt in der Ansicht.
let verlaufLaeuft = false; // waehrend Zurueck/Vor nichts neu eintragen
function verlaufZustand() {
  return { typ: S.active?.typ, id: S.active?.id ?? null, name: S.active?.name, ansicht: S.ansicht };
}
function verlaufMerken() {
  if (verlaufLaeuft || !S.active) return;
  const z = verlaufZustand(), alt = history.state;
  if (!alt || !alt.typ) { history.replaceState(z, ''); return; }
  if (alt.typ === z.typ && String(alt.id) === String(z.id) && alt.ansicht === z.ansicht) return;
  history.pushState(z, '');
}
window.addEventListener('popstate', async (e) => {
  const drawer = document.getElementById('drawer-root');
  if (drawer?.childElementCount) {
    closeDrawer();
    history.pushState(verlaufZustand(), ''); // Ansicht bleibt, nur die Karte geht zu
    return;
  }
  const z = e.state;
  if (!z || !z.typ) return;
  verlaufLaeuft = true;
  try {
    if (z.typ !== S.active?.typ || String(z.id) !== String(S.active?.id)) await wechsle(z.typ, z.id, z.name);
    if (z.ansicht && z.ansicht !== S.ansicht) zeigeAnsicht(z.ansicht);
  } finally { verlaufLaeuft = false; }
});

// ---------- Terminplanung (Vollausbau 24.08. abends) ----------
// EINE generische Datei fuer ALLE Projekte: terminplan/plan.html bekommt das Projekt
// per URL und holt seine Plaene aus der Datenbank (termin_plaene & Co., Migration 106/107).
// Kein Plan vorhanden -> die Datei bietet selbst Vorlage / MS-Project-XML / leer an.
// Werkzeug-Grundlage: Benjamin Adams Eigenbau. (Der im Pentling-Plankopf genannte
// "Ersteller Julian Neuhoff" ist der Ersteller des BAUZEITENPLANS, nicht des Werkzeugs.)
function renderTerminplan() {
  const root = document.getElementById('termin-root');
  if (!root || S.active?.typ !== 'projekt') return;
  // Nur neu aufbauen, wenn ein anderes Projekt dran ist — sonst wuerde der Poll
  // alle 60 s den iframe neu laden und die Arbeit im Plan wegwerfen.
  if (root.dataset.projekt === String(S.active.id) && root.childElementCount) return;
  root.dataset.projekt = String(S.active.id);
  root.innerHTML = '';
  const url = 'terminplan/plan.html?projekt=' + encodeURIComponent(S.active.id)
    + '&name=' + encodeURIComponent(S.active.name);
  const f = document.createElement('iframe');
  f.src = url;
// ---------- Vollbild (11.11.2026, Marcel: am Laptop nehmen die zwei Seitenleisten der AVA den Platz) ----------
// Blendet Hauptleiste, Projektspalte und Kopfleiste aus und schaltet den Browser in den Vollbildmodus.
// Esc (vom Browser, wirkt auch, wenn der Fokus in der eingebetteten AVA liegt) oder der Knopf oben rechts beendet es.
function vollbild(an) {
  document.body.classList.toggle('fokus', an);
  if (an) {
    if (!document.getElementById('vollraus')) document.body.append(el('button', { id: 'vollraus', class: 'vollraus',
      title: 'Vollbild beenden (Esc)', onclick: () => vollbild(false) }, ico('weg'), 'Vollbild beenden'));
    document.documentElement.requestFullscreen?.().catch(() => {}); // abgelehnt: die Leisten sind trotzdem weg
  } else {
    document.getElementById('vollraus')?.remove();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('fokus')) vollbild(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('fokus') && !document.fullscreenElement) vollbild(false); });

  f.title = 'Terminplan ' + S.active.name;
  root.append(f);
}

// ---------- AVA (09.11.) ----------
// Leistungsverzeichnisse mit Claude im gewohnten BuildUp-Aufbau. Läuft als eigener Dienst auf dem Server
// (lv-werkbank/studio) und hier eingebettet wie die Terminplanung. Keine zweite Anmeldung: die AVA fragt per
// postMessage nach der Sitzung, das Board antwortet nur genau dieser Adresse. Erneuert wird nur hier im Board
// (authRefresh) -- würde die AVA selbst erneuern, wäre das Erneuerungs-Token des Boards verbraucht.
const AVA = 'https://ava.77.42.120.154.sslip.io';
function renderAva() {
  const root = document.getElementById('ava-root');
  if (!root || S.active?.typ !== 'projekt') return;
  const ziel = S.avaZiel || '#/projekt/' + encodeURIComponent(S.active.id);
  S.avaZiel = null;
  if (root.dataset.ziel === ziel && root.childElementCount) return;
  if (root.dataset.projekt === String(S.active.id) && root.childElementCount && ziel.startsWith('#/projekt/')) return;
  root.dataset.projekt = String(S.active.id);
  root.dataset.ziel = ziel;
  root.innerHTML = '';
  const f = document.createElement('iframe');
  f.src = AVA + '/' + ziel;
  f.title = 'AVA ' + S.active.name;
  root.append(f);
}
window.addEventListener('message', async (e) => {
  if (e.origin !== AVA || e.data?.typ !== 'ava-sitzung-bitte') return;
  if (e.data.abgelaufen) await authRefresh();
  const r = document.querySelector('#ava-root iframe');
  if (!r || e.source !== r.contentWindow || !S.session?.access_token) return;
  r.contentWindow.postMessage({ typ: 'ava-sitzung', access_token: S.session.access_token, email: S.session.email }, AVA);
});

// Ein Bildschirmbefehl aus einer Claude-Sitzung (bildschirm_abholen). Heute: AVA an einer Stelle öffnen.
async function bildschirmAusfuehren(b) {
  if (b?.art !== 'ava') return;
  let pr = S.projects.find((x) => String(x.id) === String(b.projekt));
  if (!pr) { S.projects = (await lotse('projects')).projects || S.projects; pr = S.projects.find((x) => String(x.id) === String(b.projekt)); }
  if (!pr) return uiHinweis('Claude wollte ein Projekt öffnen, das hier nicht in der Liste steht.');
  const avaRoot = document.getElementById('ava-root'); if (avaRoot) avaRoot.dataset.ziel = ''; // auch dieselbe Stelle erneut anspringen
  S.avaZiel = '#/lv/' + b.lv + (b.titel ? '/' + b.titel + (b.position ? '/' + b.position : '') : '');
  if (S.active?.typ !== 'projekt' || String(S.active.id) !== String(pr.id)) await wechsle('projekt', pr.id, pr.name);
  zeigeAnsicht('ava');
  try { window.focus(); } catch {}
}

// ---------- Projekt-Kalender ----------
// Vollwertiger Kalender (Marcel 26.10.: "bitte mache einen vollwertigen Kalender"):
// Monat, Woche und Liste; Ebenen Aufgaben, Termine & Meilensteine, Bauablauf.
// Die Termine kommen aus der Terminebene (Migr. 221/265) -- aus den Plaenen nur die
// juengste Fassung, sonst stuende jeder Vorgang zwei- bis dreimal im Kalender.
let kalToken = 0; // verwirft veraltete Antworten bei Monats-/Projektwechsel
const KAL_EBENEN = [['aufgaben', 'Aufgaben'], ['termine', 'Termine & Meilensteine'], ['bau', 'Bauablauf']];
const KAL_WT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const KAL_PLAN = ['eigener_terminplan', 'bauzeitenplan', 'terminplan'];
function kalIso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function kalDatum(iso) { const [j, m, t] = iso.split('-').map(Number); return new Date(j, m - 1, t); }
function kalPlus(iso, tage) { const d = kalDatum(iso); d.setDate(d.getDate() + tage); return kalIso(d); }
function kalMontag(iso) { const d = kalDatum(iso); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return kalIso(d); }
function kalKurz(iso) { const d = kalDatum(iso); return `${d.getDate()}.${d.getMonth() + 1}.`; }
function kalKw(iso) {
  const d = kalDatum(iso); d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7); // Donnerstag der Woche
  const j4 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - j4) / 864e5 - 3 + (j4.getDay() + 6) % 7) / 7);
}
function kalEbenen() {
  if (!S.kalEbenen) {
    let g = null; try { g = JSON.parse(localStorage.getItem('kal_ebenen')); } catch {}
    S.kalEbenen = { aufgaben: true, termine: true, bau: false, ...(g || {}) };
  }
  return S.kalEbenen;
}
function kalBereich() {
  const k = S.kal;
  if (k.modus === 'woche') { const von = kalMontag(k.fokus); return { von, bis: kalPlus(von, 6) }; }
  if (k.modus === 'liste') return { von: k.fokus, bis: kalPlus(k.fokus, 41) };
  const d = kalDatum(k.fokus);
  const von = kalMontag(kalIso(new Date(d.getFullYear(), d.getMonth(), 1)));
  return { von, bis: kalPlus(kalMontag(kalIso(new Date(d.getFullYear(), d.getMonth() + 1, 0))), 6) };
}

// Die RPC liefert je Monat; der sichtbare Bereich beruehrt bis zu drei Monate.
async function kalLaden(von, bis) {
  const monate = [];
  for (const d = kalDatum(von.slice(0, 8) + '01'); kalIso(d) <= bis; d.setMonth(d.getMonth() + 1)) monate.push([d.getFullYear(), d.getMonth() + 1]);
  const antworten = await Promise.all(monate.map(([jahr, monat]) =>
    lotse('kalender', { projekt: S.active.name, jahr, monat }).catch(() => ({ fehler: 'Netzwerkfehler' }))));
  const kaputt = antworten.find((a) => a.fehler); if (kaputt) return { fehler: kaputt.fehler };
  const heute = kalIso(new Date()); const ev = []; const gesehen = new Set(); let quelle = null;
  for (const a of antworten) {
    for (const k of a.karten || []) ev.push({ typ: 'aufgabe', id: k.id, titel: k.titel, von: k.faellig, bis: k.faellig,
      status: k.status, besitzer: k.besitzer, zuarbeit: k.zuarbeit, ueber: k.faellig < heute && k.status !== 'erledigt' });
    for (const f of a.fixtermine || []) ev.push({ typ: 'abgabe', titel: f.titel, von: f.datum, bis: f.datum });
    for (const t of a.termine || []) {
      const schluessel = [t.titel, t.von, t.bis, t.quelle].join('|'); // Vorgaenge ueber Monatsgrenzen kommen doppelt
      if (gesehen.has(schluessel)) continue; gesehen.add(schluessel);
      if (KAL_PLAN.includes(t.quelle_art) && (!quelle || (t.stand || '') > (quelle.stand || ''))) quelle = { name: t.quelle, stand: t.stand };
      ev.push({ typ: t.art === 'vorgang' ? 'bau' : 'termin', meilenstein: t.art === 'meilenstein', titel: t.titel,
        von: t.von, bis: t.bis, firma: t.firma, quelle: t.quelle });
    }
  }
  return { ev, quelle };
}

function kalRang(e) {
  return e.typ === 'abgabe' ? 0 : e.typ === 'termin' ? (e.meilenstein ? 1 : 2) : e.typ === 'aufgabe'
    ? (e.ueber ? 3 : e.status === 'erledigt' ? 5 : 4) : 6;
}
function kalSort(a, b) { return kalRang(a) - kalRang(b) || a.von.localeCompare(b.von) || a.titel.localeCompare(b.titel); }
function kalZeitraum(e) { return e.von === e.bis ? kalKurz(e.von) : `${kalKurz(e.von)} – ${kalKurz(e.bis)}`; }
function kalTip(e) { return [e.titel, kalZeitraum(e), e.firma, e.besitzer ? personName(e.besitzer) : null, e.quelle].filter(Boolean).join('\n'); }
function kalTagZeigen(iso) { S.kal.tag = iso; kalZeichnen(); }

async function kalNeueAufgabe(iso) {
  const titel = await uiEingabe(`Neue Aufgabe am ${kalDatum(iso).toLocaleDateString('de-DE')}:`);
  if (!titel?.trim()) return;
  const r = await mut('todo_create', { titel: titel.trim(), projekt: S.active.name, faellig: iso });
  if (r && r.todo_id) renderKalender();
}
function kalBlaettern(richtung) {
  const k = S.kal;
  if (k.modus === 'monat') { const d = kalDatum(k.fokus); k.fokus = kalIso(new Date(d.getFullYear(), d.getMonth() + richtung, 1)); }
  else k.fokus = kalPlus(k.fokus, richtung * (k.modus === 'woche' ? 7 : 42));
  renderKalender();
}
function kalModus(m) {
  const k = S.kal; if (k.modus === m) return;
  if (k.tag) k.fokus = k.tag;
  else if (m === 'liste' && k.modus === 'monat') {
    const h = kalIso(new Date());
    k.fokus = h.slice(0, 7) === k.fokus.slice(0, 7) ? h : k.fokus.slice(0, 8) + '01';
  }
  k.modus = m; renderKalender();
}

function kalPille(e, voll) {
  const p = el('div', {
    class: 'kp kp-' + e.typ + (e.ueber ? ' ueber' : '') + (e.status === 'erledigt' ? ' erl' : '') + (e.zuarbeit ? ' zu' : '') + (voll ? ' voll' : ''),
    title: kalTip(e),
  },
    e.typ === 'termin' ? el('span', { class: 'kpz' }, e.meilenstein ? '◆' : '●') : null,
    el('span', { class: 'kpt' }, e.titel),
    e.typ === 'aufgabe' && e.besitzer
      ? el('span', { class: 'kpav', style: 'background:' + avColor(e.besitzer) }, initialen(personName(e.besitzer))) : null);
  if (e.typ === 'aufgabe') {
    p.draggable = true;
    p.addEventListener('dragstart', (ev) => { S.kalDrag = e.id; ev.dataTransfer.effectAllowed = 'move'; });
    p.addEventListener('dragend', () => { S.kalDrag = null; });
    p.addEventListener('click', (ev) => { ev.stopPropagation(); openCard(e.id); });
  } else p.addEventListener('click', (ev) => { ev.stopPropagation(); kalTagZeigen(e.von); });
  return p;
}

// Eine Wochenzeile fuer Monat und Woche. Mehrtaegiges liegt als Balken in Spuren
// oben, Eintaegiges darunter je Tag. Alles in EINEM Grid, damit die Balken
// tagesgenau ueber den Zellen sitzen.
function kalWoche(montag, ev, opt) {
  const tage = [...Array(7)].map((_, i) => kalPlus(montag, i));
  const sonntag = tage[6]; const heute = kalIso(new Date());
  const balken = ev.filter((e) => (e.typ === 'bau' || e.von !== e.bis) && e.von <= sonntag && e.bis >= montag)
    .sort((a, b) => a.von.localeCompare(b.von) || b.bis.localeCompare(a.bis));
  const spurEnde = []; const gelegt = [];
  for (const b of balken) {
    const s = b.von < montag ? montag : b.von; const e = b.bis > sonntag ? sonntag : b.bis;
    let spur = spurEnde.findIndex((ende) => ende < s);
    if (spur < 0) { spur = spurEnde.length; spurEnde.push(null); }
    spurEnde[spur] = e; gelegt.push({ b, s, e, spur });
  }
  const maxSpuren = opt.voll ? 60 : 3;
  // Was nicht in die Spuren passt, steht als EINE Zeile je Woche -- nicht als "+ n" an jedem Tag.
  const verdeckt = gelegt.filter((g) => g.spur >= maxSpuren).length;
  const sichtbar = Math.min(spurEnde.length, maxSpuren) + (verdeckt ? 1 : 0);
  const zeile = el('div', {
    class: 'kalwoche' + (opt.voll ? ' voll' : ''),
    style: `grid-template-rows:34px ${sichtbar ? `repeat(${sichtbar},24px) ` : ''}minmax(${opt.voll ? 380 : 72}px,auto)`,
  });
  zeile.append(el('div', { class: 'kalkw', title: 'Diese Woche zeigen', style: 'grid-column:1;grid-row:1/-1',
    onclick: () => { S.kal.modus = 'woche'; S.kal.fokus = montag; renderKalender(); } }, 'KW ' + kalKw(montag)));
  const zellen = tage.map((iso, i) => {
    const d = kalDatum(iso); const wt = (d.getDay() + 6) % 7;
    const aussen = opt.monat !== undefined && d.getMonth() !== opt.monat;
    const z = el('div', {
      class: 'kalzelle' + (wt >= 5 ? ' we' : '') + (aussen ? ' aussen' : '') + (iso === S.kal.tag ? ' gewaehlt' : ''),
      style: `grid-column:${i + 2};grid-row:1/-1`,
      onclick: () => kalTagZeigen(iso),
      ondblclick: () => kalNeueAufgabe(iso),
    });
    zeile.append(z, el('div', { class: 'kalkz' + (aussen ? ' aussen' : '') + (iso === heute ? ' heute' : ''), style: `grid-column:${i + 2};grid-row:1` },
      opt.voll ? el('span', { class: 'mon' }, KAL_WT[wt]) : null,
      el('span', { class: 'nr' }, String(d.getDate())),
      !opt.voll && d.getDate() === 1 ? el('span', { class: 'mon' }, d.toLocaleDateString('de-DE', { month: 'short' })) : null));
    return z;
  });
  for (const g of gelegt) {
    if (g.spur >= maxSpuren) continue;
    const zusatz = g.b.firma && !g.b.titel.includes(g.b.firma) ? ' · ' + g.b.firma : '';
    zeile.append(el('div', {
      class: 'kb' + (g.b.typ === 'termin' ? ' kb-termin' : '') + (g.b.von < montag ? ' links' : '') + (g.b.bis > sonntag ? ' rechts' : ''),
      style: `grid-column:${tage.indexOf(g.s) + 2}/${tage.indexOf(g.e) + 3};grid-row:${g.spur + 2}`,
      title: kalTip(g.b), onclick: (ev) => { ev.stopPropagation(); kalTagZeigen(g.s); },
    }, el('span', {}, g.b.titel + zusatz)));
  }
  if (verdeckt) zeile.append(el('button', { class: 'kbmehr', style: `grid-column:2/9;grid-row:${maxSpuren + 2}`,
    onclick: (e) => { e.stopPropagation(); S.kal.modus = 'woche'; S.kal.fokus = montag; renderKalender(); } },
    `+ ${verdeckt} weitere Vorgänge in KW ${kalKw(montag)} – Woche öffnen`));
  tage.forEach((iso, i) => {
    const amTag = ev.filter((e) => e.typ !== 'bau' && e.von === e.bis && e.von === iso).sort(kalSort);
    const zeigen = opt.voll ? amTag : amTag.slice(0, 4);
    const mehr = amTag.length - zeigen.length;
    zeile.append(el('div', { class: 'kalliste', style: `grid-column:${i + 2};grid-row:${sichtbar + 2}` },
      ...zeigen.map((e) => kalPille(e, opt.voll)),
      mehr > 0 ? el('button', { class: 'kalmehr', onclick: (e) => { e.stopPropagation(); kalTagZeigen(iso); } }, `+ ${mehr} weitere`) : null));
  });
  // Ziehen: die Spalte aus der Mausposition, damit auch ein Drop auf eine andere Karte zaehlt.
  const spalte = (e) => { const r = zeile.getBoundingClientRect(); const i = Math.floor((e.clientX - r.left - 44) / ((r.width - 44) / 7)); return i >= 0 && i < 7 ? i : -1; };
  zeile.addEventListener('dragover', (e) => { if (!S.kalDrag) return; e.preventDefault(); const i = spalte(e); zellen.forEach((z, j) => z.classList.toggle('dragover', j === i)); });
  zeile.addEventListener('dragleave', (e) => { if (!zeile.contains(e.relatedTarget)) zellen.forEach((z) => z.classList.remove('dragover')); });
  zeile.addEventListener('drop', async (e) => {
    e.preventDefault(); zellen.forEach((z) => z.classList.remove('dragover'));
    const i = spalte(e); const id = S.kalDrag; S.kalDrag = null;
    if (!id || i < 0) return;
    await mut('todo_update', { todo_id: id, faellig: tage[i] });
    renderKalender();
  });
  return zeile;
}

// Zeile in Liste und Tagesdetail: Art, Titel, das Noetigste dazu.
function kalZeile(e, wort) {
  const art = e.typ === 'aufgabe' ? (e.ueber ? 'überfällig' : e.status === 'erledigt' ? 'erledigt' : 'Aufgabe')
    : e.typ === 'abgabe' ? 'Abgabe' : e.typ === 'bau' ? 'Bauablauf' : e.meilenstein ? 'Meilenstein' : 'Termin';
  const meta = [e.von !== e.bis ? kalZeitraum(e) : null, e.firma,
    e.typ === 'aufgabe' && e.besitzer ? personName(e.besitzer) : null, e.zuarbeit ? 'Zuarbeit' : null].filter(Boolean).join(' · ');
  return el('div', { class: 'kz', title: kalTip(e), onclick: () => (e.typ === 'aufgabe' ? openCard(e.id) : kalTagZeigen(e.von)) },
    el('span', { class: 'kzc ' + e.typ + (e.ueber ? ' ueber' : '') }, art),
    el('div', { style: 'min-width:0' },
      el('div', { class: 'kzt' + (e.status === 'erledigt' ? ' erl' : '') }, wort ? `${wort}: ${e.titel}` : e.titel),
      meta ? el('div', { class: 'kzm' }, meta) : null));
}

function kalListe(ev, von, bis) {
  const heute = kalIso(new Date()); const tage = new Map();
  const dazu = (iso, eintrag) => { if (iso < von || iso > bis) return; if (!tage.has(iso)) tage.set(iso, []); tage.get(iso).push(eintrag); };
  for (const e of ev) {
    // Ein Vorgang ueber Wochen stuende sonst an jedem Tag -- in der Liste zaehlen Beginn und Ende.
    if (e.von !== e.bis) { dazu(e.von, { e, wort: 'Beginn' }); dazu(e.bis, { e, wort: 'Ende' }); }
    else dazu(e.von, { e });
  }
  if (!tage.size) return el('div', { class: 'kalleer' }, 'In diesem Zeitraum steht nichts an.');
  return el('div', { class: 'kalagenda' }, ...[...tage.keys()].sort().map((iso) => {
    const d = kalDatum(iso);
    return el('div', { class: 'kalag' + (iso === heute ? ' heute' : '') + (iso < heute ? ' vorbei' : '') },
      el('div', { class: 'kalagd', onclick: () => kalTagZeigen(iso) },
        el('b', {}, String(d.getDate())),
        el('span', {}, d.toLocaleDateString('de-DE', { weekday: 'short' }) + ' · ' + d.toLocaleDateString('de-DE', { month: 'short' }) + ' · KW ' + kalKw(iso))),
      el('div', { class: 'kalagl' }, ...tage.get(iso).sort((a, b) => kalSort(a.e, b.e)).map(({ e, wort }) => kalZeile(e, wort))));
  }));
}

function kalPanel(tag, alle) {
  const d = kalDatum(tag);
  const amTag = alle.filter((e) => e.typ !== 'bau' && e.von <= tag && e.bis >= tag).sort(kalSort);
  const termine = amTag.filter((e) => e.typ === 'termin' || e.typ === 'abgabe');
  const aufgaben = amTag.filter((e) => e.typ === 'aufgabe');
  const bau = alle.filter((e) => e.typ === 'bau' && e.von <= tag && e.bis >= tag).sort((a, b) => a.bis.localeCompare(b.bis));
  const eingabe = el('input', { class: 'kalpin', placeholder: 'Neue Aufgabe für diesen Tag, Enter …' });
  eingabe.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') { eingabe.blur(); S.kal.tag = null; kalZeichnen(); return; }
    if (e.key !== 'Enter' || !eingabe.value.trim()) return;
    const titel = eingabe.value.trim(); eingabe.disabled = true;
    const r = await mut('todo_create', { titel, projekt: S.active.name, faellig: tag });
    eingabe.disabled = false;
    if (r && r.todo_id) { eingabe.value = ''; renderKalender(); }
  });
  const sek = (titel, liste, wort) => (liste.length ? [el('div', { class: 'kalpsek' }, `${titel} · ${liste.length}`), ...liste.map((e) => kalZeile(e, wort?.(e)))] : []);
  return el('aside', { class: 'kalpanel' },
    el('div', { class: 'kalpk' },
      el('div', {},
        el('div', { class: 'kalpwt' }, d.toLocaleDateString('de-DE', { weekday: 'long' }) + ' · KW ' + kalKw(tag)),
        el('h3', {}, d.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' }))),
      el('button', { class: 'kalpzu', title: 'Schließen (Esc)', onclick: () => { S.kal.tag = null; kalZeichnen(); } }, ico('weg'))),
    eingabe,
    ...sek('Termine', termine),
    ...sek('Aufgaben', aufgaben),
    ...sek('Bauablauf an diesem Tag', bau, (e) => (e.von === tag ? 'Beginn' : e.bis === tag ? 'Ende' : null)),
    !amTag.length && !bau.length ? el('div', { class: 'kalleer' }, 'Nichts eingetragen.') : null);
}

async function renderKalender() {
  const root = document.getElementById('kal-root'); if (!root || S.active?.typ !== 'projekt') return;
  const token = ++kalToken;
  if (!S.kal) {
    S.kal = { modus: 'monat', fokus: kalIso(new Date()), tag: null }; S.kalDaten = null;
    root.replaceChildren(el('div', { class: 'kalleer' }, 'Kalender wird geladen …'));
  }
  const { von, bis } = kalBereich();
  const d = await kalLaden(von, bis);
  if (token !== kalToken || !S.kal || S.active?.typ !== 'projekt') return; // inzwischen gewechselt
  S.kalDaten = d; kalZeichnen();
}

// Zeichnet aus S.kalDaten -- Ebenen, Tagesdetail und Wechsel ohne neue Abfrage.
function kalZeichnen() {
  const root = document.getElementById('kal-root'); const k = S.kal; const d = S.kalDaten;
  if (!root || !k || !d) return;
  if (d.fehler) { root.replaceChildren(el('div', { class: 'kalleer' }, d.fehler)); return; }
  const rollen = root.querySelector('.kalhaupt')?.scrollTop || 0;
  const eb = kalEbenen(); const { von, bis } = kalBereich(); const heute = kalIso(new Date());
  const ebene = (e) => (e.typ === 'aufgabe' || e.typ === 'abgabe' ? 'aufgaben' : e.typ === 'termin' ? 'termine' : 'bau');
  const imBereich = d.ev.filter((e) => e.von <= bis && e.bis >= von);
  const ev = imBereich.filter((e) => eb[ebene(e)]);
  const zahl = (s) => imBereich.filter((e) => ebene(e) === s).length;
  const fd = kalDatum(k.fokus);
  const titel = k.modus === 'monat' ? fd.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })
    : k.modus === 'woche' ? `KW ${kalKw(von)} · ${kalKurz(von)} – ${kalKurz(bis)}${kalDatum(bis).getFullYear()}`
    : `${kalKurz(von)} – ${kalKurz(bis)}${kalDatum(bis).getFullYear()}`;
  const kopf = el('div', { class: 'kalkopf' },
    el('div', { class: 'kalnavs' },
      el('button', { class: 'kalnav', title: 'Zurück (←)', onclick: () => kalBlaettern(-1) }, '‹'),
      el('button', { class: 'kalheute', title: 'Heute (T)', onclick: () => { k.fokus = heute; renderKalender(); } }, 'Heute'),
      el('button', { class: 'kalnav', title: 'Weiter (→)', onclick: () => kalBlaettern(1) }, '›')),
    el('h3', { class: 'kaltitel' }, titel),
    el('div', { class: 'kalmodi' }, ...[['monat', 'Monat', 'M'], ['woche', 'Woche', 'W'], ['liste', 'Liste', 'L']].map(([m, l, t]) =>
      el('button', { class: k.modus === m ? 'on' : '', title: `${l} (${t})`, onclick: () => kalModus(m) }, l))),
    el('div', { class: 'kalebenen' }, ...KAL_EBENEN.map(([s, l]) =>
      el('button', { class: 'kaleb kaleb-' + s + (eb[s] ? ' on' : ''), title: eb[s] ? 'ausblenden' : 'einblenden', onclick: () => {
        eb[s] = !eb[s]; try { localStorage.setItem('kal_ebenen', JSON.stringify(eb)); } catch {} kalZeichnen();
      } }, el('span', { class: 'kalebp' }), l, el('span', { class: 'kalebn' }, String(zahl(s)))))),
    el('button', { class: 'kalneu', onclick: () => kalNeueAufgabe(k.tag || (heute >= von && heute <= bis ? heute : von)) }, ico('plus'), 'Aufgabe'));
  const fuss = el('div', { class: 'kalquelle' },
    el('span', {}, d.quelle
      ? `Termine aus „${d.quelle.name}“${d.quelle.stand ? ' · Stand ' + kalDatum(d.quelle.stand).toLocaleDateString('de-DE') : ''} · ältere Planfassungen ausgeblendet`
      : 'Für diesen Zeitraum liegt kein Terminplan vor.'),
    el('span', {}, 'Karte auf einen Tag ziehen = Frist ändern · Doppelklick = Aufgabe anlegen · ← → blättern, T heute'));
  const haupt = el('div', { class: 'kalhaupt' + (k.modus === 'monat' ? ' monat' : '') });
  if (k.modus === 'liste') haupt.append(kalListe(ev, von, bis));
  else {
    haupt.append(el('div', { class: 'kalwt' }, el('div'), ...KAL_WT.map((w) => el('div', {}, w))));
    if (k.modus === 'woche') haupt.append(kalWoche(von, ev, { voll: true }));
    else for (let m = von; m <= bis; m = kalPlus(m, 7)) haupt.append(kalWoche(m, ev, { monat: fd.getMonth() }));
  }
  root.replaceChildren(el('div', { class: 'kal' }, kopf, fuss,
    el('div', { class: 'kalkoerper' }, haupt, k.tag ? kalPanel(k.tag, d.ev) : null)));
  haupt.scrollTop = rollen;
}

document.addEventListener('keydown', (e) => {
  if (S.ansicht !== 'kal' || S.active?.typ !== 'projekt' || !S.kal || S.detail) return;
  if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;
  if (document.querySelector('.uidlg')) return;
  const t = e.key.toLowerCase();
  if (e.key === 'ArrowLeft') kalBlaettern(-1);
  else if (e.key === 'ArrowRight') kalBlaettern(1);
  else if (t === 't') { S.kal.fokus = kalIso(new Date()); renderKalender(); }
  else if (t === 'm') kalModus('monat');
  else if (t === 'w') kalModus('woche');
  else if (t === 'l') kalModus('liste');
  else if (e.key === 'Escape' && S.kal.tag) { S.kal.tag = null; kalZeichnen(); }
  else return;
  e.preventDefault();
});

// ---------- Mein Dashboard (Startansicht) ----------
// Zeigt zuerst das eigene Pensum -- "Meine Aufgaben" und "Mir zugewiesen" stehen
// immer da --, danach die Bereiche, die sich jeder selbst dazustellt. Diese Auswahl
// IST die Pin-Liste der Seitenleiste (Migration 105): was hier steht, steht links
// oben. Datenschnitt und Reihenfolge: db/105_radar_selbst_zusammenstellen.sql.
const RADAR_ART = { projekt: 'Projekt', board: 'Büro intern' };
const RADAR_FEST_N = 8;   // die festen Bloecke zeigen mehr -- sie sind das Pensum
const RADAR_WAHL_N = 5;

function radarZeile(k) {
  const z = el('div', { class: 'rz', onclick: () => openCard(k.id) });
  const t = el('div', { class: 'rzt' });
  if (k.agent_status === 'wartet_info') t.append(el('span', { class: 'rchip rueck' }, 'Rückfrage'));
  else if (k.zuarbeit) t.append(el('span', { class: 'rchip zu' }, 'Zuarbeit'));
  else if (k.agent_status === 'fertig') t.append(el('span', { class: 'rchip fertig' }, 'Ergebnis da'));
  if (k.neue_kommentare > 0) t.append(el('span', { class: 'rchip komm' },
    k.neue_kommentare === 1 ? 'neuer Kommentar' : k.neue_kommentare + ' neue Kommentare'));
  const f = k.faellig && fmtDatum(k.faellig);
  if (f) t.append(el('span', { class: 'rchip frist' + (f.urgent ? '' : ' ruhig') }, f.txt));
  t.append(k.titel);
  z.append(t);
  z.append(el('div', { class: 'rzm' }, [
    // Im festen Block zaehlt, WOHER die Karte kommt; im Projektblock weiss man das.
    k.herkunft || k.spalte || null,
    k.besitzer ? personName(k.besitzer) : null,
    k.kommentar_von ? 'Kommentar von ' + (k.kommentar_von === 'agent' ? 'Agent' : personName(k.kommentar_von)) : null,
    k.seit_tage > 0 ? 'seit ' + k.seit_tage + (k.seit_tage === 1 ? ' Tag' : ' Tagen') + ' offen' : 'heute angelegt',
  ].filter(Boolean).join(' · ')));
  return z;
}

function radarBlock(b) {
  const box = el('div', { class: 'rbereich' + (b.fest ? ' fest' : '') });
  const kopf = el('div', { class: 'rbh' + (b.fest ? '' : ' klick'),
    title: b.fest ? '' : (b.art === 'projekt' ? 'Zum Projekt wechseln' : 'Zum Board wechseln') });
  if (!b.fest) kopf.addEventListener('click', () => wechsle(
    b.art === 'projekt' ? 'projekt' : 'board',
    b.art === 'projekt' ? b.projekt_id : b.board_id, b.name));
  kopf.append(
    b.art === 'projekt' ? el('span', { class: 'pdot', style: 'background:' + projDot(b.name) }) : '',
    el('span', { class: 'rbt' }, b.name),
    el('span', { class: 'rbart' }, b.fest ? '' : (RADAR_ART[b.art] || '')),
    b.kommentiert ? el('span', { class: 'rbneu', title: b.kommentiert + ' Karte(n) mit neuen Kommentaren' },
      b.kommentiert + ' neu') : '',
    el('span', { class: 'rbn' }, String(b.anzahl)));
  box.append(kopf);
  const karten = b.karten || [];
  const zeilen = el('div', {});
  const mehr = el('button', { class: 'rmehr', onclick: () => zeige(karten.length) });
  const zeige = (n) => {
    zeilen.innerHTML = '';
    for (const k of karten.slice(0, n)) zeilen.append(radarZeile(k));
    const rest = karten.length - n;
    mehr.style.display = rest > 0 ? '' : 'none';
    if (rest > 0) mehr.textContent = rest === 1 ? '… und eine weitere anzeigen' : '… und ' + rest + ' weitere anzeigen';
  };
  box.append(zeilen, mehr);
  zeige(b.fest ? RADAR_FEST_N : RADAR_WAHL_N);
  return box;
}

// ---------- Stunden (Migr. 306–308, 29.11.2026) ----------
// Marcel: Niemand tippt in die App. Eingetragen wird über Claude, das Board ist die Übersicht.
// Ohne Tippen geht: „Passt“ (Vorschläge eines Tages), „Rest als Bürozeit“ (Rest eines Tages), Dauer einer Zeile in
// 15-Minuten-Schritten (−/+ oder Kante in der Zeitleiste ziehen) und die Arbeitszeit des Tages (−/+). Kein Eingabefeld.
// Runde 6 (Marcel: „es wird schon wieder zu viel“ → „nur Balken je Tag“): eine Spalte, je Tag EINE Zeile aus Tag, Spur und
// Summe mit Zustand. Ein Klick klappt den Tag auf (Arbeitszeit-Satz, einzeilige Einträge, Rest), ein Klick auf einen Eintrag
// diesen Eintrag. Immer nur ein Tag und ein Eintrag offen. Der Monat klappt nur auf Knopfdruck auf.
// Runde 7: Sprache der Nutzer („Rest als Bürozeit“, „besondere Leistung“), der Hinweis an Claude nur als Leerzustand und am Tag
// mit fehlender Angabe, Lade-/Fehlerzustand, kurze Hervorhebung nach dem Schreiben; dazu die Büro-Ansicht für Leitung und
// Buchhaltung (Umschalter „Meine | Büro“): je Person eine Zeile, nur Summen, „Monat als Excel“ als CSV.
// Sichtbar für alle, bei denen der Wochen-Aufruf ohne Fehler kommt UND eine Soll-Zeit hinterlegt ist; das Ergebnis
// steht in localStorage (gb_stunden_an), damit beim nächsten Laden nichts springt.
// STD.jetzt = die laufende Woche (Karte im Dashboard, Marke in der Seitenleiste), STD.d = die Woche auf der Stunden-Seite,
// STD.mon = der Monat im Monatskasten (blättert unabhängig von der Woche).
const STD = { an: localStorage.getItem('gb_stunden_an') === '1', jetzt: null, jetztAm: 0, jetztLaedt: false,
  d: null, ziel: null, aktiv: null, laedt: 0, mon: null, monErster: null, monNr: 0, monFest: false,
  azOffen: null, azFelder: {}, fokus: null, zieht: false, gezogenAm: 0, schreibt: 0, holt: 0, detail: null, gruppen: new Set(), tagOffen: null, monatOffen: false, blitz: null,
  sicht: 'meine', bueroDarf: null, bueroPrueft: false, bm: null, bmErster: null, bmNr: 0, bPerson: null, bProjekte: false };
const STD_W = new Map(); // gesammelte Klicks: Schlüssel → Timer
const STD_TAG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const STD_MONAT = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const STD_ICO = {
  uhr: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  links: '<path d="M14.5 6 8.5 12l6 6"/>',
  rechts: '<path d="m9.5 6 6 6-6 6"/>',
  ok: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  rede: '<path d="M5 6.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-7l-4.5 3v-3H5A1.5 1.5 0 0 1 3.5 16V8A1.5 1.5 0 0 1 5 6.5Z"/>',
  runter: '<path d="m6 9.5 6 6 6-6"/>',
  minus: '<path d="M6 12h12"/>',
  plus: '<path d="M12 6v12M6 12h12"/>',
};
function stdIco(name) {
  const s = el('span', { class: 'ico' });
  s.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + STD_ICO[name] + '</svg>';
  return s;
}
const stdDauer = (m) => Math.floor((m || 0) / 60) + ':' + String((m || 0) % 60).padStart(2, '0');
const stdMin = (hm) => +hm.split(':')[0] * 60 + +hm.split(':')[1];
const stdPlus = (iso, n) => { const t = new Date(iso + 'T12:00:00'); t.setDate(t.getDate() + n); return t.toISOString().slice(0, 10); };
const stdMonatPlus = (erster, n) => { const t = new Date(erster + 'T12:00:00'); t.setMonth(t.getMonth() + n); return t.toISOString().slice(0, 8) + '01'; };
const stdWt = (iso) => new Date(iso + 'T12:00:00').getDay();
const stdDatum = (iso) => iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.';
const stdLang = (iso) => +iso.slice(8, 10) + '. ' + STD_MONAT[+iso.slice(5, 7) - 1];
function stdKw(iso) {
  const t = new Date(iso + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3);
  const j4 = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((t - j4) / 86400000 - 3 + ((j4.getUTCDay() + 6) % 7)) / 7);
}
// Dieselbe Farbe wie der Projektpunkt in der Seitenleiste (projDot über den Projektnamen); Intern ist neutral grau.
const stdFarbe = (z) => (z.intern || !z.projekt ? '#6E6E67' : projDot(z.projekt));
// Zwei verschiedene Projekte mit derselben Punktfarbe am selben Tag: das zweite, dritte … bekommt einen helleren bzw.
// dunkleren Ton derselben Farbe (keine neue Farbe). Mehrere Zeilen desselben Projekts behalten ihren Ton.
const stdHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const stdMisch = (h, mit, anteil) => '#' + stdHex(h).map((c, i) => Math.round(c + (stdHex(mit)[i] - c) * anteil).toString(16).padStart(2, '0')).join('').toUpperCase();
const STD_TON = [(h) => h, (h) => stdMisch(h, '#FFFFFF', .38), (h) => stdMisch(h, '#1C1C1A', .32), (h) => stdMisch(h, '#FFFFFF', .6)];
function stdTagFarben(t) {
  // Farben gelten für die ganze Woche (stdWochenFarben): zwei Projekte sehen nie gleich aus.
  if (STD.farben) return new Map(t.zeilen.map((z) => [z.id, z.intern || !z.projekt ? '#6E6E67' : STD.farben.get(z.projekt) || stdFarbe(z)]));
  const jeFarbe = new Map(), aus = new Map();
  for (const z of t.zeilen) {
    const f = stdFarbe(z), name = z.intern || !z.projekt ? '' : z.projekt;
    if (!jeFarbe.has(f)) jeFarbe.set(f, []);
    const liste = jeFarbe.get(f);
    if (!liste.includes(name)) liste.push(name);
    aus.set(z.id, STD_TON[liste.indexOf(name) % STD_TON.length](f));
  }
  return aus;
}
const stdHell = (h) => { const [r, g, b] = stdHex(h).map((c) => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
const stdKontrast = (a, b) => { const x = stdHell(a), y = stdHell(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
// Schrift im Stück: hell oder Tinte, je nachdem was besser lesbar ist. Reicht beides nicht für 4,5:1, bekommt die
// Beschriftung ein eigenes Tintenschild.
function stdSchrift(fuellung) {
  const hell = stdKontrast(fuellung, '#FFFFFF'), dunkel = stdKontrast(fuellung, '#1C1C1A');
  return Math.max(hell, dunkel) >= 4.5 ? { farbe: hell >= dunkel ? '#FFFFFF' : '#1C1C1A', schild: false } : { farbe: '#FFFFFF', schild: true };
}
const stdName = (z) => (z.intern || !z.projekt ? 'Intern' : z.projekt);
// Überall der Kurzname („Wackersdorf“); der volle Name steht nur im Tooltip und im aufgeklappten Eintrag.
const stdKurz = (z) => (z.intern || !z.projekt ? 'Intern' : z.projekt_kurz || z.projekt);
const stdNr = (z) => (z.intern || !z.projekt ? '' : (z.projekt.match(/d{4}/) || [z.projekt_nr || ''])[0]);
const stdNummer = (z) => (z.intern || !z.projekt ? 'Intern' : (z.projekt.match(/\d{4}/) || [z.projekt.split(' ')[0]])[0]);
// Lage einer Zeile auf der Uhr, wie sie sich aus der Reihenfolge ergibt: [[von, bis], …]
function stdLage(t, z) {
  const ab = stdAbschnitte(t); if (!ab.length) return [];
  let n = 0;
  for (const x of t.zeilen) { if (x === z) return stdStuecke(ab, n, n + x.minuten); n += x.minuten; }
  return [];
}
function stdDetailWahl(id) {
  const t = STD.d?.tage?.find((x) => x.zeilen.some((z) => z.id === id));
  if (STD.detail === id && (!t || STD.tagOffen === t.tag)) STD.detail = null;
  else { STD.detail = id; if (t) STD.tagOffen = t.tag; } // ein Feld im zugeklappten Tag öffnet den Tag und seinen Eintrag
  STD.fokus = 'r:' + id;
  renderStunden();
}
// Ein Tag ist zugeklappt genau eine Zeile; immer nur einer ist offen.
function stdTagWahl(tag) {
  STD.tagOffen = STD.tagOffen === tag ? null : tag;
  STD.detail = null; STD.azOffen = null;
  STD.fokus = 't:' + tag;
  renderStunden();
}
const stdDieseWoche = (d) => !!d && !d.fehler && d.heute >= d.woche_von && d.heute <= d.woche_bis;
const stdAbwesend = (t) => (t.art === 'krank' ? 'Krank' : 'Urlaub');
const stdLeer = (t) => t.zustand === 'frei' || t.zustand === 'vor';
// Was vom Tag nach Bestätigtem und Vorgeschlagenem noch frei ist.
const stdFrei = (t) => (t.anwesend != null ? Math.max(t.anwesend - (t.gebucht || 0) - (t.unvollstaendig || 0) - (t.vorschlag || 0), 0) : 0);
// Notiert, zählt aber noch nicht: es fehlt eine Pflichtangabe (Leistungsphase, was genau, Leistungsart).
const stdFehlt = (z) => (z.fehlt || []).length > 0;
const STD_FEHLT = { lph: 'Leistungsphase', taetigkeit: 'was genau du gemacht hast', leistungsart: 'Grundleistung oder besondere Leistung' };
// Sa/So nur, wenn dort etwas steht.
const stdTage = (d) => d.tage.filter((t) => t.wochentag <= 5 || t.gebucht || t.vorschlag || t.zustand !== 'frei');

function stdMerke(d) {
  const an = !d.fehler && d.kennzahlen?.soll_hinterlegt === true;
  if (an === STD.an) return false;
  STD.an = an; localStorage.setItem('gb_stunden_an', an ? '1' : '0');
  return true;
}
function stdJetztSetzen(d) {
  const gleich = JSON.stringify(STD.jetzt) === JSON.stringify(d);
  STD.jetzt = d; STD.jetztAm = Date.now();
  if (!stdMerke(d) && gleich) return;
  renderSidebar();
  if (S.active?.typ === 'radar' && S.radar) renderRadar();
}
// Läuft für jeden Angemeldeten beim Öffnen von Mein Dashboard; danach höchstens einmal je Minute
// (ohne Soll-Zeit alle zehn Minuten). Ein Netzfehler ändert nichts an der gemerkten Sichtbarkeit.
async function stundenJetztLade() {
  if (STD.jetztLaedt || Date.now() - STD.jetztAm < (STD.an ? 50000 : 600000)) return;
  STD.jetztLaedt = true;
  const d = await restRpc('assistant_stunden_woche', {}).catch(() => null);
  STD.jetztLaedt = false; STD.jetztAm = Date.now();
  if (d) stdJetztSetzen(d);
}
// Eine Antwort, die während gesammelter Klicks, eines laufenden Schreibens oder beim Ziehen eintrifft, wird verworfen:
// sie wäre älter als das, was auf dem Bildschirm steht. Das Schreiben lädt danach selbst neu.
async function stundenLade(tag) {
  STD.ziel = tag || null;
  if (STD.sicht === 'buero' && STD.bueroDarf && STD.bmErster) stundenBueroLade(STD.bmErster, true); // der Minutentakt frischt die Büro-Ansicht mit auf
  const nr = ++STD.laedt;
  STD.holt++;
  let d = await restRpc('assistant_stunden_woche', tag ? { p_tag: tag } : {}).catch(() => null);
  STD.holt--;
  if (nr !== STD.laedt) return;
  if (STD_W.size || STD.schreibt || STD.zieht) return;
  if (d && (d.fehler || stdDieseWoche(d))) stdJetztSetzen(d);
  if (!d) d = { fehler: 'Die Stunden konnten gerade nicht geladen werden.' };
  if (!d.fehler && d.monat) {
    const neueWoche = !STD.d || STD.d.fehler || STD.d.woche_von !== d.woche_von;
    if (!STD.monErster || (neueWoche && !STD.monFest)) STD.monErster = d.monat.erster;
    STD.monFest = false;
    stundenMonatLade(STD.monErster);
    if (d.kennzahlen?.soll_hinterlegt) stundenBueroPruefen();
  }
  if (JSON.stringify(d) === JSON.stringify(STD.d)) return;
  STD.d = d;
  if (S.active?.typ === 'stunden') { renderStunden(); renderTopbar(); }
}
async function stundenMonatLade(erster) {
  STD.monErster = erster;
  const nr = ++STD.monNr;
  STD.holt++;
  const m = await restRpc('assistant_stunden_monat', { p_monat: erster }).catch(() => null);
  STD.holt--;
  if (nr !== STD.monNr || !m || m.fehler || JSON.stringify(m) === JSON.stringify(STD.mon)) return;
  STD.mon = m;
  if (S.active?.typ === 'stunden') renderStunden();
}
function stundenOeffne(ziel) {
  const tag = /^\d{4}-\d{2}-\d{2}$/.test(ziel || '') ? ziel : null;
  STD.sicht = ziel === 'buero' ? 'buero' : 'meine'; // ?stunden=buero öffnet die Büro-Ansicht (nur mit Berechtigung, sonst bleibt es bei „Meine“)
  if (tag || !stdDieseWoche(STD.d)) STD.d = null; // keine fremde Woche aufblitzen lassen
  STD.ziel = tag; STD.aktiv = null; STD.azOffen = null; STD.monErster = null; STD.detail = null; STD.gruppen.clear(); STD.tagOffen = null; STD.monatOffen = false;
  STD.bPerson = null; STD.bProjekte = false;
  if (STD.sicht === 'buero' && STD.bueroDarf) stundenBueroLade(STD.bmErster || stdMonatJetzt(), !!STD.bm);
  return wechsle('stunden', null, 'Stunden');
}
async function stundenKlick(knopf, fn, body) {
  knopf.disabled = true;
  const r = await restRpc(fn, body).catch(() => ({ fehler: 'Das hat gerade nicht geklappt. Bitte noch einmal versuchen.' }));
  if (r?.fehler) { uiHinweis(r.fehler); knopf.disabled = false; return; }
  stdBlitz(body.p_id ? 'z:' + body.p_id : null, body.p_tag ? 't:' + body.p_tag : null);
  await stundenLade(STD.ziel);
}
// Rückmeldung nach einem schreibenden Klick: die geänderte Stelle wird kurz hell hinterlegt und läuft aus (keine Meldung unten).
function stdBlitz(...keys) { STD.blitz = { keys: keys.filter(Boolean), am: Date.now() }; }
function stdBlitzZeigen(root) {
  const seit = Date.now() - (STD.blitz?.am || 0);
  if (!STD.blitz || seit >= 1200) return;
  for (const k of STD.blitz.keys) for (const e of root.querySelectorAll('[data-b="' + k + '"]')) { e.classList.add('st-neu'); e.style.animationDelay = '-' + seit + 'ms'; }
}
// Schnelle Klicks sammeln: erst nach „warte“ ms Ruhe geht EIN Aufruf mit dem Endwert raus, danach gilt wieder der Serverstand.
function stdSpaeter(key, warte, fn) {
  clearTimeout(STD_W.get(key));
  STD_W.set(key, setTimeout(async () => {
    STD_W.delete(key); STD.schreibt++;
    const r = await fn().catch(() => ({ fehler: 'Das hat gerade nicht geklappt. Bitte noch einmal versuchen.' }));
    STD.schreibt--;
    if (r?.fehler) uiHinweis(r.fehler);
    if (!STD_W.size && !STD.schreibt) await stundenLade(STD.ziel);
  }, warte));
}
// Nach einer Änderung im Browser den Tag sofort nachrechnen (Summe, Rest, Zustand) -- der Server bestätigt kurz darauf.
function stdNeuRechnen(t, d) {
  t.gebucht = t.zeilen.reduce((n, z) => n + (z.status === 'vorschlag' || stdFehlt(z) ? 0 : z.minuten), 0);
  t.unvollstaendig = t.zeilen.reduce((n, z) => n + (z.status !== 'vorschlag' && stdFehlt(z) ? z.minuten : 0), 0);
  t.vorschlag = t.zeilen.reduce((n, z) => n + (z.status === 'vorschlag' ? z.minuten : 0), 0);
  if (t.kommt && t.geht) t.anwesend = Math.max(stdMin(t.geht) - stdMin(t.kommt) - (t.pause || 0), 0);
  if (t.anwesend == null || t.zustand === 'abwesend' || t.zustand === 'frei') return;
  t.zustand = t.tag > d.heute && !t.gebucht && !t.unvollstaendig ? 'kommt' : t.gebucht >= t.anwesend ? 'fertig' : 'offen';
  t.rest = t.zustand === 'kommt' ? null : Math.max(t.anwesend - t.gebucht - t.unvollstaendig, 0);
  t.mehr = t.soll != null && t.zustand !== 'kommt' ? t.anwesend - t.soll : null;
}
function stdDauerSetzen(t, z, neu, warte, d) {
  z.minuten = neu; z.dauer = stdDauer(neu);
  stdNeuRechnen(t, d);
  stdBlitz('z:' + z.id, 't:' + t.tag);
  renderStunden(); renderTopbar();
  stdSpaeter('z:' + z.id, warte, () => restRpc('assistant_stunden_setzen', { p_id: z.id, p_minuten: z.minuten }));
}
function stdZeitSetzen(t, feld, wert, d) {
  if (feld === 'pause') t.pause = wert; else t[feld] = stdDauer(wert);
  t.standard = false;
  (STD.azFelder[t.tag] ||= new Set()).add(feld);
  stdNeuRechnen(t, d);
  stdBlitz('t:' + t.tag, 'az:' + t.tag);
  renderStunden(); renderTopbar();
  const hhmm = (s) => s.padStart(5, '0');
  stdSpaeter('t:' + t.tag, 400, () => {
    const f = STD.azFelder[t.tag] || new Set(); delete STD.azFelder[t.tag];
    return restRpc('assistant_stunden_tag', { p_tag: t.tag,
      ...(f.has('kommt') || f.has('geht') ? { p_kommt: hhmm(t.kommt), p_geht: hhmm(t.geht) } : {}),
      ...(f.has('pause') ? { p_pause: t.pause } : {}) });
  });
}

// Seitenleiste: Zeile unter „Mein Dashboard“, rechts die Marke, wenn heute noch etwas fehlt.
function stundenZeile() {
  if (!STD.an) return null;
  const rest = STD.jetzt?.kennzahlen?.heute_rest || 0;
  return el('div', { class: 'row' + (S.active?.typ === 'stunden' ? ' active' : ''), onclick: () => stundenOeffne() },
    stdIco('uhr'), 'Stunden',
    rest > 0 ? el('span', { class: 'zahl st-fehlt', title: 'Heute noch nicht verteilt' }, stdDauer(rest) + ' offen') : '');
}

// Kleine schwarze Karte in Mein Dashboard: drei Zahlen, ein Satz. Ein Klick öffnet die Stunden-Seite.
function stundenKarte() {
  stundenJetztLade();
  const d = STD.jetzt;
  if (!STD.an) return null;
  const karte = el('div', { class: 'st-karte', role: 'button', tabindex: '0', title: 'Stunden öffnen',
    onclick: () => stundenOeffne(), onkeydown: (e) => { if (e.key === 'Enter') stundenOeffne(); } });
  if (!d || d.fehler) { karte.append(el('div', { class: 'st-l' }, 'Meine Stunden'), el('div', { class: 'st-was' }, 'Lade…')); return karte; }
  const k = d.kennzahlen || {}, s = k.saldo;
  const heute = d.tage.find((t) => t.tag === d.heute) || {};
  const zahl = (label, wert, sub, ton) => el('div', { class: 'st-k' + (ton ? ' ' + ton : '') },
    el('div', { class: 'st-l' }, label), el('div', { class: 'st-g' }, wert), el('div', { class: 'st-s' }, sub));
  karte.append(el('div', { class: 'st-l' }, 'Meine Stunden · KW ' + d.kw),
    el('div', { class: 'st-k3' },
      zahl('Heute', stdDauer(k.heute_minuten),
        k.heute_zustand === 'frei' ? 'kein Arbeitstag' : k.heute_zustand === 'abwesend' ? (heute.art === 'krank' ? 'krank' : 'Urlaub')
          : (k.heute_anwesend ?? k.soll_heute) != null ? 'von ' + stdDauer(k.heute_anwesend ?? k.soll_heute) : ''),
      zahl('Diese Woche', stdDauer(k.woche_ist), k.soll_woche != null ? 'von ' + stdDauer(k.soll_woche) : ''),
      zahl(s != null && s < 0 ? 'Minusstunden' : 'Überstunden',
        s == null ? '–' : (s > 0 ? '+' : s < 0 ? '−' : '') + stdDauer(Math.abs(s)),
        s == null ? 'noch kein Stand' : 'seit ' + stdLang(k.saldo_seit), s > 0 ? 'plus' : '')),
    el('div', { class: 'st-was' }, k.unvollstaendig_minuten > 0 ? stdDauer(k.unvollstaendig_minuten) + ' zählen noch nicht · ' : '',
      k.heute_rest > 0 ? 'Heute fehlen noch ' + stdDauer(k.heute_rest)
        : k.tage_offen > 0 ? (k.tage_offen === 1 ? '1 Tag offen' : k.tage_offen + ' Tage offen')
        : d.offene_vorschlaege > 0 ? (d.offene_vorschlaege === 1 ? '1 Vorschlag wartet auf dich' : d.offene_vorschlaege + ' Vorschläge warten auf dich')
        : d.minuten || k.woche_ist ? 'Alles verteilt' : 'Diese Woche ist noch nichts eingetragen'));
  return karte;
}

// Der Satz im Kopf, aus den Daten gebildet: was fertig ist (ruhig), was fehlt (fett).
function stundenSatz() {
  return ''; // kein Kopfsatz mehr: was fehlt, steht am Tag
}
// Wochenwechsel: ‹ KW n · TT.–TT.MM. ›, davor „Diese Woche“, wenn eine andere Woche offen ist.
function stundenNav() {
  // Umschalter „Meine | Büro“: nur für Leitung und Buchhaltung (stundenBueroPruefen)
  const seg = STD.bueroDarf ? el('div', { class: 'st-seg', role: 'group', 'aria-label': 'Ansicht' }, [['meine', 'Meine'], ['buero', 'Büro']].map(([k, n]) =>
    el('button', { 'aria-pressed': String(STD.sicht === k), 'data-k': 'seg:' + k, onclick: () => stdSichtWahl(k) }, n))) : null;
  if (STD.sicht === 'buero' && STD.bueroDarf) {
    const e = STD.bmErster || stdMonatJetzt();
    const blaettern = (n) => () => { stundenBueroLade(n === 0 ? stdMonatJetzt() : stdMonatPlus(e, n)); renderStunden(); renderTopbar(); };
    return el('div', { class: 'st-nav' }, seg,
      el('button', { class: 'st-pf', 'aria-label': 'Monat davor', title: 'Monat davor', onclick: blaettern(-1) }, stdIco('links')),
      el('b', {}, STD_MONAT[+e.slice(5, 7) - 1] + ' ' + e.slice(0, 4)),
      el('button', { class: 'st-pf', 'aria-label': 'Monat danach', title: 'Monat danach', onclick: blaettern(1) }, stdIco('rechts')),
      e === stdMonatJetzt() ? null : el('button', { class: 'st-pille h', onclick: blaettern(0) }, 'Dieser Monat'),
      el('button', { class: 'st-pille d st-xl', disabled: STD.bm?.personen?.length ? null : '', onclick: stdBueroCsv }, 'Monat als Excel'));
  }
  const d = STD.d;
  if (!d || d.fehler) return seg ? el('div', { class: 'st-nav' }, seg) : '';
  const k = d.kennzahlen || {}, s = k.saldo, fr = stdPlus(d.woche_von, 4);
  const von = d.woche_von.slice(5, 7) === fr.slice(5, 7) ? d.woche_von.slice(8, 10) + '.' : stdDatum(d.woche_von);
  return el('div', { class: 'st-nav' }, seg,
    el('button', { class: 'st-pf', 'aria-label': 'Woche davor', title: 'Woche davor', onclick: () => stundenLade(stdPlus(d.woche_von, -7)) }, stdIco('links')),
    el('b', {}, 'KW ' + d.kw + ' · ' + von + '–' + stdDatum(fr)),
    el('button', { class: 'st-pf', 'aria-label': 'Woche danach', title: 'Woche danach', onclick: () => stundenLade(stdPlus(d.woche_von, 7)) }, stdIco('rechts')),
    stdDieseWoche(d) ? null : el('button', { class: 'st-pille h', onclick: () => stundenLade(null) }, 'Diese Woche'),
    k.soll_hinterlegt ? el('button', { class: 'st-text st-mk', 'aria-expanded': String(STD.monatOffen), 'data-k': 'mon',
      onclick: () => { STD.monatOffen = !STD.monatOffen; renderStunden(); renderTopbar(); [...document.querySelectorAll('[data-k="mon"]')].find((b) => b.offsetParent !== null)?.focus(); } }, 'Monat') : null,
    // Die zwei Zahlen der Woche als ein ruhiger Text: verteilt von Soll · Über-/Minusstunden
    k.soll_hinterlegt ? el('span', { class: 'st-kz', title: s == null ? 'Woche: verteilt von Soll' : 'Über-/Minusstunden, Stand gestern, seit ' + stdLang(k.saldo_seit) },
      el('b', {}, stdDauer(k.woche_ist)), k.soll_woche != null ? ' von ' + stdDauer(k.soll_woche) : '',
      s != null ? [' · ', el('span', { class: 'st-sal' + (s > 0 ? ' plus' : '') }, (s > 0 ? '+' : s < 0 ? '−' : '') + stdDauer(Math.abs(s)))] : null) : null);
}

// ----- Zeitleiste: eine gemeinsame Achse für die Woche, je Tag eine Spur von Kommen bis Gehen, die Pause ist die Lücke -----
// Arbeitsabschnitte eines Tages auf der Uhr (Minuten seit Mitternacht).
function stdAbschnitte(t) {
  if (!t.kommt || !t.geht) return [];
  const k = stdMin(t.kommt), g = stdMin(t.geht), p = t.pause || 0, pa = t.pause_ab ? stdMin(t.pause_ab) : null;
  return p > 0 && pa != null && pa > k && pa + p < g ? [[k, pa], [pa + p, g]] : [[k, g]];
}
// Arbeitsminuten [von, bis) → Stücke auf der Uhr; was über die Pause läuft, wird geteilt.
function stdStuecke(ab, von, bis) {
  const aus = []; let n = 0;
  ab.forEach(([a, b], i) => {
    const s = Math.max(von, n), e = Math.min(bis, i === ab.length - 1 ? Infinity : n + b - a);
    if (e > s) aus.push([a + s - n, a + e - n]);
    n += b - a;
  });
  return aus;
}
function stdAchse(tage) {
  let a = Infinity, b = -Infinity;
  for (const t of tage) {
    const ab = stdAbschnitte(t); if (!ab.length) continue;
    const arbeit = ab.reduce((n, [x, y]) => n + y - x, 0), zeit = t.zeilen.reduce((n, z) => n + z.minuten, 0);
    a = Math.min(a, ab[0][0]);
    b = Math.max(b, ab.at(-1)[1] + Math.max(zeit - arbeit, (t.soll || 0) - arbeit, 0));
  }
  if (a === Infinity) return { a: 480, b: 1080, k0: 480 };
  const regel = tage.find((t) => t.standard && t.kommt); // Urlaub/Krank liegt dort, wo sonst der Regeltag liegt
  return { a: Math.floor(a / 60) * 60, b: Math.ceil(b / 60) * 60, k0: regel ? stdMin(regel.kommt) : a };
}
function stdAchsenzeile(achse) {
  const n = (achse.b - achse.a) / 60, aus = el('div', { class: 'st-achse', 'aria-hidden': 'true' });
  for (let i = 0; i <= n; i++) aus.append(el('span', { class: i === 0 ? 'erst' : i === n ? 'letzt' : '', style: 'left:' + (100 * i / n).toFixed(3) + '%' }, String(achse.a / 60 + i)));
  return aus;
}
function stdSpurFuellen(spur, t, achse, zeigeId) {
  const pz = (m) => (100 * (m - achse.a) / (achse.b - achse.a)).toFixed(3) + '%';
  const stil = (von, bis) => 'left:' + pz(von) + ';width:' + (100 * (bis - von) / (achse.b - achse.a)).toFixed(3) + '%';
  const neu = [], tagOffen = STD.tagOffen === t.tag;
  if (t.zustand === 'abwesend') neu.push(el('i', { class: 'abw', style: stil(achse.k0, achse.k0 + (t.soll || 480)) }, stdAbwesend(t)));
  else {
    const ab = stdAbschnitte(t);
    for (const [x, y] of ab) neu.push(el('i', { class: 'leer', style: stil(x, y) }));
    let n = 0;
    const farben = stdTagFarben(t);
    for (const z of ab.length ? t.zeilen : []) {
      const teile = stdStuecke(ab, n, n + z.minuten); n += z.minuten;
      const art = z.status === 'vorschlag' ? ' vor' : stdFehlt(z) ? ' unv' : '', ton = farben.get(z.id);
      const schrift = art ? { farbe: '#1C1C1A', schild: false } : stdSchrift(ton);
      const breit = teile.reduce((w, x, i) => (x[1] - x[0] > teile[w][1] - teile[w][0] ? i : w), 0); // die Beschriftung steht im breiteren Teil
      // Erkennen statt Erinnern: das Feld nennt sich selbst -- „2:00 · Wackersdorf · Leistungsphase 3 · Grundrisse“
      const label = stdDauer(z.minuten) + ' · ' + stdKurz(z) + (z.lph ? ' · Leistungsphase ' + z.lph : '') + (z.satz ? ' · ' + z.satz : '') + (art === ' vor' ? ' (Vorschlag)' : art ? ' (es fehlen Angaben)' : '');
      // Jedes Stück ist ein eigenes Feld: die Hülle .stk hat die genaue Breite der Minuten, das Feld darin lässt rechts 3 px Abstand.
      // Beschriftung: Kurzname, wenn er passt, sonst die Projektnummer, sonst nichts (stdFeldTexte).
      // Der Griff zum Ziehen sitzt nur im aufgeklappten Tag; zugeklappt ist die Spur reine Anzeige.
      teile.forEach(([x, y], i) => neu.push(el('i', { class: 'stk', 'data-id': z.id, style: stil(x, y) },
        el('span', { class: 'st-feld' + art + (tagOffen && STD.detail === z.id ? ' gew' : ''), 'data-id': z.id, role: 'button', tabindex: tagOffen && i === 0 ? '0' : '-1',
          'aria-label': label, title: label, style: (art === ' vor' ? 'color:' + ton : art ? '' : 'background-color:' + ton + ';color:' + schrift.farbe) },
          i === breit ? el('span', { class: 'st-ft' + (schrift.schild ? ' schild' : ''), 'data-kurz': stdKurz(z), 'data-nr': stdNr(z), style: art ? 'color:#1C1C1A' : null }) : null,
          tagOffen && i === teile.length - 1 ? el('b', { class: 'st-griff', 'data-id': z.id }) : null),
        i === teile.length - 1 && z.id === zeigeId ? el('em', { class: 'st-schild' }, stdDauer(z.minuten)) : null)));
    }
    // Soll-Ende nur, wenn die Arbeitszeit abweicht.
    if (ab.length && t.standard === false && t.soll > 0) neu.push(el('b', { class: 'soll', title: 'Soll-Ende ' + stdDauer(stdStuecke(ab, 0, t.soll).at(-1)[1]), style: 'left:' + pz(stdStuecke(ab, 0, t.soll).at(-1)[1]) }));
  }
  spur.replaceChildren(...neu);
  if (spur.isConnected) stdFeldTexte(spur);
}
// Rechte Kante eines Stücks ziehen: rastet in 15-Minuten-Schritten, höchstens bis der Rest des Tages verbraucht ist.
function stdZiehStart(e, spur, t, d, achse) {
  const griff = e.target.closest ? e.target.closest('.st-griff') : null;
  if (!griff || STD.zieht || e.button > 0) return;
  const z = t.zeilen.find((x) => x.id === griff.dataset.id); if (!z) return;
  e.preventDefault();
  const start = z.minuten, hoch = start + stdFrei(t), x0 = e.clientX;
  let weit = 0;
  const jeMinute = spur.getBoundingClientRect().width / (achse.b - achse.a);
  STD.zieht = true; spur.classList.add('zieht');
  try { spur.setPointerCapture(e.pointerId); } catch {}
  stdSpurFuellen(spur, t, achse, z.id);
  const zieh = (ev) => {
    weit = Math.max(weit, Math.abs(ev.clientX - x0));
    const m = Math.max(Math.min(Math.round((start + (ev.clientX - x0) / jeMinute) / 15) * 15, hoch), Math.min(15, start));
    if (m === z.minuten) return;
    z.minuten = m; stdSpurFuellen(spur, t, achse, z.id);
  };
  const ende = (schreiben) => {
    spur.removeEventListener('pointermove', zieh); spur.removeEventListener('pointerup', los); spur.removeEventListener('pointercancel', ab);
    document.removeEventListener('keydown', esc, true);
    try { spur.releasePointerCapture(e.pointerId); } catch {}
    STD.zieht = false; STD.gezogenAm = Date.now();
    const neu = z.minuten; z.minuten = start;
    if (schreiben && neu !== start) stdDauerSetzen(t, z, neu, 0, d);
    else if (schreiben && weit <= 3) stdDetailWahl(z.id); // nicht gezogen, nur geklickt
    else renderStunden();
  };
  const los = () => ende(true), ab = () => ende(false);
  const esc = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); ende(false); } };
  spur.addEventListener('pointermove', zieh); spur.addEventListener('pointerup', los); spur.addEventListener('pointercancel', ab);
  document.addEventListener('keydown', esc, true);
}
function stdSpur(t, d, achse) {
  const spur = el('div', { class: 'st-spur', 'data-tag': t.tag });
  stdSpurFuellen(spur, t, achse);
  spur.addEventListener('pointerdown', (e) => stdZiehStart(e, spur, t, d, achse));
  spur.addEventListener('click', (e) => {
    if (Date.now() - STD.gezogenAm < 350) { e.stopPropagation(); return; } // der Klick, der ein Ziehen beendet, gilt nicht
    const feld = e.target.closest ? e.target.closest('.st-feld') : null;
    if (!feld) return; // freie Spur: der Klick gehört der Tageszeile
    e.stopPropagation();
    if (!e.target.closest('.st-griff')) stdDetailWahl(feld.dataset.id);
  });
  spur.addEventListener('keydown', (e) => {
    const feld = e.target.closest ? e.target.closest('.st-feld') : null;
    if (feld && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); stdDetailWahl(feld.dataset.id); }
  });
  return spur;
}
// ----- Woche als Spalten (Runde 7, 30.11.2026): auf breitem Bildschirm steht die Woche wie ein Kalender da --
// fünf Spalten, die Zeit läuft von oben nach unten auf einer gemeinsamen Stundenachse, jeder Eintrag ist ein Block.
// Schmal (bis 720 px) bleibt es bei einer Zeile je Tag.
const stdBreit = () => window.matchMedia('(min-width:721px)').matches;
// Jedes Projekt der Woche hat seine eigene Farbe: die des Projektpunkts in der Seitenleiste, und wenn die schon ein
// anderes Projekt der Woche trägt, die nächste freie.
function stdWochenFarben(d) {
  const aus = new Map(), belegt = new Set();
  for (const t of d.tage || []) for (const z of t.zeilen || []) {
    if (z.intern || !z.projekt || aus.has(z.projekt)) continue;
    let f = projDot(z.projekt);
    if (belegt.has(f)) f = PROJ_DOTS.find((p) => !belegt.has(p)) || f;
    belegt.add(f); aus.set(z.projekt, f);
  }
  return aus;
}
function stdBlockTon(ton) {
  let f = ton;
  for (let i = 0; i < 6 && stdSchrift(f).schild; i++) f = stdMisch(f, '#1C1C1A', .08);
  return f;
}
// Höhe einer Stunde im Raster: so, dass die Woche ohne Scrollen auf den Bildschirm passt (44 bis 64 px).
const stdStundePx = (root, stunden) => Math.max(44, Math.min(64, Math.floor((Math.max(root.clientHeight, window.innerHeight - 90) - 150) / stunden)));
const stdKann = (t) => !!(t.kommt && t.geht) && t.zustand !== 'abwesend' && t.zustand !== 'frei';
function stdSpalte(t, d, achse, y, spalte) {
  const spur = el('div', { class: 'st-spur v', 'data-tag': t.tag, style: 'grid-column:' + spalte + ';height:' + y(achse.b) + 'px' });
  for (let m = achse.a + 60; m < achse.b; m += 60) spur.append(el('b', { class: 'lin', style: 'top:' + y(m) + 'px' })); // Stundenlinien
  const lage = (a, b) => 'top:' + y(a) + 'px;height:' + Math.max(y(b) - y(a), 0) + 'px';
  if (t.zustand === 'abwesend') spur.append(el('i', { class: 'abw', style: lage(achse.k0, achse.k0 + (t.soll || 480)) }, stdAbwesend(t)));
  else if (t.zustand !== 'frei') {
    const ab = stdAbschnitte(t), farben = stdTagFarben(t), tagOffen = STD.tagOffen === t.tag;
    // Die helle Bahn zeigt die Arbeitszeit nur dort, wo schon etwas steht oder noch etwas fehlt; leere Tage bleiben leer.
    if (!stdLeer(t) && t.zustand !== 'kommt') for (const [a, b] of ab) spur.append(el('i', { class: 'leer', style: lage(a, b) }));
    let n = 0;
    for (const z of ab.length ? t.zeilen : []) {
      const teile = stdStuecke(ab, n, n + z.minuten); n += z.minuten;
      const fehlt = z.fehlt || [];
      const art = z.status === 'vorschlag' ? ' vor' : fehlt.length ? ' unv' : '', ton = farben.get(z.id), fuell = stdBlockTon(ton);
      const gross = teile.reduce((w, x, i) => (x[1] - x[0] > teile[w][1] - teile[w][0] ? i : w), 0); // die Beschriftung steht im größeren Teil
      const hinweis = [fehlt.includes('taetigkeit') ? 'was genau?' : null, fehlt.includes('lph') ? 'Phase?' : null, fehlt.includes('leistungsart') ? 'Leistungsart?' : null].filter(Boolean).join(' · ');
      const label = stdDauer(z.minuten) + ' · ' + stdKurz(z) + (z.lph ? ' · Leistungsphase ' + z.lph : '') + (z.satz ? ' · ' + z.satz : '') + (art === ' vor' ? ' (Vorschlag)' : art ? ' (es fehlen Angaben)' : '');
      teile.forEach(([a, b], i) => {
        const h = y(b) - y(a) - 2; // Höhe des Blocks; darunter bleiben 2 px Abstand
        const platz = Math.floor((h - 10 - 17 - (hinweis ? 16 : 0)) / 15); // Zeilen, die der Satz bekommen kann
        const innen = i !== gross || h < 22 ? null : [
          el('span', { class: 'st-kk' }, el('span', { class: 'st-ft' }, stdKurz(z)),
            hinweis && h < 44 ? el('span', { class: 'st-kh' }, hinweis) : el('span', { class: 'st-kd' }, stdDauer(z.minuten))),
          z.satz && platz >= 1 ? el('span', { class: 'st-ks', style: '-webkit-line-clamp:' + platz }, z.satz) : null,
          hinweis && h >= 44 ? el('span', { class: 'st-kh' }, hinweis) : null];
        spur.append(el('i', { class: 'stk', 'data-id': z.id, style: lage(a, b) },
          el('span', { class: 'st-feld' + art + (tagOffen && STD.detail === z.id ? ' gew' : ''), 'data-id': z.id, role: 'button', tabindex: i === 0 ? '0' : '-1',
            'aria-label': label, title: label, 'data-b': 'z:' + z.id,
            style: art === ' vor' ? 'color:' + ton : art ? '' : 'background-color:' + fuell + ';color:' + stdSchrift(fuell).farbe }, innen)));
      });
    }
  }
  spur.addEventListener('click', (e) => {
    const feld = e.target.closest ? e.target.closest('.st-feld') : null;
    if (feld) stdDetailWahl(feld.dataset.id); else if (stdKann(t)) stdTagWahl(t.tag);
  });
  spur.addEventListener('keydown', (e) => {
    const feld = e.target.closest ? e.target.closest('.st-feld') : null;
    if (feld && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); stdDetailWahl(feld.dataset.id); }
  });
  return spur;
}
function stdSpalten(d, tage, root) {
  // Die Achse reicht nur so weit wie die Tage, an denen etwas steht oder fehlt.
  const mit = tage.filter((t) => t.zeilen.length || (t.zustand === 'offen' && t.tag <= d.heute));
  let achse = stdAchse(tage);
  if (mit.length) {
    let a = Infinity, b = -Infinity;
    for (const t of mit) {
      const ab = stdAbschnitte(t); if (!ab.length) continue;
      const arbeit = ab.reduce((n, [x, y]) => n + y - x, 0), zeit = t.zeilen.reduce((n, z) => n + z.minuten, 0);
      a = Math.min(a, ab[0][0]); b = Math.max(b, ab.at(-1)[1] + Math.max(zeit - arbeit, 0));
    }
    if (a !== Infinity) achse = { a: Math.floor(a / 60) * 60, b: Math.ceil(b / 60) * 60, k0: achse.k0 };
  }
  const std = (achse.b - achse.a) / 60;
  const pxh = stdStundePx(root, std);
  const y = (m) => Math.round((Math.max(achse.a, Math.min(achse.b, m)) - achse.a) / 60 * pxh);
  const ax = el('div', { class: 'st-wa', 'aria-hidden': 'true' });
  for (let i = 0; i <= std; i++) ax.append(el('span', { style: 'top:' + i * pxh + 'px' }, String(achse.a / 60 + i)));
  const raster = el('div', { class: 'st-wg', style: 'grid-template-columns:30px repeat(' + tage.length + ',minmax(0,1fr));--sth:' + pxh + 'px' }, ax);
  tage.forEach((t, nr) => {
    const kann = stdKann(t), offen = STD.tagOffen === t.tag && kann, name = STD_TAG[t.wochentag % 7];
    const [stand, ton, haken, titel] = stdStand(t, d);
    const kopf = el('div', { class: 'st-tk' + (kann ? ' klick' : ''), style: 'grid-column:' + (nr + 2), role: kann ? 'button' : null, tabindex: kann ? '0' : null, 'aria-expanded': kann ? String(offen) : null, 'data-k': kann ? 't:' + t.tag : null,
      onclick: () => { if (kann) stdTagWahl(t.tag); },
      onkeydown: (e) => {
        if (!kann || e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stdTagWahl(t.tag); }
        else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const alle = [...e.currentTarget.closest('.st-blatt').querySelectorAll('.st-tk[role="button"]')];
          alle[alle.indexOf(e.currentTarget) + (e.key === 'ArrowRight' ? 1 : -1)]?.focus();
        }
      } },
      el('div', { class: 'st-wer' }, el('span', { class: 'st-tn', title: name }, name.slice(0, 2)), el('span', { class: 'st-td' }, +t.tag.slice(8, 10) + '.'),
        t.tag === d.heute ? el('em', {}, 'heute') : null),
      el('div', { class: 'st-su', 'data-b': 't:' + t.tag },
        t.zustand === 'frei' ? el('span', {}, t.feiertag || '') : stdLeer(t) && !t.gebucht ? null : el('b', { class: stdBlass(t) ? 'leise' : '' }, stdSumme(t)),
        stand ? el('span', { class: ton, title: titel || null }, haken ? stdIco('ok') : null, stand) : null));
    // Unter dem Raster, über die ganze Breite: der angeklickte Tag mit Arbeitszeit-Satz und seinen Einträgen (derselbe Aufbau wie schmal).
    let unten = null;
    if (offen) {
    const zeilen = stdZeilen(t, d);
    const sag = t.zeilen.some((z) => (z.fehlt || []).includes('taetigkeit'))
      ? el('div', { class: 'st-sag' }, stdIco('rede'), el('span', {}, 'Was genau du gemacht hast, sagst du Claude.')) : null;
    unten = el('div', { class: 'st-tb st-wu', 'data-tag': t.tag }, el('div', { class: 'st-wut' }, STD_TAG[t.wochentag % 7] + ', ' + stdLang(t.tag)),
      stdArbeitszeit(t, d), zeilen.length ? el('div', { class: 'st-zeilen' }, zeilen) : null, sag);
    }
    // .st-tag hat keinen eigenen Kasten (display:contents): Kopf, Spalte und der offene Tag liegen direkt im Raster.
    raster.append(el('div', { class: 'st-tag' + (t.tag === d.heute ? ' heute' : '') + (stdBlass(t) ? ' blass' : '') + (offen ? ' offen' : ''), 'data-tag': t.tag }, kopf, stdSpalte(t, d, achse, y, nr + 2), unten));
  });
  return stdPaaren(el('div', { class: 'st-blatt st-wo' }, raster, d.tage.some((x) => x.zeilen.length) ? null : stdLeerWoche()));
}
// Passt der Projektname nicht neben die Dauer, weicht die Dauer; passt er auch allein nicht, kürzt CSS ihn mit Auslassungspunkten.
function stdBlockTexte(root) {
  for (const k of root.querySelectorAll('.st-spur.v .st-kk')) {
    const name = k.firstElementChild, rest = k.lastElementChild;
    if (rest !== name && rest.classList.contains('st-kd') && name.scrollWidth > name.clientWidth + 1) rest.remove();
  }
}
// Kleiner runder Knopf mit Strich-Icon; data-k hält den Tastaturfokus über das Neuzeichnen.
function stdRund(icon, label, key, gesperrt, tun) {
  return el('button', { class: 'st-rund', 'aria-label': label, title: label, 'data-k': key, disabled: gesperrt ? '' : null,
    onclick: () => { STD.fokus = key; tun(); } }, stdIco(icon));
}
// Arbeitszeit als ein Satz; ein Klick klappt darunter die Zeile mit −/+ auf (kein Dialog).
function stdArbeitszeit(t, d) {
  if (!t.kommt || !t.geht) return [];
  const offen = STD.azOffen === t.tag, key = 'az:' + t.tag;
  const pa = t.pause_ab && stdAbschnitte(t).length === 2 ? stdMin(t.pause_ab) : null;
  const aus = [el('button', { class: 'st-az', 'data-k': key, 'aria-expanded': String(offen), title: 'Arbeitszeit ändern', onclick: () => stdAzWahl(t.tag) },
    el('span', {}, t.kommt + ' – ' + t.geht + (t.pause ? ' · Pause ' + (pa != null ? stdDauer(pa) + ' – ' + stdDauer(pa + t.pause) : stdDauer(t.pause)) : ' · ohne Pause')),
    t.standard ? ' · wie immer' : '')];
  if (!offen) return aus;
  const k = stdMin(t.kommt), g = stdMin(t.geht), p = t.pause || 0, belegt = Math.max((t.gebucht || 0) + (t.unvollstaendig || 0) + (t.vorschlag || 0), 15);
  const gruppe = (name, wert, feld, min, weniger, mehr, wOk, mOk) => el('span', { class: 'st-azg' }, name + ' ', el('b', {}, stdDauer(wert)),
    stdRund('minus', weniger, 'a:' + t.tag + ':' + feld + ':-', !wOk, () => stdZeitSetzen(t, feld, min - 15, d)),
    stdRund('plus', mehr, 'a:' + t.tag + ':' + feld + ':+', !mOk, () => stdZeitSetzen(t, feld, min + 15, d)));
  aus.push(el('div', { class: 'st-azp' },
    gruppe('Kommen', k, 'kommt', k, 'Kommen früher', 'Kommen später', k >= 15, g - k - 15 - p >= belegt),
    gruppe('Gehen', g, 'geht', g, 'Gehen früher', 'Gehen später', g - 15 - k - p >= belegt, g + 15 <= 1440),
    gruppe('Pause', p, 'pause', p, 'Pause kürzer', 'Pause länger', p >= 15, g - k - p - 15 >= belegt && p + 15 <= 180)));
  return aus;
}
// Die Zeilen eines Tages: Dauer · Punkt · Projekt · LPH — Satz, rechts in eigenen Spalten der Bestätigungsknopf und −/+.
function stdZeilen(t, d) {
  const aus = [], frei = stdFrei(t), farben = stdTagFarben(t);
  const vor = t.zeilen.filter((z) => z.status === 'vorschlag');
  const knopf = (dunkel, text, fn, body) => el('button', { class: 'st-pille ' + (dunkel ? 'd' : 'h'),
    onclick: (e) => stundenKlick(e.currentTarget, fn, body) }, text);
  const rot = (wort, was) => el('span', { class: 'st-rot', title: 'Es fehlt: ' + STD_FEHLT[was] }, wort);
  for (const z of t.zeilen) {
    const istVor = z.status === 'vorschlag', fehlt = z.fehlt || [], offen = STD.detail === z.id;
    const passt = istVor && z === vor.at(-1)
      ? knopf(true, vor.length > 1 ? 'Alle passen' : 'Passt', 'assistant_stunden_bestaetigen', { p_tag: t.tag }) : null;
    // Eine Zeile je Eintrag: Dauer · Punkt · Kurzname · Satz · rechts LPH n. Fehlt etwas, steht dort ein kurzes rotes Wort.
    const kopf = el('div', { class: 'st-zk', role: 'button', tabindex: '0', 'aria-expanded': String(offen), 'data-k': 'r:' + z.id,
      onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); stdDetailWahl(z.id); } } },
      el('b', { class: 'st-d' }, stdDauer(z.minuten)),
      el('i', { class: 'st-p' + (istVor ? ' vor' : ''), style: (istVor ? 'color:' : 'background:') + farben.get(z.id) }),
      el('div', { class: 'st-t' }, istVor ? el('span', { class: 'st-chip' }, 'Vorschlag') : null,
        el('span', { class: 'st-pn', 'data-voll': stdKurz(z), title: stdName(z) }, stdKurz(z)),
        z.satz ? el('span', { class: 'st-sz', title: z.satz }, z.satz) : null,
        fehlt.includes('taetigkeit') ? rot('was genau?', 'taetigkeit') : null),
      passt ? el('div', { class: 'st-akt' }, passt) : null,
      el('div', { class: 'st-re' }, z.intern ? null : [
        fehlt.includes('lph') ? rot('Phase?', 'lph') : z.lph ? el('span', {}, 'LPH ' + z.lph) : null,
        fehlt.includes('leistungsart') ? rot('Leistungsart?', 'leistungsart') : z.besondere_leistung === true ? el('span', { class: 'st-bl' }, '· besondere Leistung') : null]));
    aus.push(el('div', { class: 'st-zl klick' + (fehlt.length ? ' unv' : '') + (offen ? ' gew auf' : ''), 'data-id': z.id, 'data-b': 'z:' + z.id,
      onclick: (e) => { if (e.target.closest('.st-zk') && !e.target.closest('button')) stdDetailWahl(z.id); } },
      kopf, offen ? stdAuf(t, z, d, frei) : null));
  }
  // Rest des Tages mit „Rest als Bürozeit“: nur, wo schon etwas steht, oder heute -- nicht an jedem leeren Tag.
  if (t.zustand === 'offen' && frei > 0 && t.tag <= d.heute && (t.zeilen.length || t.tag === d.heute)) {
    aus.push(el('div', { class: 'st-zl leise' }, el('div', { class: 'st-zk' },
      el('b', { class: 'st-d' }, stdDauer(frei)), el('i', { class: 'st-p ring' }),
      el('div', { class: 'st-t' }, 'Rest des Tages'),
      el('div', { class: 'st-akt' }, knopf(false, 'Rest als Bürozeit', 'assistant_stunden_tag', { p_tag: t.tag, p_zeilen: [{ projekt: 'intern', rest: true }] })))));
  }
  return aus;
}
// Aufgeklappter Eintrag: klappt in seiner eigenen Zeile nach unten auf und zeigt nur, was nicht schon in der Zeile steht.
function stdAuf(t, z, d, frei) {
  const fehlt = z.fehlt || [], lage = stdLage(t, z);
  const setze = (text, label, an, key, body, art = '') => el('button', { class: 'st-wahl' + art + (an ? ' an' : ''), 'aria-label': label, 'aria-pressed': String(!!an), title: label, 'data-k': key,
    onclick: (e) => stundenKlick(e.currentTarget, 'assistant_stunden_setzen', { p_id: z.id, ...body }) }, text);
  const herkunft = { eingesprochen: 'über Claude', board: 'im Board', pruefstand: 'Prüfstand' }[z.quelle] || (z.quelle ? z.quelle[0].toUpperCase() + z.quelle.slice(1) : '');
  const voll = !z.intern && z.projekt && z.projekt !== stdKurz(z) ? z.projekt : '';
  return el('div', { class: 'st-auf' },
    el('div', { class: 'st-ar' }, el('span', { class: 'st-al' }, 'Dauer'),
      stdRund('minus', '15 Minuten weniger', 'd:' + z.id + ':-', z.minuten <= 15, () => stdDauerSetzen(t, z, Math.max(z.minuten - 15, 15), 400, d)),
      stdRund('plus', '15 Minuten mehr', 'd:' + z.id + ':+', frei <= 0, () => stdDauerSetzen(t, z, z.minuten + Math.min(15, frei), 400, d)),
      lage.length ? el('span', { class: 'st-neben st-uz', title: 'rechnerisch, aus der Reihenfolge der Einträge' }, lage.map(([a, b]) => stdDauer(a) + ' – ' + stdDauer(b)).join(' und ')) : null),
    z.intern ? null : el('div', { class: 'st-ar' },
      el('span', { class: 'st-ag' }, el('span', { class: 'st-al' }, 'Leistungsphase'),
        [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => setze(String(n), 'Leistungsphase ' + n, z.lph === n, 'l:' + z.id + ':' + n, { p_lph: n }, ' zf'))),
      el('span', { class: 'st-ag' }, el('span', { class: 'st-al' }, 'Leistung'),
        setze('Grund', 'Grundleistung', z.besondere_leistung === false, 'b:' + z.id + ':0', { p_besondere: false }),
        setze('Besondere', 'Besondere Leistung', z.besondere_leistung === true, 'b:' + z.id + ':1', { p_besondere: true }))),
    el('div', { class: 'st-ar' },
      el('span', { class: 'st-af' }, el('span', {}, [voll, herkunft].filter(Boolean).join(' · ')),
        el('button', { class: 'st-text', 'data-k': 'x:' + z.id, onclick: async (e) => {
          const knopf = e.currentTarget;
          if (!await uiFrage(stdDauer(z.minuten) + ' ' + stdName(z) + ' entfernen?', { ok: 'Entfernen', gefahr: true })) return;
          STD.detail = null;
          stundenKlick(knopf, 'assistant_stunden_entfernen', { p_id: z.id, p_entfernen: true });
        } }, 'Entfernen'))));
}
// Stück und Zeile gehören zusammen: Überfahren oder Fokussieren des einen hebt das andere hervor.
function stdPaaren(mitte) {
  const zeige = (e, an) => {
    const id = e.target.closest ? e.target.closest('.st-feld, .st-zl')?.dataset.id : null;
    for (const x of mitte.querySelectorAll('.hin')) x.classList.remove('hin');
    if (an && id) for (const x of mitte.querySelectorAll('.st-feld[data-id="' + id + '"], .st-zl[data-id="' + id + '"]')) x.classList.add('hin');
  };
  mitte.addEventListener('pointerover', (e) => zeige(e, true));
  mitte.addEventListener('pointerleave', (e) => zeige(e, false));
  mitte.addEventListener('focusin', (e) => zeige(e, true));
  mitte.addEventListener('focusout', (e) => zeige(e, false));
  return mitte;
}
// Zustand eines Tages in Worten, als Zeilen [Text, Klasse, mit Haken]. Orange = Zeit fehlt, Rot = Angabe fehlt, sonst grau.
function stdStand(t, d) {
  if (t.zustand === 'abwesend' || stdLeer(t)) return ['', '', false]; // Urlaub/Krank steht als Wort in der Spur, rechts nur die Stunden
  const rest = t.rest > 0 && t.tag <= d.heute ? stdDauer(t.rest) + ' offen' : '';
  if (t.unvollstaendig > 0) return [stdDauer(t.unvollstaendig) + ' fehlen Angaben', 'rot', false, rest ? 'außerdem ' + rest : null];
  if (t.zustand === 'kommt' || t.tag > d.heute) return ['geplant', '', false];
  if (t.zustand === 'fertig') return ['fertig' + (t.mehr > 0 ? ' +' + stdDauer(t.mehr) : ''), '', true];
  return [rest || 'offen', 'off', false, 'noch nicht verteilt'];
}
const stdSumme = (t) => (t.zustand === 'abwesend' || t.zustand === 'kommt' ? stdDauer(t.soll) : stdLeer(t) && !t.gebucht ? '–' : stdDauer(t.gebucht));
const stdBlass = (t) => t.zustand === 'abwesend' || t.zustand === 'kommt' || stdLeer(t);
function stdLeerWoche() {
  // Leerzustand statt Dauerbeschriftung: nur wenn die Woche noch keinen Eintrag hat.
  return el('div', { class: 'st-leerw' }, el('b', {}, 'Diese Woche steht noch nichts drin.'),
    el('span', {}, 'Erzähl Claude, was du gemacht hast, zum Beispiel: „Heute Vormittag Hemau, Details Treppenhaus, danach Baustelle Wenzenbach.“'));
}
function stdPlatzhalter(n) {
  return el('div', { class: 'st-blatt st-laedt', 'aria-busy': 'true', 'aria-label': 'Wird geladen' }, Array.from({ length: n }, () => el('div', { class: 'st-ph' }, el('i'), el('i'), el('i'))));
}
function stdFehler(text, nochmal) {
  return el('div', { class: 'st-leer' }, el('span', {}, text), nochmal ? el('button', { class: 'st-text', onclick: nochmal }, 'Nochmal versuchen') : null);
}

// ----- Büro-Ansicht (Leitung und Buchhaltung): wer ist für den Monat noch nicht fertig? Nur Summen, keine Zeilen, Sätze, Uhrzeiten. -----
const stdMonatJetzt = () => (STD.d?.heute || STD.jetzt?.heute || new Date().toISOString()).slice(0, 8) + '01';
const stdStd = (m) => Math.floor((m || 0) / 60).toLocaleString('de-DE') + ':' + String((m || 0) % 60).padStart(2, '0');
const stdNachVor = (name) => { const w = String(name).trim().split(/\s+/); return w.length < 2 ? String(name) : w.at(-1) + ', ' + w.slice(0, -1).join(' '); };
const stdLeute = (m) => [...(m.personen || [])].sort((a, b) => stdNachVor(a.person).localeCompare(stdNachVor(b.person), 'de'));
const stdTageWort = (n, wort) => n + (n === 1 ? ' Tag ' : ' Tage ') + wort;
// Einmal je Sitzung still fragen, ob die Person die Büro-Auswertung sehen darf; nur dann erscheint der Umschalter.
async function stundenBueroPruefen() {
  if (STD.bueroDarf != null || STD.bueroPrueft) return;
  STD.bueroPrueft = true;
  const r = await restRpc('assistant_stunden_buero', {}).catch(() => null);
  if (!r) { STD.bueroPrueft = false; return; }
  STD.bueroDarf = !r.fehler;
  if (STD.bueroDarf && !STD.bm && (!STD.bmErster || STD.bmErster === r.monat)) { STD.bm = r; STD.bmErster = r.monat; }
  if (!STD.bueroDarf) STD.sicht = 'meine';
  else if (STD.sicht === 'buero' && !STD.bm) stundenBueroLade(STD.bmErster || r.monat);
  if (S.active?.typ === 'stunden') { renderStunden(); renderTopbar(); }
}
async function stundenBueroLade(erster, still) {
  STD.bmErster = erster;
  const nr = ++STD.bmNr;
  if (!still) { STD.bm = null; STD.bPerson = null; }
  STD.holt++;
  const r = await restRpc('assistant_stunden_buero', { p_monat: erster }).catch(() => ({ fehler: 'Die Büro-Auswertung konnte gerade nicht geladen werden.' }));
  STD.holt--;
  if (nr !== STD.bmNr || (still && (r.fehler || JSON.stringify(r) === JSON.stringify(STD.bm)))) return;
  STD.bm = r;
  if (S.active?.typ === 'stunden' && STD.sicht === 'buero') { renderStunden(); renderTopbar(); }
}
function stdSichtWahl(k) {
  STD.sicht = k;
  if (k === 'buero' && !STD.bm) stundenBueroLade(STD.bmErster || stdMonatJetzt());
  renderStunden(); renderTopbar();
  [...document.querySelectorAll('[data-k="seg:' + k + '"]')].find((b) => b.offsetParent !== null)?.focus();
}
function stdBuero() {
  const m = STD.bm, inh = el('div', { class: 'st-inh st-buero' });
  if (!m) { inh.append(stdPlatzhalter(6)); return inh; }
  if (m.fehler) { inh.append(stdFehler(m.fehler, () => { stundenBueroLade(STD.bmErster); renderStunden(); })); return inh; }
  const leute = stdLeute(m);
  if (!leute.length) { inh.append(el('div', { class: 'st-leer' }, 'In diesem Monat hat noch niemand Stunden eingetragen.')); return inh; }
  const fertig = (p) => !p.offene_tage && !p.unvollstaendig_minuten, nicht = leute.filter((p) => !fertig(p)).length;
  // Genau ein Satz als Antwort auf die Hauptfrage.
  inh.append(el('div', { class: 'st-bsatz' }, nicht ? nicht + ' von ' + leute.length + (nicht === 1 ? ' ist' : ' sind') + ' noch nicht fertig.'
    : leute.length === 1 ? 'Die eine Person ist fertig.' : 'Alle ' + leute.length + ' sind fertig.'));
  const blatt = el('div', { class: 'st-blatt' });
  for (const p of leute) {
    const offen = STD.bPerson === p.person, key = 'bp:' + p.person;
    const stand = fertig(p) ? el('span', { class: 'ok' }, stdIco('ok'), 'fertig')
      : p.unvollstaendig_minuten ? el('span', { class: 'rot', title: p.offene_tage ? 'außerdem ' + stdTageWort(p.offene_tage, 'offen') : null }, stdStd(p.unvollstaendig_minuten) + ' fehlen Angaben')
      : el('span', { class: 'off', title: 'noch nicht verteilt' }, stdTageWort(p.offene_tage, 'offen'));
    const dazu = [p.urlaub_tage ? stdTageWort(p.urlaub_tage, 'Urlaub') : '', p.krank_tage ? stdTageWort(p.krank_tage, 'krank') : '',
      p.mehr_minuten > 0 ? '+' + stdStd(p.mehr_minuten) : p.mehr_minuten < 0 ? '−' + stdStd(-p.mehr_minuten) : ''].filter(Boolean).join(' · ');
    // Aufgeklappt: Summen je Projekt (die Phasen gibt es je Person nicht in den Daten), darunter die Bürozeit.
    const teile = (m.projekte || []).map((pr) => [pr.projekt, pr.personen?.find((x) => x.person === p.person)?.minuten || 0]).filter((x) => x[1] > 0);
    const intern = (m.intern || []).find((x) => x.person === p.person)?.minuten || 0;
    blatt.append(el('div', { class: 'st-bp' + (offen ? ' offen' : ''), 'data-person': p.person },
      el('div', { class: 'st-bk', role: 'button', tabindex: '0', 'aria-expanded': String(offen), 'data-k': key,
        onclick: () => { STD.bPerson = offen ? null : p.person; STD.fokus = key; renderStunden(); },
        onkeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); STD.bPerson = offen ? null : p.person; STD.fokus = key; renderStunden(); }
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') stdPfeil(e, '.st-bk');
        } },
        el('span', { class: 'st-bn' }, stdNachVor(p.person)),
        el('span', { class: 'st-bs' }, el('b', {}, stdStd(p.verteilt_minuten)), p.soll_minuten ? ' von ' + stdStd(p.soll_minuten) : el('span', { class: 'st-neben' }, ' kein Soll')),
        el('span', { class: 'st-bz' }, stand, dazu ? el('span', { class: 'st-neben' }, '· ' + dazu) : null)),
      offen ? el('div', { class: 'st-bd' },
        teile.map(([name, min]) => el('div', { class: 'st-bx' }, el('span', { class: 'st-pn', 'data-voll': name, title: name }, name), el('b', {}, stdStd(min)))),
        intern ? el('div', { class: 'st-bx' }, el('span', {}, 'Bürozeit'), el('b', {}, stdStd(intern))) : null,
        !teile.length && !intern ? el('div', { class: 'st-bx leer' }, 'Noch nichts verteilt, das zählt.') : null) : null));
  }
  inh.append(blatt);
  // Nebenfrage „Wo gingen die Stunden hin?“: zugeklappt hinter der Überschrift.
  inh.append(el('button', { class: 'st-bh', 'aria-expanded': String(!!STD.bProjekte), 'data-k': 'bproj',
    onclick: () => { STD.bProjekte = !STD.bProjekte; STD.fokus = 'bproj'; renderStunden(); } },
    stdIco(STD.bProjekte ? 'runter' : 'rechts'), 'Projekte im Monat (' + stdStd(m.minuten) + ')'));
  if (STD.bProjekte) inh.append(el('div', { class: 'st-blatt st-bproj' },
    (m.projekte || []).map((pr) => el('div', { class: 'st-by' }, el('span', { class: 'st-pn', 'data-voll': pr.projekt, title: pr.projekt }, pr.projekt),
      el('span', { class: 'st-neben' }, (pr.phasen || []).map((ph) => (ph.lph ? 'LPH ' + ph.lph : 'ohne Phase') + ' ' + stdStd(ph.minuten)).join(' · ')), el('b', {}, stdStd(pr.minuten)))),
    el('div', { class: 'st-by' }, el('span', {}, 'Bürozeit'), el('span'), el('b', {}, stdStd(m.intern_minuten))),
    el('div', { class: 'st-by' }, el('span', {}, 'Urlaub, krank'), el('span'), el('b', {}, stdStd(m.abwesend_minuten)))));
  return inh;
}
// „Monat als Excel“: CSV für Excel im Browser (Semikolon, UTF-8 mit BOM, Dezimalkomma), nur Summen.
function stdBueroCsv() {
  const m = STD.bm;
  if (!m || m.fehler) return;
  const f = (x) => { const s = String(x ?? ''); return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const h = (min) => ((min || 0) / 60).toFixed(2).replace('.', ',');
  const z = [];
  const block = (titel, kopf, zeilen) => { if (z.length) z.push(''); z.push(titel, kopf.join(';'), ...zeilen.map((r) => r.map(f).join(';'))); };
  block('Personen', ['Name', 'Arbeitstage', 'Anwesend (Std)', 'Soll (Std)', 'Mehr/Minder (Std)', 'Verteilt (Std)', 'Zählt noch nicht (Std)', 'Urlaubstage', 'Krankheitstage', 'Offene Tage'],
    stdLeute(m).map((p) => [stdNachVor(p.person), p.arbeitstage ?? '', h(p.anwesend_minuten), h(p.soll_minuten), h(p.mehr_minuten), h(p.verteilt_minuten), h(p.unvollstaendig_minuten), p.urlaub_tage || 0, p.krank_tage || 0, p.offene_tage || 0]));
  block('Projekte nach Leistungsphase', ['Projekt', 'LPH', 'Stunden'], (m.projekte || []).flatMap((pr) => (pr.phasen || []).map((ph) => [pr.projekt, ph.lph ?? '', h(ph.minuten)])));
  block('Projekte nach Person', ['Projekt', 'Person', 'Stunden'], (m.projekte || []).flatMap((pr) => (pr.personen || []).map((x) => [pr.projekt, stdNachVor(x.person), h(x.minuten)])));
  block('Bürozeit', ['Person', 'Stunden'], (m.intern || []).map((x) => [stdNachVor(x.person), h(x.minuten)]));
  const a = el('a', { href: URL.createObjectURL(new Blob(['﻿' + z.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' })), download: 'Stunden-' + m.monat.slice(0, 7) + '.csv' });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
// Mitte eines Tages: Zeitleiste, Arbeitszeit-Satz, Zeilen. Feiertage und freie Tage haben keine Spur.
function stdTag(t, d, achse) {
  const offen = STD.tagOffen === t.tag, kann = !!(t.kommt && t.geht) && t.zustand !== 'abwesend' && t.zustand !== 'frei';
  const [stand, ton, haken, titel] = stdStand(t, d);
  const kopf = el('div', { class: 'st-tk' + (kann ? ' klick' : ''), role: kann ? 'button' : null, tabindex: kann ? '0' : null, 'aria-expanded': kann ? String(offen) : null, 'data-k': kann ? 't:' + t.tag : null,
    onclick: () => { if (kann) stdTagWahl(t.tag); },
    onkeydown: (e) => {
      if (!kann || e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stdTagWahl(t.tag); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') stdPfeil(e, '.st-tk[role="button"], .st-grp');
    } },
    el('div', { class: 'st-wer' }, el('span', { class: 'st-tn', title: STD_TAG[t.wochentag % 7] }, STD_TAG[t.wochentag % 7].slice(0, 2)), el('span', { class: 'st-td' }, stdDatum(t.tag)),
      t.tag === d.heute ? el('em', {}, 'heute') : null),
    t.zustand === 'frei' ? el('div', { class: 'st-frei' }, t.feiertag || 'frei') : stdSpur(t, d, achse),
    el('div', { class: 'st-su', 'data-b': 't:' + t.tag }, el('b', { class: stdBlass(t) ? 'leise' : '' }, stdSumme(t)),
      stand ? el('span', { class: ton, title: titel || null }, haken ? stdIco('ok') : null, stand) : null));
  // Aufgeklappt: Arbeitszeit-Satz, die einzeiligen Einträge, der Rest. Zugeklappt steht davon nichts da.
  const zeilen = offen && kann ? stdZeilen(t, d) : [];
  // Der Hinweis an Claude steht nur, wo er gebraucht wird: am offenen Tag, dem noch gesagt werden muss, was genau gemacht wurde.
  const sag = t.zeilen.some((z) => (z.fehlt || []).includes('taetigkeit'))
    ? el('div', { class: 'st-sag' }, stdIco('rede'), el('span', {}, 'Was genau du gemacht hast, sagst du Claude.')) : null;
  return stdPaaren(el('div', { class: 'st-tag' + (t.tag === d.heute ? ' heute' : '') + (stdBlass(t) ? ' blass' : '') + (offen && kann ? ' offen' : ''), 'data-tag': t.tag },
    kopf, offen && kann ? el('div', { class: 'st-tb' }, stdArbeitszeit(t, d), zeilen.length ? el('div', { class: 'st-zeilen' }, zeilen) : null, sag) : null));
}
// Pfeil hoch/runter wechselt zwischen den Zeilen einer Liste (Tage bzw. Personen).
function stdPfeil(e, auswahl) {
  e.preventDefault();
  const alle = [...e.currentTarget.closest('.st-blatt').querySelectorAll(auswahl)];
  alle[alle.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
}
// Monat zum Blättern: KW-Zeilen × Mo–Fr; ein Klick auf einen Tag springt in dessen Woche (der Monat bleibt stehen).
function stdMonat(d) {
  const erster = STD.monErster || d.monat.erster;
  const m = STD.mon?.erster === erster ? STD.mon : d.monat.erster === erster ? d.monat : null;
  const kal = el('div', { class: 'st-kal' }, el('span'), ['Mo', 'Di', 'Mi', 'Do', 'Fr'].map((n) => el('span', { class: 'kopf' }, n)));
  const wochen = new Map();
  for (const x of m?.tage || []) {
    const mo = stdPlus(x.tag, 1 - stdWt(x.tag));
    if (!wochen.has(mo)) wochen.set(mo, []);
    wochen.get(mo)[stdWt(x.tag) - 1] = x;
  }
  const KLASSE = { fertig: 'f', offen: 'o', abwesend: 'a', frei: 'z0', vor: 'z0', kommt: 'z1' };
  const WORT = { fertig: 'fertig', offen: 'offen', abwesend: 'abwesend', frei: 'frei', vor: 'ohne Eintrag', kommt: 'kommt noch' };
  for (const [mo, zeile] of wochen) {
    kal.append(el('span', { class: 'kw' + (mo === d.woche_von ? ' an' : '') }, String(stdKw(mo))));
    for (let i = 0; i < 5; i++) {
      const x = zeile[i];
      const wort = x ? STD_TAG[i + 1] + ', ' + stdDatum(x.tag) + ' · ' + (x.feiertag || (x.zustand === 'abwesend' && x.art === 'krank' ? 'krank' : WORT[x.zustand] || '')) : '';
      // Klick auf einen Tag springt in dessen Woche und klappt das Raster wieder zu.
      kal.append(x ? el('button', { class: (KLASSE[x.zustand] || 'z0') + (x.tag === d.heute ? ' h' : ''), 'data-tag': x.tag, title: wort, 'aria-label': wort,
        onclick: () => { STD.monatOffen = false; STD.tagOffen = null; STD.detail = null; stundenLade(x.tag); renderStunden(); renderTopbar(); } }) : el('span'));
    }
  }
  const hatFertig = (m?.tage || []).some((x) => x.zustand === 'fertig');
  return el('div', { class: 'st-mon' },
    el('div', { class: 'st-monk' },
      el('button', { class: 'st-pf', 'aria-label': 'Monat davor', title: 'Monat davor', onclick: () => { stundenMonatLade(stdMonatPlus(erster, -1)); renderStunden(); } }, stdIco('links')),
      el('h3', {}, STD_MONAT[+erster.slice(5, 7) - 1] + ' ' + erster.slice(0, 4)),
      el('button', { class: 'st-pf', 'aria-label': 'Monat danach', title: 'Monat danach', onclick: () => { stundenMonatLade(stdMonatPlus(erster, 1)); renderStunden(); } }, stdIco('rechts')),
      erster === d.heute.slice(0, 8) + '01' ? null
        : el('button', { class: 'st-text', onclick: () => { stundenMonatLade(d.heute.slice(0, 8) + '01'); renderStunden(); } }, 'Heute')),
    kal,
    el('div', { class: 'st-monf' },
      el('span', { class: m?.offen ? 'off' : '' }, !m ? 'Lade…' : m.offen ? (m.offen === 1 ? '1 Tag offen' : m.offen + ' Tage offen') : hatFertig ? 'alles fertig' : ''),
      m?.minuten != null ? el('span', {}, stdDauer(m.minuten) + ' verteilt') : null),
    el('div', { class: 'st-leg' }, el('span', {}, el('i', { class: 'f' }), 'fertig'), el('span', {}, el('i', { class: 'o' }), 'offen'),
      el('span', {}, el('i', { class: 'a' }), 'abwesend')));
}

// Zu lange Projektnamen am Wortende kürzen (CSS allein schneidet mitten im Wort). Der volle Name steht in data-voll.
function stdKuerzen(root) {
  for (const p of root.querySelectorAll('.st-pn[data-voll]')) {
    if (p.offsetParent === null) continue;
    const worte = p.dataset.voll.split(' ');
    p.textContent = p.dataset.voll;
    for (let n = worte.length - 1; n >= 1 && p.scrollWidth > p.clientWidth + 1; n--) p.textContent = worte.slice(0, n).join(' ').replace(/[\s,·–-]+$/, '') + ' …';
  }
  stdFeldTexte(root);
}
// Beschriftung der Felder in der Spur: Kurzname, wenn er hineinpasst, sonst die Projektnummer, sonst nichts.
function stdFeldTexte(root) {
  for (const ft of root.querySelectorAll('.st-ft[data-kurz]')) {
    const feld = ft.parentElement;
    if (feld.offsetParent === null) continue;
    ft.textContent = '';
    for (const text of [ft.dataset.kurz, ft.dataset.nr]) {
      if (!text) continue;
      ft.textContent = text;
      if (ft.getBoundingClientRect().width <= feld.clientWidth - 12) break;
      ft.textContent = '';
    }
  }
}
function stdAzWahl(tag) {
  STD.azOffen = STD.azOffen === tag ? null : tag;
  STD.fokus = 'az:' + tag;
  renderStunden();
}
let stdGroesse = 0;
window.addEventListener('resize', () => {
  clearTimeout(stdGroesse);
  stdGroesse = setTimeout(() => { const root = document.getElementById('stunden-root'); if (root && S.active?.typ === 'stunden') renderStunden(); }, 120);
});
document.addEventListener('keydown', (e) => {
  // Esc klappt erst den offenen Eintrag zu, dann den offenen Tag.
  if (e.key !== 'Escape' || (!STD.detail && !STD.tagOffen) || STD.zieht || S.active?.typ !== 'stunden' || document.querySelector('.uidlg-karte')) return;
  if (STD.detail) { STD.fokus = 'r:' + STD.detail; STD.detail = null; }
  else { STD.fokus = 't:' + STD.tagOffen; STD.tagOffen = null; STD.azOffen = null; }
  renderStunden();
});
function renderStunden() {
  const root = document.getElementById('stunden-root'); if (!root || STD.zieht) return;
  const oben = root.scrollTop;
  const fokus = STD.fokus || (root.contains(document.activeElement) ? document.activeElement.dataset.k : null);
  root.innerHTML = '';
  const d = STD.d;
  const zurueck = el('button', { class: 'st-pf st-zurueck', 'aria-label': 'Zurück zu Mein Dashboard', title: 'Zurück zu Mein Dashboard',
    onclick: () => wechsle('radar', null, 'Mein Dashboard') }, stdIco('links'));
  const fertig = () => {
    stdKuerzen(root); stdBlitzZeigen(root);
    root.scrollTop = oben;
    // Tastaturfokus über das Neuzeichnen halten.
    if (fokus) [...root.querySelectorAll('[data-k="' + fokus + '"]')].find((b) => b.offsetParent !== null && !b.disabled)?.focus({ preventScroll: true });
    STD.fokus = null;
  };
  root.append(el('div', { class: 'st-hnav' }, zurueck, stundenNav()));
  if (STD.sicht === 'buero' && STD.bueroDarf) { root.append(stdBuero()); fertig(); return; }
  // Zustände: lädt (ruhige Platzhalter in Tageshöhe), Fehler (ein Satz, „Nochmal versuchen“), keine Arbeitszeit hinterlegt.
  if (!d) {
    if (!stdBreit()) { root.append(el('div', { class: 'st-inh' }, stdPlatzhalter(5))); return; }
    const hoch = 42 + 10 * stdStundePx(root, 10);
    root.append(el('div', { class: 'st-inh breit' }, el('div', { class: 'st-blatt st-wo st-laedt', 'aria-busy': 'true', 'aria-label': 'Wird geladen' },
      el('div', { class: 'st-wg', style: 'grid-template-columns:30px repeat(5,minmax(0,1fr));grid-template-rows:' + hoch + 'px' }, el('div'), Array.from({ length: 5 }, () => el('div', { class: 'st-ph v' }, el('i')))))));
    return;
  }
  if (d.fehler) { root.append(el('div', { class: 'st-inh' }, stdFehler(d.fehler, () => { STD.d = null; renderStunden(); stundenLade(STD.ziel); }))); fertig(); return; }
  if (!d.kennzahlen?.soll_hinterlegt) { root.append(el('div', { class: 'st-inh' }, el('div', { class: 'st-leer' }, 'Für dich ist noch keine Arbeitszeit hinterlegt. Das richtet das Büro ein.'))); return; }
  const tage = stdTage(d), achse = stdAchse(tage);
  if (STD.tagOffen && !tage.some((t) => t.tag === STD.tagOffen)) { STD.tagOffen = null; STD.detail = null; }
  STD.farben = stdWochenFarben(d);
  const ganzLeer = !d.tage.some((t) => t.zeilen.length) && tage.every((t) => !t.zeilen.length && t.tag !== d.heute && t.standard !== false
    && (t.zustand === 'vor' || t.zustand === 'kommt' || (t.zustand === 'frei' && !t.feiertag)));
  if (stdBreit() && !ganzLeer) { root.append(el('div', { class: 'st-inh breit' }, STD.monatOffen ? stdMonat(d) : null, stdSpalten(d, tage, root))); stdBlockTexte(root); fertig();
    // Der angeklickte Tag steht unter dem Raster: nur so weit nachrücken, dass er ganz zu sehen ist.
    const unten = root.querySelector('.st-wu');
    if (unten) { const u = unten.getBoundingClientRect(), r = root.getBoundingClientRect(); if (u.bottom > r.bottom) root.scrollTop += Math.min(u.bottom - r.bottom + 16, u.top - r.top - 8); }
    return; }
  // Aufeinanderfolgende Tage ohne Einträge, an denen nichts zu tun ist, stehen als EINE schmale Zeile da; ein Klick klappt sie auf und wieder zu.
  const still = (t) => !t.zeilen.length && t.tag !== d.heute && t.standard !== false
    && (t.zustand === 'vor' || t.zustand === 'kommt' || (t.zustand === 'frei' && !t.feiertag));
  const liste = [];
  for (const t of tage) {
    const letzte = liste.at(-1);
    if (still(t) && letzte?.gruppe && stdPlus(letzte.gruppe.at(-1).tag, 1) === t.tag) letzte.gruppe.push(t);
    else liste.push(still(t) ? { gruppe: [t] } : { tag: t });
  }
  // Leere Woche: statt „Mo–Fr · nichts eingetragen“ steht die Einladung da (dieselbe Aussage nicht zweimal).
  const leereWoche = !d.tage.some((t) => t.zeilen.length);
  const nurEinladung = leereWoche && liste.length === 1 && !!liste[0].gruppe;
  const zeigen = nurEinladung ? [] : liste.flatMap((x) => (x.gruppe && STD.gruppen.has(x.gruppe[0].tag) ? [x, ...x.gruppe.map((t) => ({ tag: t }))] : [x]));
  const ersteSpur = zeigen.find((x) => x.tag && x.tag.zustand !== 'frei')?.tag; // die Stundenachse steht einmal, über dem ersten Tag mit Spur
  const blatt = el('div', { class: 'st-blatt' });
  for (const x of zeigen) {
    if (x.gruppe) {
      const g = x.gruppe, kurz = (t) => STD_TAG[t.wochentag % 7].slice(0, 2), auf = STD.gruppen.has(g[0].tag);
      blatt.append(el('button', { class: 'st-grp', 'aria-expanded': String(auf), title: auf ? 'Tage wieder zusammenfassen' : 'Tage einzeln zeigen', 'data-von': g[0].tag, 'data-k': 'g:' + g[0].tag,
        onclick: () => { if (auf) STD.gruppen.delete(g[0].tag); else STD.gruppen.add(g[0].tag); STD.fokus = 'g:' + g[0].tag; renderStunden(); },
        onkeydown: (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') stdPfeil(e, '.st-tk[role="button"], .st-grp'); } },
        el('span', { class: 'st-tn' }, g.length === 1 ? kurz(g[0]) : kurz(g[0]) + '–' + kurz(g.at(-1))),
        el('span', { class: 'st-grt' }, g.every((t) => t.zustand === 'kommt') ? 'geplant' : 'nichts eingetragen')));
      continue;
    }
    if (x.tag === ersteSpur) blatt.append(el('div', { class: 'st-ak' }, el('div'), stdAchsenzeile(achse), el('div')));
    blatt.append(stdTag(x.tag, d, achse));
  }
  if (leereWoche) blatt.append(stdLeerWoche());
  // Eine Spalte: oben (nur auf Knopfdruck) der Monat, dann das Wochenblatt.
  root.append(el('div', { class: 'st-inh' }, STD.monatOffen ? stdMonat(d) : null, blatt));
  fertig();
}
// ---------- Ende Stunden ----------

function renderRadar() {
  const root = document.getElementById('radar-root'); if (!root) return;
  root.innerHTML = '';
  const d = S.radar;
  if (!d) { root.append(el('div', { class: 'rleer' }, 'Lade…')); return; }
  if (d.fehler) { root.append(el('div', { class: 'rleer' }, d.fehler)); return; }
  const kpi = d.kpi || {};
  const bloecke = d.bloecke || [];
  // Springt zur ersten Karte, auf die die Kachel zeigt -- eine Zahl ohne Weg dorthin
  // ist im Board schon einmal untergegangen (Befund 10.08.). Nur die festen Bloecke:
  // die Kennzahlen zaehlen das eigene Pensum, nicht den Projektstand.
  const springe = (pruef) => () => {
    for (const b of bloecke.filter((x) => x.fest)) {
      const k = (b.karten || []).find(pruef); if (k) { openCard(k.id); return; }
    }
  };
  // Kennzahl im Datum-Muster (agentic-os/app/dashboard.css, .kpi): weisse Karte,
  // Label oben, grosse Zahl darunter, Unterzeile fuer den Bezug. Farbe steckt NUR
  // in der Zahl ('warn'/'alert') -- keine farbigen Flaechen, keine Kanten.
  const kachel = (zahl, label, sub, ton, klick) => el('div', {
    class: 'rkpi' + (ton ? ' ' + ton : '') + (klick ? ' klick' : ''),
    onclick: klick || null,
  }, el('div', { class: 'l' }, label),
     el('div', { class: 'z' }, String(zahl)),
     sub ? el('div', { class: 's' }, sub) : '');

  const kopf = el('div', { class: 'rkopf' });
  const kpis = el('div', { class: 'rkpis' });
  const nMeine = (bloecke.find((b) => b.art === 'meine') || {}).anzahl || 0;
  const nZug = (bloecke.find((b) => b.art === 'zugewiesen') || {}).anzahl || 0;
  kpis.append(kachel(kpi.gesamt || 0, 'Für dich offen',
    nMeine + ' aus deinem Bereich · ' + nZug + ' zugewiesen'));
  // Nur zeigen, was es wirklich gibt -- Nullkacheln sagen nichts.
  if (kpi.rueckfragen) kpis.append(kachel(kpi.rueckfragen,
    kpi.rueckfragen === 1 ? 'Rückfrage an dich' : 'Rückfragen an dich',
    'der Agent wartet auf deine Antwort', 'warn',
    springe((k) => k.agent_status === 'wartet_info')));
  if (kpi.zuarbeiten) kpis.append(kachel(kpi.zuarbeiten,
    kpi.zuarbeiten === 1 ? 'Zuarbeit vom Agenten' : 'Zuarbeiten vom Agenten',
    'liegt zur Durchsicht bei dir', 'warn',
    springe((k) => k.zuarbeit)));
  if (kpi.kommentiert) kpis.append(kachel(kpi.kommentiert,
    kpi.kommentiert === 1 ? 'Karte neu kommentiert' : 'Karten neu kommentiert',
    'seit deinem letzten Blick', null,
    springe((k) => k.neue_kommentare > 0)));
  if (kpi.ueberfaellig) kpis.append(kachel(kpi.ueberfaellig,
    kpi.ueberfaellig === 1 ? 'Aufgabe überfällig' : 'Aufgaben überfällig',
    'Frist ist verstrichen', 'alert',
    springe((k) => k.ueberfaellig)));
  kopf.append(kpis);
  const wahl = el('button', { class: 'rwahlbtn', onclick: () => radarAuswahlDialog() },
    ico('settings'), 'Dashboard konfigurieren');
  // Stunden: kleine schwarze Karte oben rechts unter dem Knopf (Marcels Skizze 29.11.), nur mit hinterlegter Soll-Zeit.
  const stKarte = stundenKarte();
  kopf.append(stKarte ? el('div', { class: 'st-seite' }, wahl, stKarte) : wahl);
  root.append(kopf);

  const fest = bloecke.filter((b) => b.fest);
  const gewaehlt = bloecke.filter((b) => !b.fest);
  const gfest = el('div', { class: 'rgrid fest' });
  // Die beiden festen Bloecke stehen auch leer da -- sonst wirkt ein ruhiger Tag
  // wie ein Fehler.
  for (const art of ['meine', 'zugewiesen']) {
    const b = fest.find((x) => x.art === art);
    if (b) { gfest.append(radarBlock(b)); continue; }
    gfest.append(el('div', { class: 'rbereich fest' },
      el('div', { class: 'rbh' },
        el('span', { class: 'rbt' }, art === 'meine' ? 'Meine Aufgaben' : 'Mir zugewiesen'),
        el('span', { class: 'rbn' }, '0')),
      el('div', { class: 'rzleer' }, art === 'meine'
        ? 'Nichts, was dir selbst gehört.'
        : 'Dir hat gerade niemand etwas zugewiesen.')));
  }
  root.append(gfest);

  if (!gewaehlt.length) {
    root.append(el('div', { class: 'rleer' }, el('b', {}, 'Noch nichts dazugestellt.'),
      'Über „Dashboard konfigurieren" wählst du die Projekte und internen Boards, die dich '
      + 'gerade betreffen. Sie erscheinen hier untereinander — und in derselben Reihenfolge '
      + 'oben in der Seitenleiste.'));
    return;
  }
  const grid = el('div', { class: 'rgrid' });
  for (const b of gewaehlt) grid.append(radarBlock(b));
  root.append(grid);
}

// Auswahl: links, was drin ist (in Reihenfolge, verschiebbar), rechts der Rest.
// Gespeichert wird die ganze Liste auf einmal -- die Reihenfolge ist die Aussage.
function radarAuswahlDialog() {
  const d = S.radar; if (!d) return;
  const verf = d.verfuegbar || { projekte: [], boards: [] };
  const alle = [].concat(
    (verf.projekte || []).map((p) => ({ art: 'projekt', id: p.id, name: p.name })),
    (verf.boards || []).map((b) => ({ art: 'board', id: b.id, name: b.name })));
  let wahl = (d.auswahl || []).filter((a) => alle.some((x) => x.art === a.art && x.id === a.id))
    .map((a) => ({ art: a.art, id: a.id, name: a.name }));

  const ov = el('div', { class: 'overlay', onclick: (e) => { if (e.target === ov) ov.remove(); } });
  const box = el('div', { class: 'rausw' });
  const listen = el('div', { class: 'rausw-listen' });
  const drin = el('div', { class: 'rausw-sp' });
  const raus = el('div', { class: 'rausw-sp' });

  const zeichne = () => {
    drin.innerHTML = ''; raus.innerHTML = '';
    drin.append(el('div', { class: 'rausw-h' }, 'In deinem Dashboard'));
    if (!wahl.length) drin.append(el('div', { class: 'rausw-leer' }, 'Noch nichts gewählt.'));
    wahl.forEach((w, i) => {
      drin.append(el('div', { class: 'rausw-z' },
        el('span', { class: 'rausw-n', title: w.name }, w.name),
        el('span', { class: 'rausw-art' }, RADAR_ART[w.art] || ''),
        el('button', { class: 'rausw-b', title: 'Nach oben', disabled: i === 0 ? '' : null,
          onclick: () => { wahl.splice(i - 1, 0, wahl.splice(i, 1)[0]); zeichne(); } }, '▲'),
        el('button', { class: 'rausw-b', title: 'Nach unten', disabled: i === wahl.length - 1 ? '' : null,
          onclick: () => { wahl.splice(i + 1, 0, wahl.splice(i, 1)[0]); zeichne(); } }, '▼'),
        el('button', { class: 'rausw-b weg', title: 'Entfernen',
          onclick: () => { wahl.splice(i, 1); zeichne(); } }, '✕')));
    });
    raus.append(el('div', { class: 'rausw-h' }, 'Dazustellen'));
    const offen = alle.filter((a) => !wahl.some((w) => w.art === a.art && w.id === a.id));
    if (!offen.length) raus.append(el('div', { class: 'rausw-leer' }, 'Alles schon drin.'));
    for (const a of offen) {
      raus.append(el('div', { class: 'rausw-z klick', onclick: () => { wahl.push(a); zeichne(); } },
        el('span', { class: 'rausw-n', title: a.name }, a.name),
        el('span', { class: 'rausw-art' }, RADAR_ART[a.art] || ''),
        el('span', { class: 'rausw-plus' }, '+')));
    }
  };
  zeichne();
  listen.append(drin, raus);

  const fuss = el('div', { class: 'rausw-fuss' },
    el('span', { class: 'rausw-hint' }, 'Die Reihenfolge gilt auch für die Seitenleiste.'),
    el('button', { class: 'rausw-ab', onclick: () => ov.remove() }, 'Abbrechen'),
    el('button', { class: 'rausw-ok', onclick: async () => {
      ov.remove();
      const r = await lotse('radar_auswahl', { ziele: wahl.map((w) => ({ art: w.art, id: w.id })) })
        .catch(() => ({ fehler: 'Netzwerkfehler' }));
      if (r.fehler) { uiHinweis(r.fehler); return; }
      S.liste = await lotse('board_liste');
      renderSidebar(); await ladeBoard();
    } }, 'Übernehmen'));

  box.append(el('div', { class: 'rausw-t' }, 'Dashboard konfigurieren'),
    el('div', { class: 'rausw-s' },
      '„Meine Aufgaben" und „Mir zugewiesen" stehen immer oben. Was du hier dazustellst, '
      + 'zeigt den vollständigen offenen Stand des Bereichs — auch Aufgaben von Kollegen.'),
    listen, fuss);
  ov.append(box);
  document.getElementById('drawer-root').append(ov);
}

// ---------- Sidebar ----------
// Strich-Icons (Lucide-Formen, 24er Raster) statt Unicode-Zeichen -- einheitliche
// Strichstaerke, Farbe kommt ueber currentColor aus der Zeile.
const ICO = {
  auge: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  dev: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  board: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 7v7M12 7v4M16 7v9"/>',
  team: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  pin: '<path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  weg: '<path d="M18 6 6 18M6 6l12 12"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v4"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  settings: '<path d="M20 7h-9M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  clip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  refresh: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
  swap: '<path d="m16 3 4 4-4 4M20 7H4M8 21l-4-4 4-4M4 17h16"/>',
  pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8"/>',
  bild: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  trash: '<path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  bot: '<path d="M12 8V4H8"/><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M2 14h2M20 14h2M15 13v2M9 13v2"/>',
  tastatur: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"/>',
};
function ico(name) {
  const s = el('span', { class: 'ico' });
  s.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + ICO[name] + '</svg>';
  return s;
}

function renderSidebar() {
  const sb = document.getElementById('sidebar'); sb.innerHTML = '';
  sb.append(el('div', { class: 'brand' },
    el('h1', {}, 'Gutthann HIW Architekten'),
    el('div', { class: 'sub' }, el('span', { class: 'dot' }), 'Digitaler Mitarbeiter aktiv')));
  const li = S.liste; if (!li) return;
  const grp = (label) => { const g = el('div', { class: 'sect' }); g.append(el('div', { class: 'lbl' }, label)); sb.append(g); return g; };

  // Radar zuerst: der Einstieg, nicht ein Board unter vielen.
  const gR = el('div', { class: 'sect' });
  gross: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  gR.append(el('div', {
    class: 'row' + (S.active?.typ === 'radar' ? ' active' : ''),
    onclick: () => wechsle('radar', null, 'Mein Dashboard'),
  }, ico('dashboard'), 'Mein Dashboard',
    (S.radar?.kpi?.rueckfragen || 0) > 0
      ? el('span', { class: 'badge', title: 'Rückfragen warten auf dich' }, String(S.radar.kpi.rueckfragen))
      : (S.radar?.kpi?.gesamt || 0) > 0
        ? el('span', { class: 'zahl', title: 'Offene Aufgaben, die dir gehören oder dir zugewiesen sind' }, String(S.radar.kpi.gesamt))
        : ''));
  const stZeile = stundenZeile(); if (stZeile) gR.append(stZeile);
  sb.append(gR);

  const g1 = grp('Meine Boards');
  for (const b of li.boards || []) {
    const aktiv = S.active?.typ === 'board' && S.active.id === b.id;
    // Default-Board (erstes) traegt den Zaehler offener, mir zugewiesener Karten —
    // dort kommen sie an (Migration 78).
    const badge = (b === (li.boards || [])[0] && (li.zugewiesen_offen || 0) > 0)
      ? el('span', { class: 'badge', title: 'Dir zugewiesene offene Aufgaben' }, String(li.zugewiesen_offen)) : '';
    g1.append(el('div', {
      class: 'row' + (aktiv ? ' active' : ''),
      onclick: () => wechsle('board', b.id, b.name),
      oncontextmenu: (e) => { e.preventDefault(); boardMenu(e, b, li.boards.length <= 1); },
    }, ico('board'), b.name, badge));
  }
  g1.append(el('div', { class: 'row addrow', onclick: () => neuesBoard('privat') }, ico('plus'), 'Neues Board'));

  const g2 = grp('Büro intern');
  const bGepinnt = new Set((li.pins || []).filter((p) => p.art === 'board').map((p) => p.board_id));
  for (const b of (li.team_boards || []).filter((b) => !bGepinnt.has(b.id))) {
    const aktiv = S.active?.typ === 'board' && S.active.id === b.id;
    g2.append(el('div', {
      class: 'row' + (aktiv ? ' active' : ''),
      onclick: () => wechsle('board', b.id, b.name),
      oncontextmenu: (e) => { e.preventDefault(); boardMenu(e, b, false); },
    }, ico('team'), b.name));
    if (b.name === 'VgV-Radar') g2.append(vergabeZeile());
  }
  const vgvGepinnt = (li.pins || []).some((p) => p.art === 'board' && p.name === 'VgV-Radar');
  if (!vgvGepinnt && !(li.team_boards || []).some((b) => b.name === 'VgV-Radar')) g2.append(vergabeZeile());
  g2.append(el('div', { class: 'row addrow', onclick: () => neuesBoard('team') }, ico('plus'), 'Neues Board'));

  // Was im Dashboard steht, steht auch hier oben -- in derselben Reihenfolge
  // (Migration 105). Ein Pin ist ein Projekt ODER ein internes Board.
  if ((li.pins || []).length) {
    const g3 = grp('Im Dashboard');
    for (const p of li.pins) {
      const istProjekt = p.art !== 'board';
      const aktiv = istProjekt
        ? S.active?.typ === 'projekt' && S.active.name === p.name
        : (S.active?.typ === 'board' && S.active.id === p.board_id);
      g3.append(el('div', { class: 'row' + (aktiv ? ' active' : ''),
        onclick: () => wechsle(istProjekt ? 'projekt' : 'board',
          istProjekt ? p.project_id : p.board_id, p.name) },
        istProjekt ? el('span', { class: 'pdot', style: 'background:' + projDot(p.name) }) : ico('team'),
        p.name,
        el('button', { class: 'pin', title: 'Aus dem Dashboard nehmen', onclick: async (e) => {
          e.stopPropagation();
          const rest = (li.pins || []).filter((x) => x !== p)
            .map((x) => ({ art: x.art === 'board' ? 'board' : 'projekt', id: x.project_id || x.board_id }));
          await lotse('radar_auswahl', { ziele: rest });
          S.liste = await lotse('board_liste'); renderSidebar(); await ladeBoard();
        } }, ico('weg'))));
      if (!istProjekt && p.name === 'VgV-Radar') g3.append(vergabeZeile());
    }
  }

  // Darunter der Rest -- was oben steht, steht hier nicht noch einmal.
  const g4 = grp('Projekte');
  const gepinnt = new Set((li.pins || []).filter((p) => p.art !== 'board').map((p) => p.name));
  for (const p of S.projects) {
    if (gepinnt.has(p.name)) continue;
    const aktiv = S.active?.typ === 'projekt' && S.active.name === p.name;
    g4.append(el('div', { class: 'row' + (aktiv ? ' active' : ''), onclick: () => wechsle('projekt', p.id, p.name) },
      el('span', { class: 'pdot', style: 'background:' + projDot(p.name) }), p.name,
      el('button', { class: 'pin', title: 'Ins Dashboard aufnehmen', onclick: async (e) => {
        e.stopPropagation();
        await mut('pin', { projekt: p.name, an: true });
        S.liste = await lotse('board_liste'); renderSidebar(); await ladeBoard();
      } }, ico('pin'))));
  }
  g4.append(el('div', { class: 'row addrow', onclick: projekteAusSharepoint,
    title: 'Projektordner aus den SharePoint-Jahrgängen ins Board holen' }, ico('plus'), 'Aus SharePoint'));
  projektSpalte();
}

// Projektnavigation (Marcel 09.11.: eine Seitenleiste statt Reiter + eigener Projektleiste).
// Die Hauptansichten zuerst, darunter die Ansichten des Dashboards. Neue Ansicht = Eintrag in PROJEKT_ANSICHTEN.
const PROJEKT_ANSICHTEN = [['dash', 'Dashboard'], ['board', 'Aufgaben'], ['termin', 'Terminplanung'], ['ava', 'AVA'], ['kal', 'Kalender']];
// Eigene Spalte zwischen Hauptleiste und Inhalt (Marcel 09.11.: Projektliste nicht auseinanderschieben).
function projektSpalte() {
  const sp = document.getElementById('projside'); if (!sp) return;
  const an = S.active?.typ === 'projekt';
  sp.hidden = !an; sp.innerHTML = '';
  if (!an) return;
  sp.append(el('div', { class: 'lbl' }, 'Projekt'), el('div', { class: 'pname' }, S.active.name));
  const box = el('div', { class: 'projnav', id: 'projnav' });
  sp.append(box);
  fuelleProjektNav(box);
}
function fuelleProjektNav(box = document.getElementById('projnav')) {
  if (!box) return;
  box.innerHTML = '';
  const dash = (window.dashAnsichten?.() || []).filter((a) => a.id !== 'dashboard');
  const imDash = S.ansicht === 'dash';
  for (const [key, label] of PROJEKT_ANSICHTEN) {
    const an = S.ansicht === key && !(key === 'dash' && dash.some((a) => a.on));
    const trenn = key === PROJEKT_ANSICHTEN[PROJEKT_ANSICHTEN.length - 1][0] ? ' trenn' : '';
    box.append(el('div', { class: 'row sub' + trenn + (an ? ' active' : ''), onclick: () => {
      zeigeAnsicht(key);
      if (key === 'dash') window.dashAnsicht?.('dashboard');
      fuelleProjektNav();
    } }, label));
  }
  // Die Dashboard-Ansichten liegen hinter einem Aufklapper (Marcel 09.11.: „maximal über ein Dropdown“).
  if (imDash && dash.some((a) => a.on)) S.auswertungOffen = true;
  if (!dash.length) return;
  const zu = el('div', { class: 'row sub klapp' + (S.auswertungOffen ? ' auf' : ''), onclick: () => {
    S.auswertungOffen = !S.auswertungOffen; fuelleProjektNav();
  } }, 'Auswertungen', el('span', { class: 'pfeil' }, '▾'));
  box.append(zu);
  if (!S.auswertungOffen) return;
  const gruppe = el('div', { class: 'klappgruppe' });
  box.append(gruppe);
  for (const a of dash) {
    gruppe.append(el('div', { class: 'row sub' + (imDash && a.on ? ' active' : ''), onclick: () => {
      // Kommt man aus einer anderen Ansicht, startet das Dashboard neu -- die Wunschansicht reist mit.
      if (S.ansicht !== 'dash') { window.dashWunsch = a.id; zeigeAnsicht('dash'); }
      else window.dashAnsicht?.(a.id);
      fuelleProjektNav();
    } }, a.title, a.cnt ? el('span', { class: 'zahl' }, String(a.cnt)) : ''));
  }
}
// Das Dashboard meldet sich nach jedem Zeichnen (Zaehler, aktive Ansicht).
addEventListener('dashnav', () => fuelleProjektNav());

// Sonderboard Vergabeuebersicht (Besprechung 05.10.2026, vergabe-uebersicht.js) -- steht direkt
// unter dem VgV-Board, ist aber kein Kanban, sondern eine Zeitachse ueber alle Vergabeterminplaene.
function vergabeZeile() {
  return el('div', { class: 'row' + (S.active?.typ === 'vergabe' ? ' active' : ''),
    onclick: () => wechsle('vergabe', null, 'Vergabeübersicht'),
    title: 'Alle anstehenden Vergaben aus den Vergabeterminplänen auf einer Zeitachse' }, ico('calendar'), 'Vergabeübersicht');
}

function boardMenu(e, b, letztes) {
  ctxMenu(e.clientX, e.clientY, [
    { txt: 'Umbenennen', do: async () => { const n = await uiEingabe('Neuer Name:', b.name); if (n?.trim()) { await mut('board_umbenennen',{ board_id: b.id, name: n.trim() }); await ladeAlles(); } } },
    letztes ? { note: 'Letztes Board – nicht löschbar' } :
      { txt: 'Löschen', danger: true, do: async () => { if (await uiFrage(`Board "${b.name}" löschen? Karten wandern ins Default-Board.`)) { const r = await lotse('board_loeschen', { board_id: b.id }); if (r.fehler) uiHinweis(r.fehler); if (S.active?.id === b.id) S.active = null; await ladeAlles(); } } },
  ]);
}
async function neuesBoard(typ) {
  const n = await uiEingabe(typ === 'team' ? 'Name des Team-Boards:' : 'Name des Boards:');
  if (!n?.trim()) return;
  const r = await lotse('board_anlegen', { name: n.trim(), typ });
  if (r.fehler) { uiHinweis(r.fehler); return; }
  S.active = { typ: 'board', id: r.board_id, name: r.name };
  await ladeAlles();
}

// ---------- Projekte aus SharePoint (Migration 216) ----------
// Der Katalog listet die Projektordner der acht Jahrgangs-Sites (ingest/sharepoint-katalog.mjs,
// stuendlich). Ein Klick legt das Projekt an und reiht das Einlesen aus SharePoint ein.
async function projekteAusSharepoint() {
  const { o, schliessen } = uiModal(
    '<div class="uidlg-t">Projekte aus SharePoint</div>' +
    '<div class="uidlg-x spk-stand">Lade die Ordner der Jahrgangs-Sites …</div>' +
    '<input class="uidlg-i" placeholder="Suchen: Nummer, Ort, Bauherr …">' +
    '<div class="spk-liste"></div>' +
    '<div class="uidlg-akt"><button class="uidlg-b hell" data-ui="ok">Schließen</button></div>', () => {}, true);
  o.querySelector('[data-ui="ok"]').onclick = () => schliessen(null);
  const such = o.querySelector('.uidlg-i'), liste = o.querySelector('.spk-liste'), stand = o.querySelector('.spk-stand');
  const r = await lotse('sharepoint_katalog').catch((e) => ({ fehler: e.message }));
  if (r.fehler) { stand.textContent = r.fehler; return; }
  const ordner = r.ordner || [];
  const zeichne = () => {
    const q = such.value.trim().toLowerCase();
    liste.innerHTML = '';
    const treffer = ordner.filter((x) => !q || x.ordner.toLowerCase().includes(q));
    let jahr = null;
    for (const x of treffer.sort((a, b) => b.jahr.localeCompare(a.jahr) || b.ordner.localeCompare(a.ordner, 'de', { numeric: true }))) {
      if (x.jahr !== jahr) { jahr = x.jahr; liste.append(el('div', { class: 'spk-jahr' }, 'Jahrgang 20' + jahr)); }
      // Archivierte Projekte holt derselbe Klick zurueck (die Funktion setzt status wieder auf aktiv).
      const label = x.project_id ? 'Zurückholen' : 'Ins Board';
      const knopf = x.project_id && x.status === 'aktiv'
        ? el('span', { class: 'spk-da' }, 'im Board')
        : el('button', { class: 'spk-knopf', type: 'button', onclick: async () => {
            knopf.disabled = true; knopf.textContent = 'wird angelegt …';
            const a = await lotse('projekt_aus_sharepoint', { jahr: x.jahr, ordner: x.ordner }).catch((e) => ({ fehler: e.message }));
            if (a.fehler) { uiHinweis(a.fehler); knopf.disabled = false; knopf.textContent = label; return; }
            x.project_id = a.project_id; x.status = 'aktiv';
            knopf.replaceWith(el('span', { class: 'spk-da neu' }, 'angelegt · liest ein'));
            S.projects = (await lotse('projects')).projects || S.projects;
            renderSidebar();
            uiHinweis(`${a.projekt} ist im Board. ${a.hinweis || ''}`, 'ok');
          } }, label);
      liste.append(el('div', { class: 'spk-zeile' + (x.project_id && x.status === 'aktiv' ? ' drin' : '') }, el('span', { class: 'spk-name' }, x.ordner), knopf));
    }
    if (!treffer.length) liste.append(el('div', { class: 'spk-leer' }, 'Kein Ordner passt.'));
  };
  const neu = ordner.filter((x) => !x.project_id).length;
  stand.textContent = `${ordner.length} Projektordner in SharePoint, ${ordner.length - neu} davon schon im Board.` +
    (r.stand ? ` Stand ${new Date(r.stand).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.` : '');
  such.oninput = zeichne;
  zeichne(); such.focus();
}

// ---------- Glocke ----------
// Der Ereignisstrom aus Migration 113. Das Radar zeigt einen ZUSTAND ("da liegt was
// fuer dich"), die Glocke ein EREIGNIS ("das ist gerade passiert") -- beides braucht
// es, weil eine Zuweisung oder ein Abhaken im Radar nur stillschweigend die Liste
// veraendert und darum niemandem auffaellt.
const MELDE_ICO = { erwaehnung: '@', zuweisung: '\u25CE', kommentar: '\u2709', aenderung: '\u270E' };

async function ladeMeldungen() {
  const r = await lotse('benachrichtigungen', { anzahl: 30 }).catch(() => null);
  // Kennt der Lotse die Aktion noch nicht (aeltere Function-Version), bleibt die
  // Glocke einfach weg, statt eine englische Fehlermeldung zu zeigen.
  if (!r || r.fehler) return;
  S.melde = r;
  renderTopbar();
}

function meldeZeit(iso) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'gerade eben';
  if (min < 60) return min + ' min';
  if (min < 60 * 24) return Math.round(min / 60) + ' h';
  return new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
}

function meldeZeile(m, panel) {
  const wer = m.von ? (m.von === 'agent' ? 'Agent' : personName(m.von)) : 'automatisch';
  return el('div', { class: 'bmeld' + (m.gelesen ? ' gelesen' : ''), onclick: async () => {
    panel.remove();
    if (!m.gelesen) await lotse('benachrichtigung_gelesen', { ids: [m.id] }).catch(() => {});
    if (m.todo_id) await openCard(m.todo_id); // stempelt die Karte ohnehin als gesehen
    await ladeMeldungen();
  } },
    el('span', { class: 'bico' }, MELDE_ICO[m.art] || '\u2022'),
    el('div', { class: 'btxt' },
      el('div', { class: 'bwas' }, wer + ' · ' + m.text),
      el('div', { class: 'btitel' }, m.titel || 'Karte gelöscht')),
    el('span', { class: 'bzeit' }, meldeZeit(m.am)));
}

function meldePanel(anker) {
  const schon = document.getElementById('bell-panel');
  if (schon) { schon.remove(); return; } // zweiter Klick schliesst wieder
  const p = el('div', { class: 'bellpanel', id: 'bell-panel' });
  const kopf = el('div', { class: 'bkopf' }, el('b', {}, 'Benachrichtigungen'));
  if ((S.melde?.offen || 0) > 0) kopf.append(el('button', { class: 'balle', onclick: async () => {
    await lotse('benachrichtigung_gelesen', {}).catch(() => {});
    await ladeMeldungen();
  } }, 'Alle als gelesen'));
  p.append(kopf);
  const eintraege = S.melde?.eintraege || [];
  if (!eintraege.length) p.append(el('div', { class: 'bleer' },
    'Nichts Neues. Hier landet, wo dich jemand mit @ erwähnt, was dir zugewiesen wird '
    + 'und was auf deinen Karten passiert.'));
  for (const m of eintraege) p.append(meldeZeile(m, p));
  document.body.appendChild(p);
  const r = anker.getBoundingClientRect();
  p.style.top = Math.max(8, Math.min(r.bottom + 8, innerHeight - p.offsetHeight - 8)) + 'px';
  p.style.left = Math.max(8, Math.min(r.right - p.offsetWidth, innerWidth - p.offsetWidth - 8)) + 'px';
  // Wie die Kontextmenues: der naechste Klick irgendwohin schliesst wieder.
  setTimeout(() => addEventListener('click', () => p.remove(), { once: true }));
}

// @-Vorschlag im Kommentarfeld. Erwaehnungen laufen ueber die Kuerzel (adam, gross,
// ...) -- die kennt niemand auswendig, und eine Erwaehnung, die kein Kuerzel trifft,
// benachrichtigt lautlos niemanden.
// Chat-Nachricht als Text-Block. Der Agent formatiert seine Antworten seit 26.08.
// bewusst strukturiert (Listen, Fettes, Zwischenueberschriften) -- ohne diese Umsetzung
// stuenden die Markdown-Zeichen als Rohtext da und die Antwort waere ein Fliesstext-Klotz.
// Seit 27.09. (Marcel: "es soll sich anfuehlen wie Claude in der App") auch Tabellen,
// nummerierte Listen, `Code`, *kursiv* und Codebloecke -- der Agent entscheidet die Form
// selbst, also muss die Anzeige jede Form tragen, die er waehlt. Weiter kein fremder
// Markdown-Parser: Escaping laeuft ueber uiEsc, bevor irgendetwas als HTML gesetzt wird --
// Kommentartext kommt von Menschen UND vom Agenten und darf nie als Markup wirken.
function chatText(roh) {
  const box = el('div', { class: 'txt' });
  const zeilen = String(roh ?? '').split('\n');
  let liste = null, listeArt = '';
  const fett = (s) => uiEsc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>');
  const zellen = (t) => t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  const istTrenner = (t) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(t);
  for (let i = 0; i < zeilen.length; i++) {
    const t = zeilen[i].trim();
    if (t.startsWith('```')) {
      const code = [];
      while (++i < zeilen.length && !zeilen[i].trim().startsWith('```')) code.push(zeilen[i]);
      box.append(el('pre', { class: 'txt-code' }, code.join('\n')));
      liste = null; continue;
    }
    if (t.startsWith('|') && i + 1 < zeilen.length && istTrenner(zeilen[i + 1].trim())) {
      const tab = el('table', {});
      const kopf = el('tr', {});
      for (const c of zellen(t)) { const th = el('th', {}); th.innerHTML = fett(c); kopf.append(th); }
      tab.append(el('thead', {}, kopf));
      const rumpf = el('tbody', {});
      i++;
      while (i + 1 < zeilen.length && zeilen[i + 1].trim().startsWith('|')) {
        const tr = el('tr', {});
        for (const c of zellen(zeilen[++i].trim())) { const td = el('td', {}); td.innerHTML = fett(c); tr.append(td); }
        rumpf.append(tr);
      }
      tab.append(rumpf);
      box.append(el('div', { class: 'txt-tabelle' }, tab));
      liste = null; continue;
    }
    const li = t.match(/^[-*•]\s+(.*)$/);
    const nr = t.match(/^(\d+)[.)]\s+(.*)$/);
    if (li || nr) {
      const art = li ? 'ul' : 'ol';
      if (!liste || listeArt !== art) {
        liste = el(art, { class: li ? 'txt-liste' : 'txt-nummern' });
        if (nr && nr[1] !== '1') liste.setAttribute('start', nr[1]);
        listeArt = art; box.append(liste);
      }
      const punkt = el('li', {}); punkt.innerHTML = fett(li ? li[1] : nr[2]); liste.append(punkt);
      continue;
    }
    liste = null;
    if (!t) continue;
    const h = t.match(/^#{1,4}\s+(.*)$/);
    if (h) { const e = el('div', { class: 'txt-kopf' }); e.innerHTML = fett(h[1]); box.append(e); continue; }
    const p = el('p', {}); p.innerHTML = fett(t); box.append(p);
  }
  if (!box.childNodes.length) box.textContent = String(roh ?? '');
  return box;
}

// Lange Antworten falten (Marcel, 27.08.: "wenn ein Agent mir so viele Informationen holt,
// ist der ganze Chat ueberfuellt"). Stehen bleibt der Anfang -- dort steht das Ergebnis --,
// der Rest kommt auf Klick. Entschieden wird nach Textlaenge, nicht nach gemessener Hoehe:
// die Hoehe steht erst nach dem Einhaengen fest, und der Chat wird im Takt neu gezeichnet,
// solange der Agent arbeitet -- eine Messung je Durchgang liesse die Nachricht springen.
// Aufgeklappte Kommentare merkt sich S.komAuf, sonst klappte der Takt sie wieder zu.
const FALT_AB_ZEICHEN = 800;
function chatFaltung(roh, id) {
  const box = chatText(roh);
  const text = String(roh ?? '');
  if (text.length <= FALT_AB_ZEICHEN) return [box];
  const versteckt = text.split('\n').filter((z) => z.trim()).length;
  const offen = () => S.komAuf.has(id);
  const beschriftung = () => (offen() ? 'Weniger anzeigen' : `Ganze Antwort anzeigen (${versteckt} Zeilen)`);
  box.classList.add('komfold');
  if (offen()) box.classList.add('komauf');
  const btn = el('button', { class: 'mehrbtn', onclick: () => {
    if (offen()) S.komAuf.delete(id); else S.komAuf.add(id);
    box.classList.toggle('komauf', offen());
    btn.textContent = beschriftung();
  } }, beschriftung());
  return [box, btn];
}

// Lange Auftrags- und Ergebnistexte falten (Marcel 16.09.: "so viele Informationen drinnen,
// die es nicht moeglich machen, die Infos zu verwerten"). Gleiche Bedienung wie im Chat:
// gekuerzt anzeigen, ein Klick zeigt alles. Kurze Texte bleiben unveraendert stehen.
const FELD_FALT_AB = 520;
function feldFaltung(box, text, id) {
  if (String(text ?? '').length <= FELD_FALT_AB) return [box];
  const offen = () => S.komAuf.has(id);
  // Bewusst ohne Zeilenzahl: die gezaehlten Absaetze sagen nichts darueber, wie viel
  // unter der Faltung noch liegt -- eine Zahl, die nichts misst, ist schlimmer als keine.
  const wort = () => (offen() ? 'Weniger anzeigen' : 'Ganzen Text anzeigen');
  box.classList.toggle('gefaltet', !offen());
  const btn = el('button', { class: 'faltbtn', onclick: (e) => {
    e.stopPropagation();
    if (offen()) S.komAuf.delete(id); else S.komAuf.add(id);
    box.classList.toggle('gefaltet', !offen());
    btn.textContent = wort();
  } }, wort());
  return [box, btn];
}

function mentionHilfe(inp) {
  let box = null;
  const zu = () => { if (box) { box.remove(); box = null; } };
  const auf = () => {
    const bis = inp.selectionStart ?? inp.value.length;
    const m = inp.value.slice(0, bis).match(/(?:^|[^A-Za-z0-9_@])@([A-Za-zÄÖÜäöüß]*)$/);
    zu();
    if (!m) return;
    const treffer = personListe().filter((p) => personTrifft(p, m[1].toLowerCase())).slice(0, 6);
    if (!treffer.length) return;
    box = el('div', { class: 'mention' });
    treffer.forEach((p, i) => box.append(el('button', { class: i === 0 ? 'an' : '',
      // mousedown statt click: sonst nimmt der Fokusverlust die Liste weg, bevor der Klick ankommt.
      onmousedown: (e) => {
        e.preventDefault();
        const vor = inp.value.slice(0, bis - m[1].length);
        inp.value = vor + p.kurz + ' ' + inp.value.slice(bis);
        zu(); inp.focus();
        inp.selectionStart = inp.selectionEnd = vor.length + p.kurz.length + 1;
        // Direktes Setzen von .value loest kein input-Ereignis aus -- ohne das bliebe
        // der Entwurf ungespeichert und die mitwachsende Hoehe stuende auf altem Stand.
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      } }, p.name, el('small', {}, '@' + p.kurz))));
    document.body.appendChild(box);
    const r = inp.getBoundingClientRect();
    box.style.left = Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + 'px';
    box.style.top = Math.max(8, r.top - box.offsetHeight - 6) + 'px';
  };
  inp.addEventListener('input', auf);
  inp.addEventListener('blur', () => setTimeout(zu, 120));
  inp.addEventListener('keydown', (e) => {
    if (!box) return;
    const btns = [...box.querySelectorAll('button')];
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); zu(); }
    else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      box.querySelector('button.an')?.dispatchEvent(new MouseEvent('mousedown', { cancelable: true }));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      let i = btns.findIndex((b) => b.classList.contains('an'));
      btns[i]?.classList.remove('an');
      i = ((i < 0 ? 0 : i) + (e.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length;
      btns[i].classList.add('an');
    }
  });
}

// @-Knopf am Kommentarfeld (Marcel, 03.11.): mehrere Kollegen anhaken, dann einfuegen.
// Wer an Karte oder Projekt ohnehin beteiligt ist, steht ganz unten -- direkt ueber dem
// Suchfeld, weil das Feld nach oben aufgeht. Eingefuegt wird @kurz: nur Kuerzel loest die
// Datenbank als Erwaehnung auf (benachrichtigung_erwaehnte, Migr. 113).
function mentionWahl(knopf, inp, d) {
  if (document.querySelector('.mwahl')) { document.querySelector('.mwahl').remove(); return; }
  const beteiligt = new Set([d.besitzer, ...(d.zugewiesen || []), ...(d.kommentare || []).map((k) => k.von),
    ...(d.projekt ? (S.board?.todos || []).filter((t) => t.projekt_name === d.projekt.name)
      .flatMap((t) => [t.besitzer, ...(t.zugewiesen || [])]) : [])]);
  const gewaehlt = new Set();
  const ich = (d.kommentare || []).find((k) => k.meiner && !k.wartet)?.von || S.board?.wer; // sich selbst erwaehnt niemand
  const box = el('div', { class: 'mwahl' });
  const liste = el('div', { class: 'mwahl-liste' });
  const such = el('input', { type: 'text', placeholder: 'Name suchen…', autocomplete: 'off' });
  const los = el('button', { class: 'btn', onclick: () => einfuegen() }, 'Einfügen');
  const zu = () => { box.remove(); removeEventListener('mousedown', aussen, true); };
  const aussen = (e) => { if (!box.contains(e.target) && e.target !== knopf) zu(); };
  const einfuegen = () => {
    if (!gewaehlt.size) return;
    const bis = inp.selectionStart ?? inp.value.length;
    const vor = inp.value.slice(0, bis);
    const neu = (vor && !/\s$/.test(vor) ? ' ' : '') + [...gewaehlt].map((k) => '@' + k).join(' ') + ' ';
    inp.value = vor + neu + inp.value.slice(bis);
    zu(); inp.focus();
    inp.selectionStart = inp.selectionEnd = vor.length + neu.length;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const zeichne = () => {
    const q = such.value.trim().toLowerCase();
    const zeile = (p) => el('label', { class: 'mwahl-zeile' + (gewaehlt.has(p.kurz) ? ' an' : '') },
      el('input', { type: 'checkbox', ...(gewaehlt.has(p.kurz) ? { checked: '' } : {}), onchange: (e) => {
        if (e.target.checked) gewaehlt.add(p.kurz); else gewaehlt.delete(p.kurz);
        zeichne();
      } }),
      el('span', { class: 'av', style: 'background:' + avColor(p.kurz) }, initialen(p.name)),
      el('span', { class: 'mwahl-name' }, p.name));
    const treffer = personListe().filter((p) => p.kurz !== ich && personTrifft(p, q)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const andere = treffer.filter((p) => !beteiligt.has(p.kurz));
    const dabei = treffer.filter((p) => beteiligt.has(p.kurz));
    liste.innerHTML = '';
    liste.append(...andere.map(zeile));
    if (dabei.length) liste.append(el('div', { class: 'mwahl-abschnitt' }, d.projekt ? 'Am Projekt beteiligt' : 'An der Karte beteiligt'), ...dabei.map(zeile));
    if (!treffer.length) liste.append(el('div', { class: 'mwahl-leer' }, 'Niemand gefunden'));
    los.textContent = gewaehlt.size ? gewaehlt.size + ' einfügen' : 'Einfügen';
    los.disabled = !gewaehlt.size;
    liste.scrollTop = liste.scrollHeight;
  };
  such.addEventListener('input', zeichne);
  such.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); zu(); inp.focus(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      // Enter ohne Haken nimmt den einzigen bzw. ersten Treffer von unten -- wie in der @-Liste.
      if (!gewaehlt.size) { const letzte = [...liste.querySelectorAll('.mwahl-zeile input')].at(-1); if (letzte) { letzte.click(); } }
      einfuegen();
    }
  });
  box.append(liste, el('div', { class: 'mwahl-fuss' }, such, los));
  document.body.appendChild(box);
  zeichne();
  const r = inp.closest('.dchat-eingabe').getBoundingClientRect();
  box.style.left = Math.max(8, r.left + 14) + 'px';
  box.style.width = Math.min(340, r.width - 28) + 'px';
  box.style.bottom = (innerHeight - r.top + 6) + 'px';
  liste.scrollTop = liste.scrollHeight;
  such.focus();
  addEventListener('mousedown', aussen, true);
}

// ---------- Topbar + Board ----------
function renderTopbar() {
  const tb = document.getElementById('topbar'); tb.innerHTML = '';
  if (!S.active) return;
  tb.append(el('h2', {}, S.active.name));
  if (S.active.typ === 'projekt') tb.append(el('button', { class: 'vollbtn', title: 'Seitenleisten ausblenden und die Ansicht bildschirmfüllend zeigen (Esc beendet)',
    onclick: () => vollbild(true) }, ico('gross'), 'Vollbild'));
  const scope = S.active.typ === 'radar' ? 'Dein Pensum · dazu die Bereiche, die du dir dazustellst'
    : S.active.typ === 'vergabe' ? 'Büro intern · alle Vergabeterminpläne · maßgeblich ist die Lesefassung beim Bauherrn'
    : S.active.typ === 'stunden' ? stundenSatz()
    : S.board?.ist_team ? 'Team-Board · Büro intern' : 'Privates Board · nur für dich';
  if (S.active.typ !== 'projekt' && scope) tb.append(el('div', { class: 'scope' }, scope));
  if (S.active.typ === 'stunden') tb.append(stundenNav());
  // Im Projekt: Aufgaben und Dashboard sind zwei Ansichten derselben Ebene
  // (Marcels Vorgabe 29.07. -- im Projekt nur DIESES Board, Dashboard daneben).
  // Projektansichten stehen seit 09.11. in der Seitenleiste unter dem Projekt (projektNav), nicht mehr als Reiter.
  // Dashboard neben dem Boardnamen — vorerst nur fuer das VgV-Radar-Board (Marcels Auftrag 24.07.)
  if (S.board?.ist_team && S.active.name === 'VgV-Radar') {
    tb.append(el('button', { class: 'dashbtn', onclick: openVgvDashboard }, ico('dashboard'), 'Dashboard'));
  }
  // "Ruf mich an" (24.07.): Assistent ruft die eigene hinterlegte Nummer an —
  // kostenlos telefonieren, solange die deutsche Nummer noch in der Twilio-Freigabe haengt.
  const rufBtn = el('button', { class: 'callbtn', title: 'Der Assistent ruft dich auf deiner hinterlegten Nummer an', onclick: async () => {
    rufBtn.disabled = true; const alt = [...rufBtn.childNodes]; rufBtn.replaceChildren(ico('phone'), 'Anruf kommt…');
    const r = await lotse('ruf_mich_an').catch(() => ({ fehler: 'Netzwerkfehler' }));
    if (r.fehler) { uiHinweis(r.fehler); rufBtn.replaceChildren(...alt); rufBtn.disabled = false; }
    else setTimeout(() => { rufBtn.replaceChildren(...alt); rufBtn.disabled = false; }, 20000);
  if (S.active.typ === 'projekt') tb.append(el('button', { class: 'vollbtn', title: 'Seitenleisten ausblenden und die Ansicht bildschirmfüllend zeigen (Esc beendet)',
    onclick: () => vollbild(true) }, ico('gross'), 'Vollbild'));
  } }, ico('phone'), 'Ruf mich an');
  tb.append(rufBtn);
  tb.append(liveKnopf());
  // Glocke direkt neben dem Anruf-Knopf: die eine Stelle, an der alles auflaeuft,
  // was mich betrifft -- unabhaengig davon, welches Board gerade offen ist.
  const offen = S.melde?.offen || 0;
  const bell = el('button', { class: 'bellbtn',
    title: offen ? offen + (offen === 1 ? ' neue Benachrichtigung' : ' neue Benachrichtigungen') : 'Benachrichtigungen',
    onclick: (e) => { e.stopPropagation(); meldePanel(bell); } },
    ico('bell'), offen ? el('span', { class: 'cnt' }, offen > 99 ? '99+' : String(offen)) : '');
  tb.append(bell);
  const rf = (S.board?.todos || []).filter((t) => statusVon(t) === 'rueckfrage');
  if (rf.length) tb.append(el('button', {
    class: 'alertbtn', onclick: () => openCard(rf[0].id),
  }, ico('alert'), rf.length === 1 ? '1 Rückfrage wartet auf dich' : rf.length + ' Rückfragen warten auf dich'));
  // Agenten-Taskbar (Loop D): was die Flotte JETZT tut — klickbar zur Karte.
  const laufend = (S.laeufe || []).filter((l) => l.status === 'running').slice(0, 3);
  const wartend = (S.laeufe || []).filter((l) => l.status === 'queued').length;
  // Kein stilles Ende (Migr. 205): gescheiterte Laeufe der letzten 2 h stehen mit Grund in der Leiste.
  const gescheitert = (S.laeufe || []).filter((l) => l.status === 'failed').slice(0, 2);
  if (laufend.length || wartend || gescheitert.length) {
    const tb2 = el('div', { class: 'taskbar' });
    for (const l of laufend) {
      // Lebenszeichen: still_s = Sekunden seit dem letzten Puls (null = alter Runner, unbekannt).
      const zustand = l.still_s == null ? '' : l.still_s >= 180 ? ' haengt' : '';
      const plan = l.plan_gesamt ? ` ${l.plan_fertig}/${l.plan_gesamt}` : '';
      tb2.append(el('button', {
        class: 'tchip' + zustand,
        title: (l.titel || l.agent) + (l.projekt ? ' · ' + l.projekt : '') + (l.jetzt ? '\nGerade: ' + l.jetzt : '')
          + (zustand ? '\nKein Lebenszeichen seit ' + Math.floor(l.still_s / 60) + ' min' : ''),
        onclick: () => { if (l.todo_id) openCard(l.todo_id); },
      }, el('span', { class: 'tdot' }),
        (l.projekt ? l.projekt.replace(/^\d+\s*-?\s*/, '').slice(0, 16) + ': ' : '') + (l.jetzt || l.titel || l.agent).slice(0, 28),
        el('small', {}, (zustand ? ' hängt? ' : ' ') + (l.seit_min != null ? l.seit_min + ' min' : '') + plan)));
    }
    if (wartend) tb2.append(el('span', { class: 'tchip warte' }, '+' + wartend + ' wartend'));
    for (const l of gescheitert) tb2.append(el('button', {
      class: 'tchip gescheitert', title: 'Gescheitert: ' + (l.grund || 'ohne Grund') + '\n' + (l.titel || l.agent),
      onclick: () => { if (l.todo_id) openCard(l.todo_id); },
    }, el('span', { class: 'tdot' }), 'gescheitert: ' + (l.projekt ? l.projekt.replace(/^\d+\s*-?\s*/, '').slice(0, 14) + ' · ' : '') + (l.titel || l.agent).slice(0, 26)));
    tb.append(tb2);
  }
  // "Gerade in Arbeit" (Loop D): wer im Projekt woran dran ist — nur Karten-Daten.
  // Immer sichtbar (auch leer), sonst findet niemand das Feature (Marcels Befund 10.08.);
  // rechts steht das Team, damit die Personen im Projekt greifbar sind.
  const ia = S.board?.in_arbeit || [];
  if (S.active.typ === 'projekt' && S.ansicht === 'board') {
    const z = el('div', { class: 'inarbeit' }, 'Gerade in Arbeit:');
    let n = 0;
    for (const p2 of ia.slice(0, 5)) {
      const t0 = (p2.themen || [])[0];
      if (!t0) continue;
      n++;
      z.append(el('span', { class: 'who', title: (p2.themen || []).map((x) => x.titel).slice(0, 5).join(' · ') },
        el('span', { class: 'av', style: 'background:' + avColor(p2.person) }, initialen(p2.name)),
        String(p2.name).split(' ')[0] + ' · ' + t0.titel.slice(0, 36)));
    }
    if (!n) z.append(el('span', { style: 'color:#8A8A83' }, 'noch niemand — Karten mit Besitzer oder Zuweisung erscheinen hier automatisch'));
    const team = personListe();
    if (team.length) {
      const avs = el('span', { style: 'display:flex' });
      for (const p3 of team.slice(0, 9)) avs.append(el('span', {
        class: 'av', style: 'background:' + avColor(p3.kurz) + ';margin-left:-4px;border:1.5px solid #F3F3F1', title: p3.name,
      }, initialen(p3.name)));
      z.append(el('span', { style: 'margin-left:auto;display:flex;align-items:center;gap:6px;color:#8A8A83' }, 'Team', avs));
    }
    tb.append(z);
  }
}

// "Erledigt, waehrend du weg warst" (Migration 195): was ein Agent ohne Auftrag fertig
// abgelegt hat, steht oben, bis man es als gesehen wegklickt. Gesehen merkt sich der
// Browser — das ist Bequemlichkeit, keine Wahrheit; die Karten bleiben in Erledigt.
function selbstBand(bw, todos) {
  let band = document.getElementById('selbstband');
  if (!band) { band = el('div', { id: 'selbstband', class: 'selbstband' }); bw.parentNode.insertBefore(band, bw); }
  band.innerHTML = '';
  let gesehen = [];
  try { gesehen = JSON.parse(localStorage.getItem('gb_selbst_gesehen') || '[]'); } catch { gesehen = []; }
  const neu = todos.filter((t) => t.selbst?.entscheid === 'erledigt' && !gesehen.includes(t.id));
  band.hidden = !neu.length;
  if (!neu.length) return;
  band.append(
    el('span', { class: 'sbkopf' }, neu.length === 1 ? 'Eine Karte selbst erledigt' : `${neu.length} Karten selbst erledigt`),
    ...neu.slice(0, 6).map((t) => el('button', { class: 'sbkarte', onclick: () => openCard(t.id) }, t.titel)),
    neu.length > 6 ? el('span', { class: 'sbmehr' }, `+${neu.length - 6} in Erledigt`) : '',
    el('button', { class: 'sbgesehen', onclick: () => {
      try { localStorage.setItem('gb_selbst_gesehen', JSON.stringify([...gesehen, ...neu.map((t) => t.id)].slice(-300))); } catch {}
      band.hidden = true;
    } }, 'Gesehen'));
}

function renderBoard() {
  const bw = document.getElementById('board'); bw.innerHTML = '';
  const b = S.board;
  if (!b) { bw.append(el('div', { class: 'empty', style: 'padding:20px' }, 'Lade…')); return; }
  if (b.fehler) { bw.append(el('div', { class: 'empty', style: 'padding:20px' }, b.fehler)); return; }
  selbstBand(bw, b.todos || []);
  const spalten = b.spalten || [];
  const erste = spalten[0]?.id;
  // Erstes Phasenband = die Sichtung. Nur dort heisst eine verstrichene Abgabefrist, dass
  // die Sache vorbei ist; ab der Bewerbungsphase ist sie der Normalfall (Antrag ist raus).
  const sichtungBand = spalten[0]?.gruppe || null;
  // Spaltengruppen (Marcels Auftrag 26.08., Migration 119): aufeinanderfolgende Spalten mit
  // demselben Band stehen in einem Block mit Ueberschrift — im VgV-Radar sind das die Phasen.
  // Spalten ohne Band (alle uebrigen Boards) haengen wie bisher direkt im Board.
  let band = null;
  const bandFuer = (sp) => {
    if (!sp.gruppe) { band = null; return bw; }
    if (band && band.name === sp.gruppe) return band.cols;
    const cnt = el('span', { class: 'pcnt' }, '0');
    const cols = el('div', { class: 'phasecols' });
    bw.append(el('div', { class: 'phase' },
      el('div', { class: 'phasehead' }, el('span', { class: 'pname' }, sp.gruppe), cnt, el('span', { class: 'pline' })),
      cols));
    band = { name: sp.gruppe, cols, cnt, n: 0 };
    return cols;
  };
  for (const sp of spalten) {
    const bekannt = (id) => spalten.some((s2) => s2.id === id);
    const inSpalte = (b.todos || []).filter((t) =>
      (t.spalte_id === sp.id || (sp.id === erste && !t.spiegel && (!t.spalte_id || !bekannt(t.spalte_id)))) &&
      (sp.ist_erledigt ? t.status === 'erledigt' : t.status !== 'erledigt') &&
      // Papierkorb (Migration 120): eine aussortierte Karte steht 24 Stunden zum
      // Zurueckholen da — danach ist sie aus dem Blick, auch wenn der Runner sie
      // erst beim naechsten Lauf endgueltig wegraeumt.
      papierkorbRest(t) !== 'abgelaufen');
    // Reihenfolge (Marcels Befund 25.08.): aelteste oben, neu Angelegtes unten — die
    // Karte bleibt dort stehen, wo sie angelegt wurde, statt nach oben zu springen.
    // Nur die Erledigt-Spalte bleibt neueste zuerst; dort ist das Letzte das Interessante.
    inSpalte.sort((x, y) => (sp.ist_erledigt ? -1 : 1) * String(x.erstellt || '').localeCompare(String(y.erstellt || '')));
    // Abgelaufen in der Sichtung (Marcels Regel 26.08.): so ein Verfahren ist entschieden
    // und steht nur im Weg. Weggeworfen wird nichts — es klappt am Fuss der Spalte auf.
    const istSichtung = !!sichtungBand && sp.gruppe === sichtungBand && !sp.ist_erledigt;
    // Ausnahme: eine offene Rueckfrage oder ein laufender Agent bleibt sichtbar — sonst
    // verschwindet eine Frage an dich hinter einer Klapp-Zeile.
    const wegDamit = (t) => fristVorbei(t.vgv_frist)
      && statusVon(t) !== 'rueckfrage' && statusVon(t) !== 'arbeitet';
    const abgelaufen = istSichtung ? inSpalte.filter(wegDamit) : [];
    const sichtbar = abgelaufen.length ? inSpalte.filter((t) => !wegDamit(t)) : inSpalte;
    const cntEl = el('span', { class: 'cnt' }, String(sichtbar.length));
    const colEl = el('div', {
      class: 'col',
      'data-spalte': sp.id,
      // Karten verschieben — und seit 21.09. auch Mails aus Outlook annehmen: die Mail
      // wird zur Karte in genau der Spalte, auf der sie losgelassen wurde.
      ondragover: (e) => {
        // Zieht jemand eine ganze Spalte (22.09.), ist nicht die Spalte das Ziel,
        // sondern die Luecke links oder rechts von ihr.
        if (S.spaltenDrag) { spaltenZug(e, colEl, sp, spalten); return; }
        if (!S.drag && !istDateiZug(e)) return; e.preventDefault(); colEl.classList.add('dragover');
      },
      ondragleave: () => colEl.classList.remove('dragover', 'einlinks', 'einrechts'),
      ondrop: (e) => {
        if (S.spaltenDrag) {
          e.preventDefault(); e.stopPropagation();
          const davor = colEl.classList.contains('einlinks');
          colEl.classList.remove('einlinks', 'einrechts');
          const q = S.spaltenDrag; S.spaltenDrag = null;
          ordneSpalten(q, sp.id, davor); // ohne await: die Spalte rutscht sofort
          return;
        }
        e.preventDefault(); colEl.classList.remove('dragover');
        if (!S.drag) { if (istDateiZug(e)) { e.stopPropagation(); mailsAusZug(e, sp); } return; }
        const id = S.drag; S.drag = null;
        verschiebeKarte(id, sp); // bewusst ohne await: die Karte rutscht sofort hinueber
      },
    });
    colEl.append(el('div', {
      class: 'colhead',
      // Der Kopf ist der Griff: hier angefasst wandert die ganze Spalte, ueberall sonst
      // bleibt es beim Karten-Drag. Das Ziehbild ist die Spalte selbst, nicht der Streifen.
      draggable: 'true',
      title: 'Am Kopf ziehen, um die Spalte zu verschieben',
      ondragstart: (e) => {
        S.spaltenDrag = sp.id;
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('text/plain', sp.id); } catch (_) { /* Firefox braucht Nutzdaten */ }
          try { e.dataTransfer.setDragImage(colEl, 60, 18); } catch (_) { /* ohne Bild geht es auch */ }
        }
        requestAnimationFrame(() => colEl.classList.add('spdrag'));
      },
      ondragend: () => { S.spaltenDrag = null; colEl.classList.remove('spdrag'); markenWeg(); },
    },
      sp.ist_agent ? el('span', { class: 'roledot', title: 'Agenten-Spalte' }) : '',
      sp.auto_status === 'rueckfrage' ? el('span', { class: 'roledot', style: 'background:#E29A2E', title: 'Rückfragen wandern automatisch her' }) : '',
      sp.auto_status === 'fertig' ? el('span', { class: 'roledot', style: 'background:#4F7A4B', title: 'Fertige Agenten-Ergebnisse landen hier' }) : '',
      el('span', { class: 'name' }, sp.name),
      sp.automatik?.auftrag ? el('span', {
        class: 'autochip', title: 'Automatik: ' + (sp.automatik.auftrag || '').slice(0, 200),
        onclick: (e) => { e.stopPropagation(); spalteAutomatikDialog(sp); },
      }, ico('bot'), 'Auto') : '',
      cntEl,
      sp.ist_erledigt ? el('span', { class: 'cnt' }, '✓') : '',
      el('button', { class: 'menu', onclick: (e) => { e.stopPropagation(); spaltenMenu(e, sp, spalten.length); } }, '···')));
    const cardsEl = el('div', { class: 'cards' });
    // Feste Ablage oben im Eingang (Marcels Wunsch 21.09.): eine Mail aus Outlook hierher
    // ziehen — daraus wird eine Aufgabe. Sichtbar, damit niemand raten muss, dass es geht.
    if (sp.id === erste) cardsEl.append(mailKachel(sp));
    for (const t of sichtbar) cardsEl.append(renderCard(t));
    if (abgelaufen.length) {
      if (S.zeigeAlt[sp.id]) for (const t of abgelaufen) cardsEl.append(renderCard(t));
      cardsEl.append(el('button', {
        class: 'altbtn',
        onclick: (e) => { e.stopPropagation(); S.zeigeAlt[sp.id] = !S.zeigeAlt[sp.id]; renderBoard(); },
      }, S.zeigeAlt[sp.id] ? '▴ abgelaufene wieder ausblenden'
        : `▾ ${abgelaufen.length} mit abgelaufener Frist`));
    }
    colEl.append(cardsEl);
    if (S.newCardCol === sp.id) {
      // Getippter Text lebt in S.newCardText, damit ein Neu-Aufbau des Boards (Poll, Drag,
      // Spaltenmenue) die halbfertige Eingabe nicht wegwirft — Marcels Befund 27.07.
      const inp = el('input', {
        class: 'newinput', placeholder: 'Titel der Aufgabe…',
        oninput: () => { S.newCardText = inp.value; },
        onkeydown: (e) => {
          if (e.key === 'Escape') { S.newCardCol = null; S.newCardText = ''; renderBoard(); ladeBoard(); }
          if (e.key === 'Enter' && inp.value.trim()) {
            // Die Karte steht sofort unten in DIESER Spalte, der Server faehrt hinterher.
            // Die Zeile bleibt offen — mehrere Aufgaben lassen sich am Stueck tippen.
            const titel = inp.value.trim();
            inp.value = ''; S.newCardText = '';
            legeKarteAn(titel, sp, cardsEl, cntEl, inp);
          }
        },
      });
      inp.value = S.newCardText;
      colEl.append(inp); setTimeout(() => { inp.focus(); inp.selectionStart = inp.value.length; });
    } else if (!sp.ist_erledigt) {
      // In der Erledigt-Spalte kein "+ Aufgabe": neu Angelegtes landete dort ohnehin
      // nie (Schutz gegen als-erledigt-Anlegen), sondern kommentarlos in Spalte 1.
      colEl.append(el('button', { class: 'addcard', onclick: () => { S.newCardCol = sp.id; S.newCardText = ''; renderBoard(); } }, '+ Aufgabe'));
    }
    const ziel = bandFuer(sp);
    ziel.append(colEl);
    // Der Band-Zaehler zaehlt laufende Verfahren, nicht das Archiv: die Erledigt-Spalte
    // sammelt ALLE je abgehakten Karten ein (auch verworfene Radar-Vorschlaege) — die
    // gehoeren nicht in die Zahl ueber dem Ergebnis-Block.
    if (band) {
      band.n += sichtbar.filter((t) => t.status !== 'erledigt').length;
      band.cnt.textContent = String(band.n);
    }
  }
  bw.append(el('button', { class: 'addcol', onclick: async () => {
    const n = await uiEingabe('Name der Spalte:'); if (!n?.trim()) return;
    const r = await lotse('spalte_anlegen', S.active.typ === 'projekt'
      ? { name: n.trim(), projekt: S.active.name } : { name: n.trim(), board_id: S.active.id });
    if (r.fehler) uiHinweis(r.fehler);
    await ladeBoard();
  } }, '+ Spalte'));
}

// ---------- Bewegung ohne Wartezeit (Marcels Befund 25.08.) ----------
// Bisher wartete jede Karte auf den Server, bevor sie sich bewegte — das fuehlte sich
// zaeh und abgehackt an. Jetzt aendert sich das Bild sofort, der Server faehrt hinterher.
// Dafuer merken wir uns vor dem Neu-Aufbau, wo jede Karte lag (FLIP): danach starten
// die Karten optisch an ihrem alten Platz und gleiten an den neuen.
// ---------- Spalten umsortieren (Marcels Auftrag 22.09.) ----------
// Dieselbe Bewegung wie bei den Karten: das Bild aendert sich sofort, die Nachbarn
// gleiten an ihren neuen Platz, der Server faehrt hinterher.
function markenWeg() {
  for (const c of document.querySelectorAll('#board .col.einlinks, #board .col.einrechts')) {
    c.classList.remove('einlinks', 'einrechts');
  }
}
function spaltenZug(e, colEl, sp, spalten) {
  if (S.spaltenDrag === sp.id) return;
  const q = spalten.find((x) => x.id === S.spaltenDrag);
  // Phasenbaender (VgV-Radar) bleiben heil: ein Band ist ein Block aufeinanderfolgender
  // Spalten — eine Spalte quer hineingezogen wuerde es in zwei Blocke gleichen Namens reissen.
  if (!q || (q.gruppe || null) !== (sp.gruppe || null)) return;
  e.preventDefault();
  const r = colEl.getBoundingClientRect();
  const davor = e.clientX < r.left + r.width / 2;
  colEl.classList.toggle('einlinks', davor);
  colEl.classList.toggle('einrechts', !davor);
}
function spaltenPositionen() {
  const m = new Map();
  for (const c of document.querySelectorAll('#board .col[data-spalte]')) m.set(c.dataset.spalte, c.getBoundingClientRect());
  return m;
}
function spaltenGleiten(vorher) {
  if (!vorher || !vorher.size) return;
  for (const c of document.querySelectorAll('#board .col[data-spalte]')) {
    const alt = vorher.get(c.dataset.spalte); if (!alt) continue;
    const neu = c.getBoundingClientRect();
    const dx = alt.left - neu.left, dy = alt.top - neu.top;
    if (!dx && !dy) continue;
    c.style.transition = 'none';
    c.style.transform = `translate(${dx}px,${dy}px)`;
    requestAnimationFrame(() => {
      c.style.transition = 'transform .26s cubic-bezier(.2,.75,.3,1)';
      c.style.transform = '';
      setTimeout(() => { c.style.transition = ''; c.style.transform = ''; }, 320);
    });
  }
}
// Die Spalte an ihren neuen Platz legen. Der Server bekommt die vollstaendige neue
// Reihenfolge; geht es schief, springt das Board zurueck und sagt warum.
async function ordneSpalten(id, zielId, davor) {
  const liste = S.board?.spalten; if (!liste) return;
  const alt = liste.slice();
  const von = liste.findIndex((x) => x.id === id);
  const bis = liste.findIndex((x) => x.id === zielId);
  if (von < 0 || bis < 0 || von === bis) return;
  const [q] = liste.splice(von, 1);
  const ziel = liste.findIndex((x) => x.id === zielId);
  liste.splice(davor ? ziel : ziel + 1, 0, q);
  if (liste.every((x, i) => x.id === alt[i].id)) return;
  liste.forEach((x, i) => { x.position = i; });
  const vorher = spaltenPositionen();
  renderBoard();
  spaltenGleiten(vorher);
  const r = await mut('spalten_ordnen', { ids: liste.map((x) => x.id) });
  if (r && r.fehler) { S.board.spalten = alt; renderBoard(); return; }
  // Nachladen erst, wenn die Bewegung durch ist — sonst zuckt das Board mittendrin.
  setTimeout(() => { if (!S.newCardCol && !S.detail && !S.drag && !S.spaltenDrag) ladeBoard(); }, 320);
}

function kartenPositionen() {
  const m = new Map();
  for (const c of document.querySelectorAll('#board .card[data-id]')) m.set(c.dataset.id, c.getBoundingClientRect());
  return m;
}
function kartenGleiten(vorher, gewandert) {
  if (!vorher || !vorher.size) return;
  for (const c of document.querySelectorAll('#board .card[data-id]')) {
    const alt = vorher.get(c.dataset.id); if (!alt) continue;
    const neu = c.getBoundingClientRect();
    const dx = alt.left - neu.left, dy = alt.top - neu.top;
    if (!dx && !dy) continue;
    if (c.dataset.id === gewandert) {
      // Spaltenwechsel: die Spalten scrollen fuer sich, eine wandernde Karte wuerde an
      // ihrem Rand abgeschnitten. Deshalb fliegt eine freie Kopie ueber das Board; die
      // echte Karte wird erst sichtbar, wenn die Kopie angekommen ist.
      const kopie = c.cloneNode(true);
      kopie.classList.add('fliegt');
      kopie.style.cssText += `;position:fixed;margin:0;left:${alt.left}px;top:${alt.top}px;width:${alt.width}px;z-index:70;pointer-events:none;transition:transform .26s cubic-bezier(.2,.75,.3,1)`;
      document.body.append(kopie);
      c.style.visibility = 'hidden';
      requestAnimationFrame(() => { kopie.style.transform = `translate(${-dx}px,${-dy}px)`; });
      setTimeout(() => { kopie.remove(); c.style.visibility = ''; }, 290);
    } else {
      c.style.transition = 'none';
      c.style.transform = `translate(${dx}px,${dy}px)`;
      requestAnimationFrame(() => {
        c.style.transition = 'transform .26s cubic-bezier(.2,.75,.3,1)';
        c.style.transform = '';
        setTimeout(() => { c.style.transition = ''; }, 320);
      });
    }
  }
}
// Karte in eine andere Spalte legen: sofort sichtbar, Server danach. Geht es schief,
// springt die Karte zurueck und sagt warum.
async function verschiebeKarte(id, sp) {
  const t = (S.board?.todos || []).find((x) => x.id === id);
  if (!t || t.spalte_id === sp.id) return;
  const altSpalte = t.spalte_id, altStatus = t.status;
  const vorher = kartenPositionen();
  t.spalte_id = sp.id;
  // Der Server setzt beim Verschieben auch den Status (Migration 78) — lokal genauso,
  // sonst stuende die Karte fuer einen Moment in der falschen Spalte.
  t.status = sp.ist_erledigt ? 'erledigt' : 'offen';
  renderBoard();
  kartenGleiten(vorher, id);
  const r = await mut('todo_verschieben', { todo_id: id, spalte_id: sp.id });
  if (r && r.fehler) { t.spalte_id = altSpalte; t.status = altStatus; renderBoard(); return; }
  // Nachladen erst, wenn die Bewegung durch ist — sonst zuckt das Board mittendrin.
  setTimeout(() => { if (!S.newCardCol && !S.detail && !S.drag) ladeBoard(); }, 320);
}
// Karte anlegen: sie steht sofort unten in ihrer Spalte, mit halber Deckkraft, bis der
// Server sie bestaetigt hat. Kein Neu-Aufbau des Boards — die Eingabezeile behaelt den
// Fokus, sodass sich mehrere Aufgaben am Stueck tippen lassen.
async function legeKarteAn(titel, sp, cardsEl, cntEl, inp) {
  const tmp = {
    id: 'neu-' + Math.random().toString(36).slice(2), titel, status: 'offen', spalte_id: sp.id,
    erstellt: new Date().toISOString().slice(0, 19), zugewiesen: [],
  };
  if (!S.board.todos) S.board.todos = [];
  S.board.todos.push(tmp);
  const knoten = renderCard(tmp);
  knoten.classList.add('pending');
  cardsEl.append(knoten);
  if (cntEl) cntEl.textContent = String(Number(cntEl.textContent || 0) + 1);
  knoten.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const misslungen = (grund) => {
    knoten.remove();
    S.board.todos = (S.board.todos || []).filter((x) => x !== tmp);
    if (cntEl) cntEl.textContent = String(Math.max(0, Number(cntEl.textContent || 1) - 1));
    if (inp && !inp.value) { inp.value = titel; S.newCardText = titel; inp.focus(); }
    uiHinweis('Nicht gespeichert: ' + grund + ' — der Text steht wieder in der Zeile, bitte nochmal Enter.');
  };
  let r;
  try { r = await lotse('todo_create', { titel, projekt: S.active.typ === 'projekt' ? S.active.name : null }); }
  catch (err) { r = { fehler: err.message }; }
  if (!r || !r.todo_id) { misslungen((r && (r.fehler || r.error)) || 'keine Antwort vom Server'); return; }
  tmp.id = r.todo_id; knoten.dataset.id = r.todo_id; knoten.classList.remove('pending');
  // mut wirft nie — schlaegt das Einsortieren fehl, existiert die Karte trotzdem (Spalte 1).
  if (!sp.ist_erledigt) await mut('todo_verschieben', { todo_id: r.todo_id, spalte_id: sp.id });
}

// Die sichtbare Ablage im Eingang. Sie nimmt den Wurf selbst an (und haelt ihn auf,
// damit die Spalte darunter nicht doppelt anspringt).
function mailKachel(sp) {
  const k = el('div', {
    class: 'mailkachel',
    title: 'Mail aus Outlook hierher ziehen — daraus wird eine Aufgabe',
    ondragover: (e) => { if (!istDateiZug(e)) return; e.preventDefault(); e.stopPropagation(); k.classList.add('an'); },
    ondragleave: (e) => { if (!k.contains(e.relatedTarget)) k.classList.remove('an'); },
    ondrop: (e) => {
      if (!istDateiZug(e)) return;
      e.preventDefault(); e.stopPropagation(); k.classList.remove('an');
      mailsAusZug(e, sp);
    },
  },
    el('div', { class: 'mk-kopf' }, ico('mail'), 'E-Mail-Aufgabe'),
    el('div', { class: 'mk-sub' }, 'Mail aus Outlook hierher ziehen'));
  return k;
}

// ---- Mail aus Outlook aufs Board ----------------------------------------------------
// Outlook uebergibt beim Ziehen die GANZE Mail als .msg — aber nur ueber
// dataTransfer.files. Der Weg ueber webkitGetAsEntry, den die Ablage im Kartendetail
// nimmt, steigt bei Outlook-Mails mit EncodingError aus und tut dann still gar nichts
// (gemessen am 21.09.). Darum hier bewusst files und sonst nichts.
const MAIL_ENDUNG = /\.(msg|eml)$/i;

function istDateiZug(e) {
  return !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
}

// Outlook legt neben die Datei die Zeile aus der Mailliste — mit Kopfzeile, also mit den
// Namen der Spalten. Daraus kommen Absender und Empfangsdatum, ohne die .msg zu oeffnen.
function mailListenzeilen(txt) {
  const zeilen = String(txt || '').split(/\r?\n/).filter((z) => z.trim());
  if (zeilen.length < 2) return [];
  const kopf = zeilen[0].split('\t').map((k) => k.trim().toLowerCase());
  return zeilen.slice(1).map((z) => {
    const w = z.split('\t');
    const hol = (n) => { const i = kopf.indexOf(n); return i >= 0 ? (w[i] || '').trim() : ''; };
    return { von: hol('von'), betreff: hol('betreff'), erhalten: hol('erhalten') };
  }).filter((z) => z.betreff || z.von);
}

// Wo die Mail gelandet ist, entscheidet, was der Agent damit tun soll.
function mailOrt() {
  const name = S.active?.name || '';
  if (S.active?.typ === 'projekt') return {
    kurz: 'das Projektboard ' + name,
    satz: 'das Projektboard "' + name + '"',
    hinweis: 'Die Karte gehoert zum Projekt ' + name + ': sieh im Projektordner und in der Projektakte nach, bevor du etwas behauptest, und sag, welcher laufende Vorgang im Projekt davon beruehrt ist.',
  };
  if (name === 'VgV-Radar') return {
    kurz: 'das VgV-Radar',
    satz: 'das VgV-Radar',
    hinweis: 'Im VgV-Radar geht es um Vergabeverfahren: pruefe zuerst, ob die Mail zu einem Verfahren gehoert, das schon auf dem Board liegt (dann gehoert sie dort dazu und nicht in eine zweite Spur), und ob Fristen, Nachweise oder Bieterfragen betroffen sind.',
  };
  if (S.active?.typ === 'radar') return { kurz: 'Mein Dashboard', satz: 'das eigene Aufgabenbrett', hinweis: '' };
  return { kurz: 'das Board ' + name, satz: 'das Board "' + name + '"', hinweis: '' };
}

// 'mail' = wenn die Antwort eintrifft, 'frist' = zur Frist.
// Welche Bedingung entsteht, entscheidet assistant_rueckruf_anfordern anhand der Argumente:
// todo_id -> agent_fertig, suche -> mail, sonst -> zeit. Darum hier bewusst nur je eines.
async function mailMelden(wunsch, betreff, todoId) {
  const art = wunsch && wunsch.melden;
  if (!art) return;
  const zweck = 'Mail "' + betreff.slice(0, 80) + '"' + (wunsch.auftrag ? ' — ' + wunsch.auftrag.slice(0, 160) : '');
  const daten = { zweck };
  if (art === 'agent') daten.todo_id = todoId;
  else if (art === 'mail') daten.suche = betreff.replace(/^\s*(AW|WG|RE|FWD?)\s*:\s*/i, '').slice(0, 60);
  else if (art === 'frist') {
    const min = Math.round((new Date(wunsch.frist + 'T09:00:00') - Date.now()) / 60000);
    if (!(min > 0)) { uiHinweis('Die Frist liegt nicht in der Zukunft — kein Rückruf bestellt.'); return; }
    daten.in_minuten = min;
  }
  const r = await lotse('rueckruf_anfordern', daten).catch((e) => ({ fehler: e.message }));
  if (!r || r.fehler || r.ok === false) uiHinweis('Rückruf nicht bestellt: ' + ((r && (r.fehler || r.error)) || 'keine Antwort'));
}

function mailNotiz(zeile, datei, ort, wunsch) {
  const jetzt = new Date().toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
  return [
    'Aus Outlook auf ' + ort.kurz + ' gezogen am ' + jetzt + '.',
    zeile && zeile.von ? 'Von: ' + zeile.von : '',
    zeile && zeile.erhalten ? 'Erhalten: ' + zeile.erhalten : '',
    'Die Mail selbst haengt als ' + datei.name + ' an der Karte.',
    wunsch && wunsch.auftrag ? '\nAuftrag beim Ablegen: ' + wunsch.auftrag : '',
  ].filter(Boolean).join('\n');
}

// Beim Ablegen sagen, was passieren soll. Leer lassen ist erlaubt — dann gilt die
// Standard-Gliederung. Esc bricht ab, dann entsteht gar keine Karte.
function mailWunschDialog(betreff, anzahl, ort) {
  const schnell = [
    ['Prüfen', 'Prüf die Mail und sag mir, was zu tun ist.'],
    ['Prüfen + Antwort', 'Prüf die Mail und bereite eine Antwort an den Absender vor.'],
    ['Nur verfolgen', 'Nichts selbst entscheiden — nur festhalten, worum es geht, und melden, wenn etwas ansteht.'],
  ];
  return new Promise((fertig) => {
    const { o, schliessen } = uiModal(
      '<div class="uidlg-t">Was soll damit passieren?</div>' +
      '<div class="uidlg-x">' + uiEsc(anzahl > 1 ? anzahl + ' Mails' : '„' + betreff + '"') + ' · Ziel: ' + uiEsc(ort.kurz) + '</div>' +
      '<div class="mkd-schnell">' + schnell.map(([k, v]) =>
        '<button class="uidlg-b hell" data-v="' + uiEsc(v) + '">' + uiEsc(k) + '</button>').join('') + '</div>' +
      '<textarea class="uidlg-i uidlg-ta" data-ui="auftrag" rows="3" placeholder="z. B. Nachtrag erst prüfen, dann den Nachtrag erstellen"></textarea>' +
      '<div class="mkd-zeile">' +
        '<label>Frist<input type="date" class="uidlg-i" data-ui="frist"></label>' +
        '<label>Melden<select class="uidlg-i" data-ui="melden">' +
          '<option value="">nicht</option>' +
          '<option value="mail">wenn die Antwort da ist</option>' +
          '<option value="frist">zur Frist</option>' +
        '</select></label>' +
      '</div>' +
      '<div class="uidlg-hint">Strg+Enter legt ab · Esc bricht ab</div>' +
      '<div class="uidlg-akt">' +
      '<button class="uidlg-b hell" data-ui="nein">Abbrechen</button>' +
      '<button class="uidlg-b" data-ui="ok">Ablegen</button>' +
      '</div>', (w) => fertig(w), true);
    const ta = o.querySelector('[data-ui="auftrag"]');
    const frist = o.querySelector('[data-ui="frist"]');
    const melden = o.querySelector('[data-ui="melden"]');
    for (const b of o.querySelectorAll('.mkd-schnell button')) {
      b.onclick = () => { ta.value = b.dataset.v; ta.focus(); };
    }
    o.querySelector('[data-ui="ok"]').onclick = () => schliessen({
      auftrag: ta.value.trim(), frist: frist.value || null, melden: melden.value || null });
    o.querySelector('[data-ui="nein"]').onclick = () => schliessen(null);
    ta.focus();
  });
}

// Der Zug muss synchron ausgelesen werden — nach dem ersten await ist dataTransfer leer.
function mailsAusZug(e, sp) {
  const dateien = Array.from(e.dataTransfer.files || []);
  let zeilen = [];
  try { zeilen = mailListenzeilen(e.dataTransfer.getData('text/plain')); } catch {}
  const mails = dateien.filter((f) => MAIL_ENDUNG.test(f.name));
  if (!mails.length) {
    uiHinweis(dateien.length
      ? 'Hierher gehoeren Mails aus Outlook — andere Dateien haengt man im Kartendetail an.'
      : 'Aus diesem Zug kam keine Mail an. Im neuen Outlook zieht man aus der Liste, nicht aus dem Lesebereich.');
    return;
  }
  (async () => {
    const erste = mails[0].name.replace(MAIL_ENDUNG, '').trim();
    const wunsch = await mailWunschDialog(erste, mails.length, mailOrt());
    if (wunsch === null) return; // abgebrochen: keine Karte, nichts hochgeladen
    for (const f of mails) {
      const name = f.name.replace(MAIL_ENDUNG, '').trim();
      const zeile = zeilen.find((z) => z.betreff && (z.betreff === name || name.startsWith(z.betreff.slice(0, 40))))
        || (mails.length === 1 && zeilen.length === 1 ? zeilen[0] : null);
      await mailAblegen(f, zeile, sp, wunsch);
    }
  })();
}

async function mailAblegen(datei, zeile, sp, wunsch) {
  const ort = mailOrt();
  const betreff = ((zeile && zeile.betreff) || datei.name.replace(MAIL_ENDUNG, '')).trim() || 'Mail ohne Betreff';
  uiHinweis('Mail wird abgelegt: ' + betreff);
  let r;
  try {
    r = await lotse('todo_create', {
      titel: betreff,
      projekt: S.active.typ === 'projekt' ? S.active.name : null,
      notiz: mailNotiz(zeile, datei, ort, wunsch),
      faellig: (wunsch && wunsch.frist) || null,
    });
  } catch (err) { r = { fehler: err.message }; }
  if (!r || !r.todo_id) {
    uiHinweis('Mail nicht abgelegt: ' + ((r && (r.fehler || r.error)) || 'keine Antwort vom Server'));
    return;
  }
  if (sp && !sp.ist_erledigt) await mut('todo_verschieben', { todo_id: r.todo_id, spalte_id: sp.id });
  await ladeDateienHoch([datei], r.todo_id);
  await mailMelden(wunsch, betreff, r.todo_id);
  await ladeBoard();
  uiHinweis('Mail liegt als Karte "' + betreff + '" — Claude bearbeitet sie, wenn du es sagst.', 'ok');
}

function spaltenMenu(e, sp, nSpalten) {
  const items = [];
  items.push({ txt: 'Umbenennen', do: async () => {
    const n = await uiEingabe('Neuer Spaltenname:', sp.name);
    if (n?.trim() && n.trim() !== sp.name) {
      const r = await lotse('spalte_umbenennen', { spalte_id: sp.id, name: n.trim() });
      if (r.fehler) uiHinweis(r.fehler);
      await ladeBoard();
    }
  } });
  const rolle = async (r) => { await mut('spalte_rolle',{ spalte_id: sp.id, rolle: r }); await ladeBoard(); };
  if (!sp.ist_erledigt && !sp.ist_agent) items.push({ txt: sp.automatik?.auftrag ? 'Automatik bearbeiten…' : 'Automatisieren (Agent verarbeitet jede Karte hier)…', do: () => spalteAutomatikDialog(sp) });
  if (!sp.ist_erledigt) items.push({ txt: sp.ist_agent ? 'Agenten-Rolle entfernen' : 'Als Agenten-Spalte (Karte rein = erledigen lassen)', do: () => rolle(sp.ist_agent ? 'keine' : 'agent') });
  if (!sp.ist_erledigt) items.push({ txt: sp.auto_status === 'rueckfrage' ? 'Rückfrage-Rolle entfernen' : 'Als Rückfrage-Spalte (Karten wandern automatisch her)', do: () => rolle(sp.auto_status === 'rueckfrage' ? 'keine' : 'rueckfrage') });
  if (!sp.ist_erledigt) items.push({ txt: sp.auto_status === 'fertig' ? 'Fertig-prüfen-Rolle entfernen' : 'Als Fertig-prüfen-Spalte (Agenten-Ergebnisse landen hier)', do: () => rolle(sp.auto_status === 'fertig' ? 'keine' : 'fertig_pruefen') });
  if (!sp.ist_erledigt) items.push({ txt: 'Als Erledigt-Spalte', do: () => rolle('erledigt') });
  if (sp.ist_erledigt) items.push({ note: 'Erledigt-Spalte – Rolle über andere Spalte ändern' });
  if (!sp.ist_erledigt && nSpalten > 1) items.push({ txt: 'Spalte löschen…', danger: true, do: () => spalteLoeschenFenster(sp) });
  ctxMenu(e.clientX, e.clientY, items);
}

// Spalte löschen (26.10.2026): die Karten kommen in die erste Arbeitsspalte (wie bisher), einzeln oder alle umhängbar.
async function spalteLoeschenFenster(sp) {
  const nachPos = (a, b) => (a.position ?? 0) - (b.position ?? 0);
  const alle = [...(S.board?.spalten || [])].sort(nachPos);
  const ziele = alle.filter((x) => x.id !== sp.id && !x.ist_erledigt);
  const neutral = ziele.find((x) => !x.ist_agent && !String(x.automatik?.auftrag || '').trim()) || ziele[0];
  const karten = (S.board?.todos || []).filter((t) => t.spalte_id === sp.id);
  const i = alle.findIndex((x) => x.id === sp.id), links = alle.slice(0, i).reverse().find((x) => ziele.includes(x)), rechts = alle.slice(i + 1).find((x) => ziele.includes(x));
  const name = (id) => ziele.find((x) => x.id === id)?.name || '?';
  const agent = (id) => { const x = ziele.find((y) => y.id === id); return x && (x.ist_agent || String(x.automatik?.auftrag || '').trim()) ? ' (dort arbeitet ein Agent sie ab)' : ''; };
  const vorschlaege = [neutral && { w: neutral.id, grund: 'erste Arbeitsspalte' }, links && { w: links.id, grund: 'links daneben' }, rechts && { w: rechts.id, grund: 'rechts daneben' }]
    .filter(Boolean).filter((v, j, l) => l.findIndex((x) => x.w === v.w) === j);
  const E = await uiLoeschFenster({
    titel: '„' + sp.name + '“ löschen',
    satz: (E) => {
      if (!karten.length) return 'Die Spalte ist leer.';
      const n = {}; Object.values(E).forEach((w) => { n[w] = (n[w] || 0) + 1; });
      return Object.entries(n).map(([w, c], j) => (c === 1 ? (j ? 'eine Karte kommt' : 'Eine Karte kommt') : (j ? 'die ' : 'Die ') + c + ' Karten kommen') + ' nach „' + uiEsc(name(w)) + '“' + agent(w)).join(', ') + '.';
    },
    zeilen: karten.map((t) => ({ k: t.id, standard: neutral?.id, ziele: ziele.map((x) => ({ w: x.id, name: x.name })), vorschlaege,
      text: (w) => ({ art: w === neutral?.id ? 'grau' : 'gruen', html: '<b>' + uiEsc(t.titel) + '</b> kommt nach „' + uiEsc(name(w)) + '“' }) })),
    ruhigText: (n) => (n === 1 ? 'Eine Karte kommt' : n + ' Karten kommen') + ' in die erste Arbeitsspalte „' + uiEsc(neutral?.name || '') + '“',
    sammel: { label: 'Alle Karten in eine andere Spalte', ziele: ziele.map((x) => ({ w: x.id, name: x.name })) },
  });
  if (!E) return;
  const r = await lotse('spalte_loeschen', { spalte_id: sp.id, zuordnung: karten.length ? E : null });
  await ladeBoard();
  if (r.fehler) { uiHinweis(r.fehler); return; }
  uiRueckgaengig('Spalte „' + sp.name + '“ gelöscht' + (r.karten_verschoben ? ', ' + r.karten_verschoben + ' Karten umgehängt' : ''), r.protokoll_id, ladeBoard);
}

// Etikett löschen (26.10.2026): es verschwindet von den Karten; einzeln oder alle auf ein anderes Etikett umstellbar.
async function etikettLoeschenFenster(t, danach) {
  const karten = Object.entries(S.tags.proKarte || {}).filter(([, l]) => l.some((x) => x.id === t.id)).map(([id]) => id);
  const titel = (id) => (S.board?.todos || []).find((x) => String(x.id) === String(id))?.titel || 'Karte';
  const andere = S.tags.liste.filter((x) => x.id !== t.id).map((x) => ({ w: x.id, name: x.name }));
  const name = (w) => andere.find((x) => x.w === w)?.name || '';
  const kurz = (s) => String(s).toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
  const vorschlaege = andere.filter((x) => kurz(x.name).includes(kurz(t.name).slice(0, 4)) || kurz(t.name).includes(kurz(x.name).slice(0, 4)))
    .slice(0, 3).map((x) => ({ w: x.w, grund: 'ähnlicher Name' }));
  const E = await uiLoeschFenster({
    titel: 'Etikett „' + t.name + '“ löschen',
    satz: (E) => {
      if (!karten.length) return 'Das Etikett hängt an keiner Karte.';
      const um = Object.values(E).filter((w) => w !== 'loesen').length, weg = karten.length - um;
      return [weg && (weg === 1 ? 'Eine Karte verliert' : weg + ' Karten verlieren') + ' das Etikett', um && (um === 1 ? 'eine Karte bekommt' : um + ' Karten bekommen') + ' stattdessen ein anderes'].filter(Boolean).join(', ') + '.';
    },
    zeilen: karten.map((id) => ({ k: id, standard: 'loesen', ziele: andere, vorschlaege, extras: [['loesen', 'Nur das Etikett entfernen']],
      text: (w) => (w === 'loesen' ? { art: 'grau', html: '<b>' + uiEsc(titel(id)) + '</b> verliert das Etikett' }
        : { art: 'gruen', html: '<b>' + uiEsc(titel(id)) + '</b> bekommt stattdessen „' + uiEsc(name(w)) + '“' }) })),
    ruhigText: (n) => (n === 1 ? 'Eine Karte verliert' : n + ' Karten verlieren') + ' nur das Etikett',
    sammel: andere.length ? { label: 'Alle auf ein anderes Etikett umstellen', ziele: andere } : null,
  });
  if (!E) return;
  const r = await restRpc('assistant_tag_loeschen', { p_tag_id: t.id, zuordnung: karten.length ? E : null }).catch((e) => ({ fehler: e.message }));
  if (r?.fehler) { uiHinweis(r.fehler); return; }
  await danach();
  uiRueckgaengig('Etikett „' + t.name + '“ gelöscht', r.protokoll_id, danach);
}

// ---------- Aussortieren mit Gedaechtnis (Marcels Auftrag 26.08., Migration 120) ----------
// Eine VgV-Karte verschwindet nie mehr wortlos: Der Ausgang und der Grund werden gefragt,
// beides landet in vgv_lernen und wird beim naechsten aehnlichen Verfahren wieder gelesen.
// Danach liegt die Karte 24 Stunden in "Absage" — genug Zeit, sie zurueckzuziehen.
const AUSGAENGE = [
  ['aussortiert', 'Wir bewerben uns nicht'],
  ['absage_phase1', 'Absage nach Teilnahmeantrag'],
  ['absage_phase2', 'Absage nach Präsentation'],
  ['zurueckgezogen', 'Bewerbung zurückgezogen'],
];
const LERN_GRUENDE = [
  ['referenz_fehlt', 'Referenz fehlt'],
  ['zu_weit_weg', 'zu weit weg'],
  ['zu_klein', 'zu klein'],
  ['zu_gross', 'zu groß'],
  ['falsche_leistung', 'nicht unser Fach'],
  ['frist_zu_kurz', 'Frist zu kurz'],
  ['kapazitaet', 'keine Kapazität'],
  ['eignung_umsatz_personal', 'Eignung (Umsatz/Personal)'],
  ['honorar_unattraktiv', 'Honorar unattraktiv'],
  ['unterlagen_unvollstaendig', 'Unterlagen nicht beschaffbar'],
  ['punkte_zu_wenig', 'zu wenig Punkte'],
  ['bewerberfeld_zu_stark', 'Bewerberfeld zu stark'],
  ['kein_interesse', 'kein Interesse'],
];
function aussortierDialog(t, danach) {
  const root = document.getElementById('ctx-root'); root.innerHTML = '';
  const zu = () => { root.innerHTML = ''; };
  const ov = el('div', { class: 'overlay', style: 'justify-content:center;align-items:center', onclick: (e) => { if (e.target === ov) zu(); } });
  const box = el('div', { class: 'modalbox' });
  box.append(el('div', { style: 'font-size:15px;font-weight:700;margin-bottom:2px' }, 'Aussortieren — „' + String(t.titel).slice(0, 60) + '“'));
  box.append(el('div', { style: 'font-size:12px;color:#75756E;margin-bottom:12px' },
    'Die Karte liegt danach 24 Stunden in „Absage" und ist dann weg; der Verfahrensordner wandert ins Archiv. Was du hier einträgst, bleibt — der Agent liest es beim nächsten ähnlichen Verfahren mit.'));

  box.append(el('div', { class: 'slbl' }, 'Was ist passiert?'));
  let ausgang = 'aussortiert';
  const agRow = el('div', { style: 'display:flex;gap:7px;flex-wrap:wrap;margin:6px 0 4px' });
  const agBtns = {};
  for (const [k, label] of AUSGAENGE) {
    const b = el('button', { class: 'lernchip' + (k === ausgang ? ' an' : ''), onclick: () => {
      ausgang = k;
      for (const [k2, b2] of Object.entries(agBtns)) b2.classList.toggle('an', k2 === k);
    } }, label);
    agBtns[k] = b; agRow.append(b);
  }
  box.append(agRow);

  box.append(el('div', { class: 'slbl', style: 'margin-top:12px' }, 'Warum? (mehrere möglich)'));
  const gewaehlt = new Set();
  const gRow = el('div', { style: 'display:flex;gap:7px;flex-wrap:wrap;margin:6px 0 4px' });
  for (const [k, label] of LERN_GRUENDE) {
    const b = el('button', { class: 'lernchip', onclick: () => {
      if (gewaehlt.has(k)) gewaehlt.delete(k); else gewaehlt.add(k);
      b.classList.toggle('an', gewaehlt.has(k));
    } }, label);
    gRow.append(b);
  }
  box.append(gRow);

  box.append(el('div', { class: 'slbl', style: 'margin-top:12px' }, 'Was sollen wir daraus lernen?'));
  const ta = el('textarea', { class: 'autota', style: 'min-height:74px',
    placeholder: 'Im Klartext, wie du es einem Kollegen sagen würdest. Z. B.: „Holzbau-Referenz fehlt uns — wir brauchen Lauterbach als Referenzblatt, sonst fallen wir bei Holzbau-Verfahren immer durch."' });
  box.append(ta);

  const row = el('div', { style: 'display:flex;gap:9px;margin-top:16px;flex-wrap:wrap' });
  row.append(el('button', { class: 'btn lime', onclick: async () => {
    const r = await mut('vgv_aussortieren', { todo_id: t.id, ausgang,
      gruende: Array.from(gewaehlt), notiz: ta.value.trim() || null });
    if (r && r.fehler) return;
    zu(); if (danach) await danach(); await ladeBoard();
  } }, 'Aussortieren'));
  row.append(el('button', { class: 'btn ghost', onclick: zu }, 'Abbrechen'));
  box.append(row);
  ov.append(box); root.append(ov);
  setTimeout(() => ta.focus());
}

// ---------- Analyse neu bewerten (Marcels Auftrag 16.09., Migration 150) ----------
// Eine VgV-Analyse ist eine Momentaufnahme. Antworten auf Bieterfragen, ein Nachtrag zu den
// Vergabeunterlagen oder eine gekippte Referenzlage machen sie ungueltig -- die Erst-Empfehlung
// steht aber weiter unveraendert an der Karte. Marcels Behelf war: Datei an die Karte ziehen und
// frei formuliert um eine neue Analyse bitten. Der Knopf nimmt das Formulieren ab und gibt dem
// Agenten mit, WAS sich geaendert hat und WELCHE Einschaetzung er ersetzt.
const NEUBEWERTUNG_GRUENDE = [
  ['Neue Bieterfragen oder Antworten', 'Neue Bieterfragen/Antworten'],
  ['Unterlagen geaendert oder nachgereicht', 'Unterlagen geändert'],
  ['Frist oder Termine geaendert', 'Frist/Termine geändert'],
  ['Referenzlage geaendert', 'Referenzlage geändert'],
  ['Konstellation geaendert (GHIW/AIP/ARGE)', 'Konstellation geändert'],
  ['Interne Neubewertung', 'Interne Neubewertung'],
];

// Anhaenge, die seit der letzten Bewertung dazugekommen sind. Anker ist die letzte
// Neubewertung, sonst der juengste Analyse-Anhang. Rein zur ANZEIGE -- die verbindliche
// Liste stellt die RPC selbst zusammen, damit beide nicht auseinanderlaufen koennen.
function neueDateienSeitBewertung(d) {
  const anh = (d.anhaenge || []).filter((a) => a.von !== 'agent' && a.am);
  if (!anh.length) return [];
  const anker = d.vgv?.neubewertung?.am
    || (d.anhaenge || []).filter((a) => /^VGV[_ ]?Analyse/i.test(a.name || '')).map((a) => a.am).sort().pop();
  if (!anker) return [];
  return anh.filter((a) => a.am > anker);
}

function neuBewertenDialog(d, danach) {
  const root = document.getElementById('ctx-root'); root.innerHTML = '';
  const zu = () => { root.innerHTML = ''; };
  const ov = el('div', { class: 'overlay', style: 'justify-content:center;align-items:center', onclick: (e) => { if (e.target === ov) zu(); } });
  const box = el('div', { class: 'modalbox' });
  box.append(el('div', { style: 'font-size:15px;font-weight:700;margin-bottom:2px' }, 'Analyse neu bewerten'));
  box.append(el('div', { style: 'font-size:12px;color:#75756E;margin-bottom:12px;line-height:1.5' },
    'Der Agent fährt die VgV-Analyse noch einmal — mit den Unterlagen, die jetzt im Verfahrensordner liegen. '
    + 'Die bisherige Analyse bleibt im Ordner stehen; die neue sagt dir ausdrücklich, was sich gegenüber der '
    + 'letzten Bewertung ändert und was gleich bleibt.'));

  const neue = neueDateienSeitBewertung(d);
  box.append(el('div', { class: 'slbl' }, 'Neu an der Karte seit der letzten Bewertung'));
  box.append(neue.length
    ? el('div', { style: 'font-size:12.5px;line-height:1.6;margin:2px 0 4px' },
        ...neue.map((a) => el('div', {}, ico('clip'), a.name)))
    : el('div', { style: 'font-size:12.5px;color:#8A8A83;margin:2px 0 4px;line-height:1.5' },
        'Nichts — der Agent schaut trotzdem in „4-Bieterfragen" und „1-Unterlagen_Download" nach Nachträgen. '
        + 'Wenn du eine Datei hast, zieh sie besser vorher auf die Karte.'));

  box.append(el('div', { class: 'slbl', style: 'margin-top:12px' }, 'Was hat sich geändert? (mehrere möglich)'));
  const gewaehlt = new Set();
  const gRow = el('div', { style: 'display:flex;gap:7px;flex-wrap:wrap;margin:6px 0 4px' });
  for (const [wert, label] of NEUBEWERTUNG_GRUENDE) {
    const b = el('button', { class: 'lernchip', onclick: () => {
      if (gewaehlt.has(wert)) gewaehlt.delete(wert); else gewaehlt.add(wert);
      b.classList.toggle('an', gewaehlt.has(wert));
    } }, label);
    gRow.append(b);
  }
  box.append(gRow);

  box.append(el('div', { class: 'slbl', style: 'margin-top:12px' }, 'Was genau soll er berücksichtigen?'));
  const ta = el('textarea', { class: 'autota', style: 'min-height:74px',
    placeholder: 'Im Klartext. Z. B.: „Antwort auf Bieterfrage 7 — die Turnhalle ist doch kein eigenes Los, damit fällt unsere Los-Rechnung in der Analyse weg."' });
  box.append(ta);

  const hinweis = el('div', { style: 'font-size:11.5px;color:#8A8A83;margin-top:10px;line-height:1.5' },
    'Der Lauf dauert so lange wie die Erst-Analyse. Anlass und Datum stehen danach als Kommentar an der Karte.');
  box.append(hinweis);

  const row = el('div', { style: 'display:flex;gap:9px;margin-top:16px;flex-wrap:wrap' });
  const los = el('button', { class: 'btn', onclick: async () => {
    los.disabled = true; los.textContent = 'Wird eingereiht…';
    const r = await restRpc('assistant_vgv_neu_bewerten', {
      p_todo_id: d.id, p_gruende: Array.from(gewaehlt), p_notiz: ta.value.trim() || null,
    }).catch(() => ({ fehler: 'Netzwerkfehler — der Lauf wurde nicht eingereiht.' }));
    if (r && r.fehler) { uiHinweis(r.fehler); los.disabled = false; los.textContent = 'Neu bewerten'; return; }
    zu(); uiHinweis('Neubewertung eingereiht — der Agent meldet sich an der Karte.');
    if (danach) await danach();
    await ladeBoard();
  } }, 'Neu bewerten');
  row.append(los, el('button', { class: 'btn ghost', onclick: zu }, 'Abbrechen'));
  box.append(row);
  ov.append(box); root.append(ov);
  setTimeout(() => ta.focus());
}

function spalteAutomatikDialog(sp) {
  // "Spalte programmieren": Auftrag + Quellen + Ziel. Loest NUR bei Hand-Moves aus
  // (Entscheidung Marcel 24.07.); Agenten-Moves koennen keine Automatik starten.
  const root = document.getElementById('drawer-root'); root.innerHTML = '';
  const a = sp.automatik || {};
  const zu = () => { root.innerHTML = ''; };
  const ov = el('div', { class: 'overlay', style: 'justify-content:center;align-items:center', onclick: (e) => { if (e.target === ov) zu(); } });
  const box = el('div', { class: 'modalbox' });
  box.append(el('div', { style: 'font-size:15px;font-weight:700;margin-bottom:2px' }, 'Spalte automatisieren — „' + sp.name + '“'));
  box.append(el('div', { style: 'font-size:12px;color:#75756E;margin-bottom:12px' }, 'Jede Karte, die du von Hand in diese Spalte ziehst, verarbeitet der Agent mit diesem Auftrag. Das Ergebnis landet an der Karte.'));
  box.append(el('div', { class: 'slbl' }, 'Auftrag'));
  const ta = el('textarea', { class: 'autota', placeholder: 'Was soll mit jeder Karte passieren? Z. B.: „Prüfe die Ausschreibung gegen unsere Referenzen und erstelle eine Ersteinschätzung."' });
  ta.value = a.auftrag || '';
  box.append(ta);
  box.append(el('div', { class: 'slbl', style: 'margin-top:12px' }, 'Quellen'));
  const QU = [['projekt', 'Projektdaten (Ordner + Wissen des Karten-Projekts)'], ['internet', 'Internet-Recherche'], ['arbeitsstand', 'Marcels Arbeitsstand']];
  // Neu angelegte Automatik in einem Projekt-Board: Projektdaten sind der Normalfall -> vorangekreuzt.
  const vorQuellen = a.auftrag ? (a.quellen || []) : (S.active?.typ === 'projekt' ? ['projekt'] : []);
  const checks = {};
  for (const [k, label] of QU) {
    const cb = el('input', { type: 'checkbox', ...(vorQuellen.includes(k) ? { checked: '' } : {}) });
    checks[k] = cb;
    box.append(el('label', { style: 'display:flex;gap:8px;align-items:center;font-size:13px;margin:4px 0;cursor:pointer' }, cb, label));
  }
  box.append(el('div', { class: 'slbl', style: 'margin-top:12px' }, 'Wenn der Agent fertig ist'));
  const sel = el('select', { class: 'autosel' });
  sel.append(el('option', { value: '' }, 'Karte bleibt in dieser Spalte'));
  for (const s2 of (S.board?.spalten || [])) {
    if (s2.id === sp.id || s2.ist_erledigt || s2.ist_agent) continue;
    const o = el('option', { value: s2.id }, 'Karte wandert nach „' + s2.name + '“');
    if (a.ziel_spalte_id === s2.id) o.selected = true;
    sel.append(o);
  }
  box.append(sel);
  box.append(el('div', { style: 'font-size:11.5px;color:#8A8A83;margin-top:8px' }, 'Braucht der Agent etwas von dir, wandert die Karte in die Rückfrage-Spalte — antworten kannst du hier oder am Telefon. Nochmal ausführen: Karte kurz raus- und wieder reinziehen.'));
  const row = el('div', { style: 'display:flex;gap:9px;margin-top:16px;flex-wrap:wrap' });
  row.append(el('button', { class: 'btn lime', onclick: async () => {
    if (!ta.value.trim()) { uiHinweis('Bitte einen Auftrag eingeben — oder „Automatik entfernen".'); return; }
    const quellen = QU.map(([k]) => k).filter((k) => checks[k].checked);
    const r = await lotse('spalte_automatik', { spalte_id: sp.id, auftrag: ta.value.trim(), quellen, ziel_spalte_id: sel.value || null });
    if (r.fehler) { uiHinweis(r.fehler); return; }
    zu(); await ladeBoard();
  } }, 'Speichern'));
  if (a.auftrag) row.append(el('button', { class: 'btn warn', onclick: async () => {
    const r = await lotse('spalte_automatik', { spalte_id: sp.id, auftrag: null });
    if (r.fehler) { uiHinweis(r.fehler); return; }
    zu(); await ladeBoard();
  } }, 'Automatik entfernen'));
  row.append(el('button', { class: 'btn ghost', onclick: zu }, 'Abbrechen'));
  box.append(row);
  ov.append(box); root.append(ov);
}

// ---------- VgV-Dashboard (Marcels Auftrag 24.07.: Fristen-Grafik + Weitwinkel-Kandidaten) ----------
async function openVgvDashboard() {
  const root = document.getElementById('drawer-root'); root.innerHTML = '';
  const ov = el('div', { class: 'overlay', style: 'justify-content:center;align-items:center' });
  const box = el('div', { class: 'dashbox' }, el('div', { class: 'dleer' }, 'Lade Dashboard…'));
  ov.append(box); root.append(ov);
  ov.addEventListener('click', (e) => { if (e.target === ov) closeDrawer(); });
  const d = await lotse('vgv_dashboard').catch(() => ({ fehler: 'Netzwerkfehler' }));
  if (d.fehler) { box.innerHTML = ''; box.append(el('div', { class: 'dleer' }, d.fehler)); return; }
  // Wirft das Zeichnen, blieb bisher eine leere weisse Box ohne Schliessen-Knopf stehen
  // (Marcels "white screen" 07.09.). Jetzt: Meldung + Knopf statt Neuladen der Seite.
  try { renderVgvDashboard(box, d); }
  catch (e) {
    console.error('vgv_dashboard:', e);
    box.innerHTML = '';
    box.append(el('button', { class: 'dclose', onclick: closeDrawer }, '✕'),
      el('div', { class: 'dleer' }, 'Dashboard konnte nicht gezeichnet werden: ' + e.message));
  }
}

// ---------- Legenden: was die Farbe und was die Zahl bedeutet ----------
// Beides stand bisher nirgends. Wer das Dashboard zum ersten Mal sieht, soll die Ampel
// und die Punktzahl lesen koennen, ohne jemanden zu fragen (Marcels Auftrag 26.08.).
function ampelLegende() {
  const stufe = (k, txt) => el('span', { class: 'lgi' },
    el('span', { class: 'adot', style: `background:${AMPEL[k].dot}` }), txt);
  return el('div', { class: 'dlegende' },
    el('span', { class: 'lgt' }, 'Dringlichkeit bis zur Abgabe'),
    stufe('rot', '7 Tage oder weniger'),
    stufe('orange', '8 bis 14 Tage'),
    stufe('gruen', 'mehr als 14 Tage'),
    el('span', { class: 'lgn' }, 'Abgelaufene Fristen zeigt diese Ansicht nicht mehr.'));
}

// Erklaerungen auf Abruf statt Dauerpraesenz (Marcel 31.08.): ein kleines rundes
// Info-Zeichen im Kopf; Ampel- und Punkte-Legende erscheinen erst auf Klick.
function infoKnopf() {
  const halter = el('span', { class: 'dinfoH' });
  const pop = el('div', { class: 'dpop', style: 'display:none' }, ampelLegende(), punkteLegende());
  const btn = el('button', { class: 'dinfoBtn', title: 'Was Farben und Punktzahl bedeuten', onclick: (e) => {
    e.stopPropagation();
    pop.style.display = pop.style.display === 'none' ? 'block' : 'none';
  } }, 'i');
  halter.append(btn, pop);
  return halter;
}

// Punktzahl des Radars, 0-100. Die Stufen sind Lesehilfe, nicht Entscheidung.
function punkteStufe(n) {
  if (n == null) return { cls: 'leer', wort: 'keine Wertung' };
  if (n >= 70) return { cls: 'hoch', wort: 'passt gut' };
  if (n >= 50) return { cls: 'mittel', wort: 'grenzwertig' };
  return { cls: 'niedrig', wort: 'passt eher nicht' };
}
function punkteChip(n) {
  const st = punkteStufe(n);
  return el('span', { class: 'kscore ' + st.cls,
    title: n == null ? 'Der Radar hat sich keine Zahl zugetraut.'
      : `${n} von 100 — ${st.wort}. Gewichtet werden Referenzstaerke im Gebaeudetyp, Entfernung zu Donaustauf/Bogen, Auftraggeber-Typ und Konkurrenzlage.` },
    el('span', { class: 'kn' }, n == null ? '–' : String(n)),
    el('span', { class: 'ke' }, n == null ? '' : 'Pkt'));
}
function punkteLegende() {
  const b = el('div', { class: 'dinfo' });
  b.append(el('div', { class: 'dinfot' }, 'Was die Punktzahl sagt'));
  b.append(el('div', { class: 'dinfox' },
    'Der Radar gibt jedem Fund 0 bis 100 Punkte dafür, wie gut das Verfahren zu uns passt. ',
    'Gewichtet werden vier Dinge: Referenzstärke im Gebäudetyp, Entfernung zu Donaustauf und Bogen, ',
    'Art des Auftraggebers und die Konkurrenzlage aus dem Konkurrenz-Index. ',
    'Die Zahl sortiert die Liste — sie entscheidet nichts. Ein „–" heißt, der Radar hat sich keine Wertung zugetraut.'));
  const sk = el('div', { class: 'dskala' });
  for (const [n, txt] of [[70, 'ab 70 — genauer hinsehen'], [50, '50 bis 69 — grenzwertig, Begründung lesen'], [30, 'unter 50 — nur mit gutem Grund']]) {
    const st = punkteStufe(n);
    sk.append(el('span', { class: 'lgi' }, el('span', { class: 'kscore klein ' + st.cls }, n >= 70 ? '70+' : n >= 50 ? '50+' : '<50'), txt));
  }
  b.append(sk);
  return b;
}
// Listenkopf mit Zaehlpille — die nackte Klammerzahl ging im Fliesstext unter.
function listenKopf(titel, n) {
  return el('div', { class: 'slbl mitzahl' }, titel, el('span', { class: 'zpill' }, String(n)));
}

function dashLane(titel, eintraege, leerText) {
  const TAGE = 49;
  const lane = el('div', { class: 'dlane' });
  lane.append(el('div', { class: 'slbl' }, titel));
  if (!eintraege.length) { lane.append(el('div', { class: 'dleer' }, leerText)); return lane; }
  const kopfTrack = el('div', { class: 'dtrack kopf' });
  for (let w = 0; w <= 7; w++) {
    const dt = new Date(); dt.setDate(dt.getDate() + w * 7);
    kopfTrack.append(el('span', { class: 'dtick', style: `left:${(w * 7 / TAGE) * 100}%` },
      dt.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })));
  }
  lane.append(el('div', { class: 'drow' }, el('div', { class: 'dlbl' }, ''), kopfTrack));
  const sortiert = [...eintraege].sort((a, b2) => new Date(String(a.datum).replace(' ', 'T')) - new Date(String(b2.datum).replace(' ', 'T')));
  for (const e2 of sortiert) {
    const rest = vgvRest(e2.datum);
    if (!rest) continue;
    const pos = Math.max(0.5, Math.min(100, (rest.tage / TAGE) * 100));
    const cls = rest.tage < 0 ? 'vorbei' : rest.tage <= 7 ? 'rot' : rest.tage <= 14 ? 'knapp' : '';
    const lbl = el('div', { class: 'dlbl' }, el('b', {}, e2.name.slice(0, 44)),
      e2.sub ? el('span', { class: 'dsub' }, e2.sub) : '');
    const track = el('div', { class: 'dtrack' },
      el('div', { class: 'dbar ' + cls, style: `width:${pos}%` }),
      el('span', { class: 'ddot ' + cls, style: `left:${pos}%` }),
      el('span', { class: 'dend ' + cls, style: pos > 62 ? `right:${100 - pos}%;transform:translateX(0)` : `left:${pos}%` },
        rest.tage < 0 ? `${String(e2.datum).slice(8, 10)}.${String(e2.datum).slice(5, 7)}. vorbei`
          : rest.tage === 0 ? 'HEUTE' : `${new Date(String(e2.datum).replace(' ', 'T')).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} · ${rest.tage} Tg`));
    lane.append(el('div', { class: 'drow' }, lbl, track));
  }
  return lane;
}

// Umschalter-Merker (Marcels Auftrag 27.07.): das Dashboard zeigt entweder die laufenden
// Verfahren oder die Empfehlungen — beides zusammen war zu voll. Trennlinie: eine Karte in
// der Spalte "Neu" ist ein Vorschlag, ab der zweiten Spalte ist sie ein laufendes Verfahren.
let dashTab = 'laufend';

// ---------- Ansicht 3: der ganze Markt (Marcels Auftrag 31.08.) ----------
// Nicht mehr nur die vorgefilterte Empfehlungsliste: alle Bekanntmachungen aus dem
// taeglichen Vollabzug (Tabelle ausschreibungen, ~90 Tage), durchsuchbar nach Namen,
// mit Standardfiltern wie bei competitionline und MEHREREN speicherbaren Filtern.
// Die Daten kommen direkt ueber PostgREST (Such-RPC + Filter-Tabelle, Migration 129) —
// der Lotse bleibt aussen vor, damit kein Edge-Deploy noetig ist.
let marktZ = { krit: null, aktiv: null, liste: null, ansicht: '' };
const MARKT_CPV = [['', 'Alle Bereiche'], ['71', 'Planungsleistungen · CPV 71'], ['712', 'Architekturleistungen · CPV 712'],
  ['7122', 'Objektplanung Gebäude / Freianlagen · CPV 7122'], ['713', 'Ingenieurleistungen · CPV 713'],
  ['714', 'Stadtplanung / Landschaft · CPV 714'], ['45', 'Bauleistungen · CPV 45']];
const MARKT_LAENDER = [['', 'Ganz Deutschland'], ['DE2', 'Bayern'], ['DE1', 'Baden-Württemberg'],
  ['DED', 'Sachsen'], ['DEG', 'Thüringen'], ['DE7', 'Hessen'], ['DE3', 'Berlin'], ['DE4', 'Brandenburg'],
  ['DE5', 'Bremen'], ['DE6', 'Hamburg'], ['DE8', 'Mecklenburg-Vorpommern'], ['DE9', 'Niedersachsen'],
  ['DEA', 'Nordrhein-Westfalen'], ['DEB', 'Rheinland-Pfalz'], ['DEC', 'Saarland'],
  ['DEE', 'Sachsen-Anhalt'], ['DEF', 'Schleswig-Holstein']];
const MARKT_ART = [['ContractNotice', 'Auftragsbekanntmachungen (laufend)'], ['ContractAwardNotice', 'Zuschlag erteilt'], ['', 'Alle Bekanntmachungen']];
// Umkreis in den Ringen des Buero-Geomodells (Donaustauf/Bogen, siehe geo_filter.py).
const MARKT_KM = [['', 'Ganz Deutschland'], ['50', 'bis 50 km'], ['100', 'bis 100 km'], ['150', 'bis 150 km'], ['200', 'bis 200 km']];
// Leistungsbilder nach HOAI 2021 (Marcel 07.09.); die Werte sind Praefixe auf die aus dem
// CPV abgeleitete Leistungsart (Migration 137) — "Objektplanung" fasst Teil 3 zusammen.
const MARKT_LEIST = [['', 'Alle Leistungsbilder'],
  ['Objektplanung', 'Objektplanung gesamt · Teil 3 HOAI'],
  ['Objektplanung Gebäude', 'Gebäude und Innenräume · § 34'],
  ['Objektplanung Freianlagen', 'Freianlagen · § 39'],
  ['Objektplanung Ingenieurbauwerke', 'Ingenieurbauwerke / Verkehrsanlagen · §§ 43, 47'],
  ['Tragwerksplanung', 'Tragwerksplanung · § 51'],
  ['Technische Ausrüstung', 'Technische Ausrüstung · § 55'],
  ['Flächenplanung', 'Flächenplanung / Bauleitplanung · §§ 18 ff.'],
  ['Objektüberwachung', 'Objektüberwachung · LPH 8'],
  ['Projektsteuerung', 'Projektsteuerung · AHO (außerhalb HOAI)'],
  ['Architektur- und Ingenieurleistungen', 'Leistungsbild nicht bestimmt (Sammel-CPV)'],
  ['Bauleistungen', 'Bauleistungen · VOB (keine Planung)']];
// Leistungsphasen § 34 HOAI — fuer Chip-Beschriftung und Tooltip.
const LPH_NAMEN = { 1: 'Grundlagenermittlung', 2: 'Vorplanung', 3: 'Entwurfsplanung', 4: 'Genehmigungsplanung',
  5: 'Ausführungsplanung', 6: 'Vorbereitung der Vergabe', 7: 'Mitwirkung bei der Vergabe',
  8: 'Objektüberwachung', 9: 'Objektbetreuung' };
function lphText(lph) {
  const m = String(lph || '').match(/^(\d)(?:-(\d))?$/);
  if (!m) return { kurz: 'LPH ' + lph, lang: '' };
  if (!m[2] || m[1] === m[2]) return { kurz: `LPH ${m[1]} · ${LPH_NAMEN[m[1]] || ''}`, lang: '' };
  const von = +m[1], bis = +m[2];
  const namen = []; for (let i = von; i <= bis; i++) namen.push(`${i} ${LPH_NAMEN[i] || ''}`);
  return { kurz: `LPH ${von}–${bis} · ${LPH_NAMEN[von]} bis ${LPH_NAMEN[bis]}`, lang: namen.join(' · ') };
}
// Radar-Regel: unter 10 Tagen ist ein VgV-Teilnahmeantrag nicht mehr seriös zu bauen.
const MARKT_TAGE = [['', 'Restzeit egal'], ['10', 'noch ≥ 10 Tage'], ['21', 'noch ≥ 21 Tage'], ['30', 'noch ≥ 30 Tage']];

// Verfahrensmodell als auswählbare Ansicht (Marcels Auftrag 22.09.: GP/GÜ/TÜ): Nur diese
// drei Vertragsmodelle kann das Büro führen. Ableiten lässt sich das heute nur als
// Schlagwort-Treffer über Titel, Verfahrensart und Beschreibung — GÜ/TÜ tauchen fast nur
// in Bau-Ausschreibungen (CPV 45) auf, nicht in der Planungssuche; die verlässliche
// Kennzeichnung klärt die Rücksprache (Daniela, Joachim, Julian). Bis dahin filtert die
// Ansicht rein sichtseitig über die geladenen Treffer, ohne den gespeicherten Filter zu
// verändern.
const MARKT_MODELL = [['', 'Alle Verfahren'], ['GP', 'nur Generalplaner'], ['GÜ', 'nur Generalübernehmer'], ['TÜ', 'nur Totalübernehmer']];
function verfahrensmodell(z) {
  // Weitwinkel-Kandidaten tragen `begruendung` statt `beschreibung` -- ohne sie fehlten
  // drei von neun GP-Treffern (gemessen 22.09. an den 69 offenen Kandidaten).
  const s = ((z.titel || '') + ' ' + (z.verfahrensart || '') + ' ' + (z.beschreibung || '') + ' ' + (z.begruendung || '')).toLowerCase();
  if (/totalübernehm|totalübernahme|totalunternehm/.test(s)) return 'TÜ';
  if (/generalübernehm|generalübernahme/.test(s)) return 'GÜ';
  if (/generalplan/.test(s)) return 'GP';
  return null;
}

// Beide Direktwege an PostgREST erneuern bei 401 einmal den Token (wie lotse) — vorher
// lief die Ausschreibungs-Ansicht nach Ablauf des Tokens (~1 h) nur noch auf Fehler
// und half sich mit "einmal neu laden" (Marcels Befund 07.09.).
async function restRpc(fn, body, retried = false) {
  const r = await fetch(`${SUPA}/rest/v1/rpc/${fn}`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + (S.session?.access_token || '') },
    body: JSON.stringify(body) });
  if (r.status === 401 && !retried && await authRefresh()) return restRpc(fn, body, true);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function restFilter(methode, zusatz = '', body = null, retried = false) {
  const r = await fetch(`${SUPA}/rest/v1/ausschreibungs_filter${zusatz}`, { method: methode,
    headers: { 'Content-Type': 'application/json', apikey: ANON,
      Authorization: 'Bearer ' + (S.session?.access_token || ''), Prefer: 'return=representation' },
    body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && !retried && await authRefresh()) return restFilter(methode, zusatz, body, true);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.status === 204 ? null : r.json();
}

function marktZeile(z) {
  const zeile = el('div', { class: 'kand2' });
  const rest = vgvRest(z.frist);
  const kopf = el('div', { class: 'krow' }, el('span', { class: 'kt2', title: z.titel }, z.titel || '(ohne Titel)'));
  if (z.art === 'ContractAwardNotice') kopf.append(el('span', { class: 'vtag', style: 'background:#ECECE8;color:#75756E' }, 'ZUSCHLAG ERTEILT'));
  const modell = verfahrensmodell(z);
  if (modell) kopf.append(el('span', { class: 'vtag', style: 'background:#E7EEF7;color:#2C4B6E' }, modell));
  if (rest && rest.tage >= 0) kopf.append(ampelChip(rest, 'vtag'));
  // Go/No-Go direkt aus der Suche (Marcel 31.08.): Go legt die Karte an und startet die
  // Aufnahme sofort — dieselbe Mechanik wie beim Weitwinkel-Kandidaten.
  if (z.entscheidung === 'go') {
    kopf.append(el('span', { class: 'vtag', style: 'background:#E8F5C4;color:#3C5D1E' }, '✓ auf dem Board'));
  } else if (z.art !== 'ContractAwardNotice') {
    const entscheide = async (was, ev) => {
      ev.stopPropagation();
      const r = await restRpc('assistant_ausschreibung_entscheiden',
        { p_kennung: z.kennung, p_entscheidung: was }).catch(() => ({ fehler: 'Netzwerkfehler' }));
      if (r.fehler) { uiHinweis(r.fehler); return; }
      zeile.replaceWith(el('div', { class: 'kandhin' + (was === 'go' ? ' go' : '') },
        (was === 'go' ? '✓ GO — ' : '✕ No-Go — ') + (r.hinweis || '')));
      if (was === 'go') await ladeBoard();
    };
    kopf.append(
      el('button', { class: 'kbtn go', title: 'Go — Karte in „Neu", Aufnahme startet automatisch', onclick: (ev) => entscheide('go', ev) }, '✓ Go'),
      el('button', { class: 'kbtn nogo', title: 'No-Go — verschwindet aus der Trefferliste', onclick: (ev) => entscheide('nogo', ev) }, '✕'));
  }
  zeile.append(kopf);
  // Die Zeile zeigt, was die Entscheidung traegt (Marcels Ansage 31.08.): Leistungsart,
  // Leistungsphasen, Entfernung und verbleibende Zeit — nicht Vergabestelle/Verfahrensart.
  // Ort und Auftraggeber stehen im aufgeklappten Teil, sie entscheiden nichts beim Ueberfliegen.
  const merkmale = el('div', { class: 'mmerk' });
  const merk = (txt, kl) => { const s = el('span', { class: 'mm' + (kl ? ' ' + kl : '') }, txt); merkmale.append(s); return s; };
  if (z.leistung) merk(z.leistung, 'stark');
  if (z.lph) { const t = lphText(z.lph); const s = merk(t.kurz, ''); if (t.lang && s) s.title = t.lang; }
  else merk('Leistungsphasen nicht genannt', 'blass');
  merk(z.km != null ? Math.round(z.km) + ' km ab ' + z.standort : (z.ort || 'Ort unbekannt'), z.km == null ? 'blass' : '');
  if (rest && rest.tage >= 0) merk(rest.tage === 0 ? 'Abgabe heute' : 'noch ' + rest.tage + ' Tage bis Abgabe');
  else if (z.frist) merk('Frist ' + String(z.frist).slice(8, 10) + '.' + String(z.frist).slice(5, 7) + '. vorbei', 'blass');
  else merk('veröffentlicht ' + String(z.pub_datum).slice(8, 10) + '.' + String(z.pub_datum).slice(5, 7) + '.', 'blass');
  zeile.append(merkmale);
  const det = el('div', { class: 'kdet', style: 'display:none' });
  const wer = [z.vergabestelle, [z.plz, z.ort].filter(Boolean).join(' '), z.verfahrensart].filter(Boolean).join(' · ');
  if (wer) det.append(el('div', { class: 'kref' }, wer));
  if (z.beschreibung) det.append(el('div', { class: 'kbeg' }, z.beschreibung));
  const links = el('div', { class: 'vpfad' });
  if (z.ted_nr) links.append(el('a', { href: 'https://ted.europa.eu/de/notice/-/detail/' + z.ted_nr, target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() }, 'TED ' + z.ted_nr), ' · ');
  const doku = z.links?.dokumente?.[0];
  if (doku) links.append(el('a', { href: doku, target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() }, 'Unterlagen/Portal'));
  if (links.childNodes.length) det.append(links);
  if (det.childNodes.length) {
    zeile.append(det);
    zeile.addEventListener('click', () => { det.style.display = det.style.display === 'none' ? 'block' : 'none'; });
  } else { zeile.style.cursor = 'default'; }
  return zeile;
}

async function renderDashMarkt(wrap) {
  if (!marktZ.liste) {
    try { marktZ.liste = await restFilter('GET', '?select=*&order=position,created_at'); }
    catch { marktZ.liste = []; }
    if (!marktZ.krit) {
      const f0 = marktZ.liste[0];
      marktZ.aktiv = f0 ? f0.id : null;
      marktZ.krit = f0 ? { ...f0.kriterien } : { text: '', cpv: '712', land: '', offen: true, art: 'ContractNotice' };
    }
  }
  if (!wrap.isConnected) return;
  wrap.innerHTML = '';
  const k = marktZ.krit;

  // Zeile 1: gespeicherte Filter — die heutige Voreinstellung heisst schlicht "Filter 1".
  const chips = el('div', { class: 'mchips' });
  for (const f of marktZ.liste) {
    const c = el('button', { class: 'mchip' + (f.id === marktZ.aktiv ? ' an' : ''), onclick: () => {
      marktZ.aktiv = f.id; marktZ.krit = { ...f.kriterien }; renderDashMarkt(wrap);
    } }, f.name);
    if (f.id === marktZ.aktiv && marktZ.liste.length > 1) {
      c.append(el('span', { class: 'mx', title: 'Filter löschen', onclick: async (ev) => {
        ev.stopPropagation();
        if (!await uiFrage(`Filter "${f.name}" löschen?`)) return;
        await restFilter('DELETE', `?id=eq.${f.id}`).catch(() => {});
        marktZ.liste = null; marktZ.aktiv = null; marktZ.krit = null; renderDashMarkt(wrap);
      } }, '×'));
    }
    chips.append(c);
  }
  chips.append(el('button', { class: 'mchip neu', onclick: async () => {
    const name = ((await uiEingabe('Name des neuen Filters:', `Filter ${marktZ.liste.length + 1}`)) || '').trim();
    if (!name) return;
    const neu = await restFilter('POST', '', [{ name, kriterien: k, position: marktZ.liste.length + 1 }]).catch(() => null);
    marktZ.liste = null; if (neu && neu[0]) marktZ.aktiv = neu[0].id;
    renderDashMarkt(wrap);
  } }, '+ Neuer Filter'));
  const aktiv = marktZ.liste.find((f) => f.id === marktZ.aktiv);
  if (aktiv && JSON.stringify(aktiv.kriterien) !== JSON.stringify(k)) {
    chips.append(el('button', { class: 'mchip sich', onclick: async () => {
      await restFilter('PATCH', `?id=eq.${marktZ.aktiv}`, { kriterien: k }).catch(() => {});
      marktZ.liste = null; renderDashMarkt(wrap);
    } }, `✓ In „${aktiv.name}" speichern`));
  }
  wrap.append(chips);

  // Zeile 2: Standardfilter wie auf den grossen Plattformen.
  const sel = (optionen, wert, setz) => {
    const s = el('select', { class: 'msel', onchange: (e) => { setz(e.target.value); sucheJetzt(); } });
    for (const [v, txt] of optionen) s.append(el('option', { value: v, ...(v === (wert || '') ? { selected: true } : {}) }, txt));
    return s;
  };
  const suchfeld = el('input', { class: 'minput', type: 'search', placeholder: 'Suche nach Projektname, Ort, Vergabestelle …', value: k.text || '' });
  suchfeld.addEventListener('keydown', (e) => { if (e.key === 'Enter') { k.text = suchfeld.value.trim(); sucheJetzt(); } });
  wrap.append(el('div', { class: 'mfilter' },
    suchfeld,
    sel(MARKT_LEIST, k.leistung, (v) => { k.leistung = v; }),
    sel(MARKT_KM, k.km_max, (v) => { k.km_max = v; }),
    sel(MARKT_TAGE, k.tage_min, (v) => { k.tage_min = v; }),
    sel(MARKT_CPV, k.cpv, (v) => { k.cpv = v; }),
    sel(MARKT_LAENDER, k.land, (v) => { k.land = v; }),
    sel(MARKT_ART, k.art ?? 'ContractNotice', (v) => { k.art = v; }),
    el('label', { class: 'mtog' }, el('input', { type: 'checkbox', ...(k.offen ? { checked: true } : {}), onchange: (e) => { k.offen = e.target.checked; sucheJetzt(); } }), 'nur offene Fristen'),
    el('button', { class: 'kbtn go', onclick: () => { k.text = suchfeld.value.trim(); sucheJetzt(); } }, 'Suchen')));

  const stat = el('div', { class: 'mstat' }, 'Suche läuft …');
  // Eigener Scroll-Bereich: ohne ihn lief die Liste unten aus dem Fenster (Marcels Befund).
  const liste = el('div', { class: 'klist mliste' });
  wrap.append(stat, liste);

  async function sucheJetzt() {
    stat.textContent = 'Suche läuft …'; liste.innerHTML = '';
    let d;
    try { d = await restRpc('assistant_ausschreibungen_suche', { p: k }); }
    catch (e) { stat.textContent = 'Suche fehlgeschlagen (' + e.message + ') — einmal neu laden hilft meist.'; return; }
    if (!liste.isConnected) return;
    if (d.fehler) { stat.textContent = d.fehler; return; }
    const zeilen = d.zeilen;
    stat.textContent = `${d.treffer} Treffer`
      + (d.treffer > d.zeilen.length ? ` — die ersten ${d.zeilen.length} angezeigt, Filter enger stellen` : '')
      + (d.nogo_versteckt ? ` · ${d.nogo_versteckt} als No-Go ausgeblendet` : '')
      ;
    for (const z of zeilen) liste.append(marktZeile(z));
  }
  sucheJetzt();
}

function dashKpi(wert, lbl, sub, cls = '') {
  return el('div', { class: 'kpi ' + cls },
    el('div', { class: 'w' }, String(wert)), el('div', { class: 'l' }, lbl),
    sub ? el('div', { class: 's' }, sub) : '');
}

function dashNaechste(eintraege) {
  return eintraege.map((x) => vgvRest(x.datum) ? { ...x, rest: vgvRest(x.datum) } : null)
    .filter((x) => x && x.rest.tage >= 0).sort((a, b2) => a.rest.tage - b2.rest.tage)[0];
}

// Eine Verfahrenszeile (laufendes Verfahren bzw. Board-Vorschlag), aufklappbar wie die Kandidaten.
function verfahrenZeile(k) {
  const v = k.vgv || {};
  const erl = k.status === 'erledigt';
  const zeile = el('div', { class: 'kand2' + (erl ? ' erl' : '') });
  const datum = v.termin_phase2 || v.frist;
  const rest = vgvRest(datum);
  const kopf = el('div', { class: 'krow' }, el('span', { class: 'kt2', title: k.titel }, k.titel));
  if (v.empfehlung) {
    const f = v.empfehlung === 'BEWERBEN' ? { bg: '#E8F5C4', fg: '#3C5D1E' }
      : v.empfehlung === 'PRUEFEN' ? { bg: '#FBEFDA', fg: '#8A5606' } : { bg: '#ECECE8', fg: '#75756E' };
    kopf.append(el('span', { class: 'vtag', style: `background:${f.bg};color:${f.fg}` }, v.empfehlung));
  }
  // Nur noch offene Termine bekommen einen Chip: bei einem abgegebenen Antrag ist die
  // vergangene Phase-1-Frist kein Warnsignal, sondern der Normalfall.
  if (rest && rest.tage >= 0 && !erl) {
    kopf.append(ampelChip(rest, 'vtag'));
  }
  if (k.agent_status === 'laeuft') kopf.append(el('span', { class: 'vtag', style: 'background:#E8F5C4;color:#3C5D1E' }, 'Agent läuft'));
  zeile.append(kopf);
  zeile.append(el('div', { class: 'vm2' }, [
    v.ort, v.auftraggeber,
    v.frist ? 'Abgabe ' + String(v.frist).slice(8, 10) + '.' + String(v.frist).slice(5, 7) + '.' : null,
    v.termin_phase2 ? 'Phase 2 ' + String(v.termin_phase2).slice(8, 10) + '.' + String(v.termin_phase2).slice(5, 7) + '.' : null,
    v.konstellation ? String(v.konstellation).toUpperCase() : null,
  ].filter(Boolean).join(' · ')));
  const det = el('div', { class: 'kdet vdet', style: 'display:none' });
  if (v.stand_text) det.append(el('div', { class: 'vst' }, v.stand_text));
  if (v.empfehlung_grund && !v.stand_text) det.append(el('div', { class: 'vst' }, v.empfehlung_grund));
  if (v.ordner || v.ordner_laufend) det.append(el('div', { class: 'vpfad' }, v.ordner_laufend || v.ordner));
  if (v.beleg) det.append(el('div', { class: 'vpfad' }, 'Beleg: ' + v.beleg));
  if (det.childNodes.length) {
    zeile.append(det);
    zeile.addEventListener('click', () => { det.style.display = det.style.display === 'none' ? 'block' : 'none'; });
  } else { zeile.style.cursor = 'default'; }
  return zeile;
}

// Ansicht 1: laufende Verfahren — Termine links, Stand je Spalte rechts.
function renderDashLaufend(grid, laufend, weg) {
  const offen = laufend.filter((k) => k.status !== 'erledigt');
  const p1 = offen.filter((k) => k.vgv.frist && (vgvRest(k.vgv.frist) || {}).tage >= 0).map((k) => ({
    name: k.titel, datum: k.vgv.frist,
    sub: [k.spalte, k.vgv.frist_bieterfragen ? 'Bieterfragen bis ' + String(k.vgv.frist_bieterfragen).slice(0, 10) : null].filter(Boolean).join(' · '),
  }));
  const p2 = offen.filter((k) => k.vgv.termin_phase2).map((k) => ({ name: k.titel, datum: k.vgv.termin_phase2, sub: k.spalte }));
  const naechste = dashNaechste(p1.concat(p2));
  // Die Spalte heisst seit Migration 119 "Abgabe"; alter Name bleibt als Rueckfall drin.
  const wartend = offen.filter((k) => ['Abgabe', 'Beworben'].includes(String(k.spalte))).length;
  const inP2 = offen.filter((k) => String(k.spalte).startsWith('Phase 2')).length;

  const links = el('div', { class: 'dcol' });
  links.append(el('div', { class: 'kpis' },
    dashKpi(naechste ? (naechste.rest.tage === 0 ? 'HEUTE' : naechste.rest.tage + ' Tg') : '—', 'Nächster Termin',
      naechste ? naechste.name.slice(0, 26) : 'kein Termin offen', naechste && naechste.rest.tage <= 7 ? 'warn' : ''),
    dashKpi(offen.length, 'Laufende Verfahren', 'auf dem Board'),
    dashKpi(wartend, 'Beworben', 'Rückmeldung offen'),
    dashKpi(inP2, 'In Phase 2', 'Präsentation / Angebot')));
  links.append(dashLane('Phase 1 — Abgabe Teilnahmeunterlagen', p1, 'Keine offene Abgabefrist.'));
  links.append(dashLane('Phase 2 — Präsentation', p2,
    'Noch keine Phase-2-Termine bekannt — sie erscheinen automatisch, sobald die VgV-Analyse sie aus den Unterlagen zieht.'));
  grid.append(links);

  const rechts = el('div', { class: 'dcol' });
  rechts.append(el('div', { class: 'slbl' }, `Stand je Verfahren (${laufend.length})`));
  if (!laufend.length) rechts.append(el('div', { class: 'dleer' }, 'Keine laufenden Verfahren auf dem Board.'));
  const liste = el('div', { class: 'klist' });
  let gruppe = null;
  for (const k of laufend) {
    if (k.spalte !== gruppe) {
      gruppe = k.spalte;
      const n = laufend.filter((x) => x.spalte === gruppe).length;
      liste.append(el('div', { class: 'vgrp' }, `${gruppe} · ${n}`));
    }
    liste.append(verfahrenZeile(k));
  }
  rechts.append(liste);
  // Stilles Wegfiltern liest sich wie "da ist nichts" — deshalb die Zaehlzeile.
  if (weg) rechts.append(el('div', { class: 'dnote' },
    `${weg} Verfahren ausgeblendet (erledigt oder Abgabefrist ohne Bewerbung abgelaufen) — auf dem Board stehen sie weiterhin.`));
  grid.append(rechts);
}

// Ansicht 2: Empfehlungen — frische Board-Karten links, Weitwinkel-Markt rechts.
function renderDashEmpfehlungen(grid, vorschlaege, kandidaten, d, abgelaufen) {
  const p1 = vorschlaege.filter((k) => k.vgv.frist).map((k) => ({
    name: k.titel, datum: k.vgv.frist,
    sub: [k.spalte, k.vgv.frist_bieterfragen ? 'Bieterfragen bis ' + String(k.vgv.frist_bieterfragen).slice(0, 10) : null].filter(Boolean).join(' · '),
  }));
  const naechste = dashNaechste(p1);

  const links = el('div', { class: 'dcol' });
  links.append(el('div', { class: 'kpis' },
    dashKpi(kandidaten.length, 'Kandidaten offen', 'warten auf Go / No-Go'),
    dashKpi(vorschlaege.length, 'Neu auf dem Board', 'aufgenommen, nicht entschieden'),
    dashKpi(naechste ? naechste.rest.tage + ' Tg' : '—', 'Nächste Abgabe',
      naechste ? naechste.name.slice(0, 26) : 'keine Frist offen', naechste && naechste.rest.tage <= 7 ? 'warn' : ''),
    dashKpi(`${(d.entschieden || {}).go || 0} / ${(d.entschieden || {}).nogo || 0}`, 'Go / No-Go', 'letzte 14 Tage')));
  links.append(listenKopf('Aufgenommen, noch nicht entschieden', vorschlaege.length));
  if (!vorschlaege.length) {
    links.append(el('div', { class: 'dleer' }, 'Nichts Neues in der ersten Spalte. Neue Funde legt der Radar dort automatisch ab.'));
  }
  const vliste = el('div', { class: 'klist' });
  for (const k of vorschlaege) vliste.append(verfahrenZeile(k));
  links.append(vliste);
  links.append(el('div', { style: 'height:18px' }));
  links.append(dashLane('Abgabefristen dieser Verfahren', p1, 'Keine Frist hinterlegt.'));
  grid.append(links);

  const rechts = el('div', { class: 'dcol' });
  const kopfR = listenKopf('Markt im größeren Radius — was noch passen würde', kandidaten.length);
  // Aktiv aktualisieren (Marcel 07.09.): reiht den Weitwinkel-Lauf sofort ein, fragt den
  // Stand alle 15 s ab und laedt das Dashboard neu, sobald der Lauf fertig ist.
  const stat = el('span', { class: 'scope', style: 'margin-left:auto' });
  const knopf = el('button', { class: 'kbtn', title: 'Weitwinkel-Suche jetzt starten (dauert etwa 5 Minuten)', onclick: async () => {
    knopf.disabled = true; stat.textContent = 'wird eingereiht …';
    let s;
    try { s = await restRpc('assistant_weitwinkel_anstossen', {}); }
    catch (e) { stat.textContent = 'Start fehlgeschlagen (' + e.message + ')'; knopf.disabled = false; return; }
    if (s.fehler) { stat.textContent = s.fehler; knopf.disabled = false; return; }
    const seit = Date.now();
    const pruefe = async () => {
      if (!stat.isConnected) return;
      let z; try { z = await restRpc('assistant_weitwinkel_stand', {}); } catch { z = {}; }
      const min = Math.round((Date.now() - seit) / 60000);
      if (z.status === 'done' && new Date(z.beendet).getTime() > seit) { stat.textContent = ''; openVgvDashboard(); return; }
      if (z.status === 'failed' && new Date(z.created_at || z.erstellt).getTime() > seit - 60000) { stat.textContent = 'Lauf fehlgeschlagen — ' + (z.ergebnis || ''); knopf.disabled = false; return; }
      stat.textContent = (z.status === 'running' ? 'Weitwinkel sucht …' : 'wartet auf den Runner …') + (min ? ` (${min} min)` : '');
      setTimeout(pruefe, 15000);
    };
    setTimeout(pruefe, 5000);
  } }, ico('refresh'), 'Aktualisieren');
  kopfR.append(stat, knopf);
  rechts.append(kopfR);
  if (!kandidaten.length) {
    rechts.append(el('div', { class: 'dleer' }, 'Keine offenen Kandidaten. Die Weitwinkel-Suche läuft täglich — alle Themengebiete mit Referenzlage, bis 250 km um Donaustauf und Bogen.'));
  }
  // Ansicht nach Verfahrensmodell (22.09., Marcels Ansage: das gehört in die Empfehlungen,
  // nicht in die Ausschreibungen). Rein sichtseitig -- die Zeilen bleiben stehen und werden
  // nur aus- und eingeblendet, also kein Neuladen und kein Serverweg. Gemessen an den 69
  // offenen Kandidaten: GP trifft 9, GÜ und TÜ null -- die stecken in Bau-Ausschreibungen
  // (CPV 45), die das Weitwinkel gar nicht sucht. Die Reihe sagt das ehrlich statt leer zu bleiben.
  const kviews = el('div', { class: 'mchips mviews' });
  const kstat = el('span', { class: 'scope', style: 'margin-left:8px' });
  const kzeige = (wahl) => {
    let sichtbar = 0;
    for (const z of liste.querySelectorAll('.kand2')) {
      const passt = !wahl || z.dataset.modell === wahl;
      z.style.display = passt ? '' : 'none';
      if (passt) sichtbar++;
    }
    for (const b of kviews.querySelectorAll('.mchip')) b.classList.toggle('an', b.dataset.wahl === wahl);
    kstat.textContent = wahl ? sichtbar + ' von ' + kandidaten.length + ' passen' : '';
  };
  for (const [v, txt] of MARKT_MODELL) {
    kviews.append(el('button', { class: 'mchip' + (v ? '' : ' an'), 'data-wahl': v,
      onclick: () => kzeige(v) }, txt));
  }
  kviews.append(kstat);
  rechts.append(kviews);
  const liste = el('div', { class: 'klist' });
  for (const k of kandidaten) {
    const zeile = el('div', { class: 'kand2' });
    const det = el('div', { class: 'kdet', style: 'display:none' });
    if (k.referenzlage) det.append(el('div', { class: 'kref' }, 'Referenzlage: ' + k.referenzlage));
    if (k.begruendung) det.append(el('div', { class: 'kbeg' }, k.begruendung));
    const entscheide = async (was, ev) => {
      ev.stopPropagation();
      const r = await lotse('vgv_entscheiden', { kandidat_id: k.id, entscheidung: was }).catch(() => ({ fehler: 'Netzwerkfehler' }));
      if (r.fehler) { uiHinweis(r.fehler); return; }
      zeile.replaceWith(el('div', { class: 'kandhin' + (was === 'go' ? ' go' : '') },
        (was === 'go' ? '✓ GO — ' : '✕ No-Go — ') + (r.hinweis || '')));
      if (was === 'go') await ladeBoard();
    };
    const krest = vgvRest(k.frist);
    const kopf = el('div', { class: 'krow' },
      punkteChip(k.score),
      el('span', { class: 'kt2', title: k.titel }, k.titel));
    const kmodell = verfahrensmodell(k);
    zeile.dataset.modell = kmodell || '';
    if (kmodell) kopf.append(el('span', { class: 'vtag', style: 'background:#E7EEF7;color:#2C4B6E' }, kmodell));
    if (krest) kopf.append(ampelChip(krest, 'vtag'));
    kopf.append(
      el('button', { class: 'kbtn go', title: 'Go — Karte in „Neu", Aufnahme startet automatisch', onclick: (ev) => entscheide('go', ev) }, '✓ Go'),
      el('button', { class: 'kbtn nogo', title: 'No-Go — wird nie wieder vorgelegt', onclick: (ev) => entscheide('nogo', ev) }, '✕'));
    zeile.append(kopf);
    zeile.append(el('div', { class: 'km2' }, [
      k.ort, k.km != null ? Math.round(k.km) + ' km' : null, k.kategorie,
      k.frist ? 'Abgabe ' + String(k.frist).slice(8, 10) + '.' + String(k.frist).slice(5, 7) + '.' : null,
      k.volumen, k.konstellation ? String(k.konstellation).toUpperCase() : null,
    ].filter(Boolean).join(' · ')));
    zeile.append(det);
    zeile.addEventListener('click', () => { det.style.display = det.style.display === 'none' ? 'block' : 'none'; });
    liste.append(zeile);
  }
  rechts.append(liste);
  if (abgelaufen) rechts.append(el('div', { class: 'dnote' },
    `${abgelaufen} Verfahren mit abgelaufener Abgabefrist sind ausgeblendet. Verloren ist nichts: `
    + `auf dem Board stehen sie am Fuß ihrer Spalte unter „mit abgelaufener Frist".`));
  grid.append(rechts);
}

function renderVgvDashboard(box, d) {
  box.innerHTML = '';
  const alle = (d.karten || []).filter((k) => k.vgv);
  // Abgelaufen raus (Marcels Regel 26.08.): ein Verfahren, dessen Abgabefrist vorbei ist,
  // ist keine Entscheidung mehr, sondern steht nur im Weg. Wie viele es waren, steht
  // unter der Liste — stilles Wegfiltern liest sich sonst wie "da ist nichts".
  const vorschlaegeAlle = alle.filter((k) => (k.spalte_pos || 0) === 0 && k.status !== 'erledigt');
  const vorschlaege = vorschlaegeAlle.filter((k) => !fristVorbei(k.vgv.frist));
  // Aktuell halten (Marcels Regel 31.08.): erledigte Karten und Verfahren, die im
  // Sichten-Band (die ersten zwei Spalten) mit abgelaufener Abgabefrist liegengeblieben
  // sind, erscheinen nicht mehr im Stand — nie beworben heisst: vorbei ist vorbei, auch
  // wenn die Unterlagen einen Phase-2-Termin nennen. Der Filter rechnet bei jedem
  // Oeffnen live gegen heute; auf dem Board bleiben die Karten stehen.
  const laufendAlle = alle.filter((k) => (k.spalte_pos || 0) > 0);
  const laufend = laufendAlle.filter((k) => k.status !== 'erledigt'
    && !((k.spalte_pos || 0) <= 1 && fristVorbei(k.vgv.frist)));
  const laufendWeg = laufendAlle.length - laufend.length;
  const kandidatenAlle = d.kandidaten || [];
  const kandidaten = kandidatenAlle.filter((k) => !fristVorbei(k.frist));
  const abgelaufen = (vorschlaegeAlle.length - vorschlaege.length) + (kandidatenAlle.length - kandidaten.length);

  const st = d.weitwinkel_stand ? 'Weitwinkel-Stand ' + String(d.weitwinkel_stand).slice(0, 16).replace('T', ' ') : '';
  const tabs = el('div', { class: 'dtabs' });
  const tab = (id, lbl, n) => {
    const b = el('button', {
      class: 'dtab' + (dashTab === id ? ' an' : ''),
      onclick: () => { dashTab = id; renderVgvDashboard(box, d); },
    }, lbl);
    if (n != null) b.append(el('span', { class: 'n' }, String(n)));
    return b;
  };
  tabs.append(tab('laufend', 'Laufende Verfahren', laufend.filter((k) => k.status !== 'erledigt').length));
  tabs.append(tab('empfehlung', 'Empfehlungen', vorschlaege.length + kandidaten.length));
  tabs.append(tab('markt', 'Ausschreibungen', null));
  box.append(el('div', { class: 'dkopf' },
    el('h2', {}, 'VgV-Dashboard'), tabs,
    el('span', { class: 'scope' }, st),
    infoKnopf(),
    el('button', { class: 'dclose', onclick: closeDrawer }, '✕')));

  // In der Sichtung stehen zwei Listen nebeneinander — die brauchen gleich viel Platz,
  // sonst passt der Projektname nicht in eine Zeile. Bei den laufenden Verfahren bleibt
  // es beim breiteren linken Teil: dort sitzen die Fristen-Balken.
  const grid = el('div', { class: dashTab === 'markt' ? 'dmarkt' : 'dgrid' + (dashTab === 'empfehlung' ? ' gleich' : '') });
  // Erst einhaengen, dann zeichnen: renderDashMarkt prueft wrap.isConnected und brach
  // ab dem zweiten Oeffnen (Filter schon im Speicher, kein await davor) still ab —
  // leerer Reiter bis zum Neuladen (Marcels Bild 07.09.).
  box.append(grid);
  if (dashTab === 'markt') renderDashMarkt(grid);
  else if (dashTab === 'empfehlung') renderDashEmpfehlungen(grid, vorschlaege, kandidaten, d, abgelaufen);
  else renderDashLaufend(grid, laufend, laufendWeg);
}

// Rechtsklick auf eine Karte: Verschieben (auch der Touch-Ausweg ohne Drag&Drop),
// Projekt zuweisen/entfernen, Loeschen. Untermenues oeffnen nach dem closeCtx des
// Hauptmenues (setTimeout, weil ctxMenu einen once-Klick-Listener zum Schliessen setzt).
function kartenMenu(e, t) {
  const x = e.clientX, y = e.clientY;
  const items = [];
  const andere = (S.board?.spalten || []).filter((s2) => s2.id !== t.spalte_id);
  if (andere.length) items.push({ txt: '→ Verschieben nach…', do: () => setTimeout(() => ctxMenu(x, y,
    andere.map((s2) => ({ txt: s2.name, do: async () => { await mut('todo_verschieben', { todo_id: t.id, spalte_id: s2.id }); await ladeBoard(); } })))) });
  // Auf Team-Boards keine Projekt-Zuordnung — Projekt-Karten gehoeren nicht auf
  // Team-Boards (Server lehnt ab, Migration 79).
  if (!S.board?.ist_team) {
    items.push({ txt: (t.projekt_name ? 'Projekt ändern…' : 'Projekt zuweisen…'), do: () => setTimeout(() => projektMenu(x, y, t.id)) });
    if (t.projekt_name) items.push({ txt: 'Projekt entfernen', do: async () => { await mut('todo_projekt', { todo_id: t.id, projekt: null }); await ladeBoard(); } });
  }
  items.push({ txt: '＋ Tag setzen…', do: () => setTimeout(() => tagMenu(x, y, t.id,
    async () => { await ladeTags(S.board?.board_id); })) });
  for (const tg of tagsVon(t.id)) {
    items.push({ txt: '✕ Tag „' + tg.name + '" abnehmen', do: async () => {
      const r = await restRpc('assistant_tag_entfernen', { p_todo_id: t.id, p_tag_id: tg.id })
        .catch((err) => ({ fehler: err.message }));
      if (r?.fehler) { uiHinweis(r.fehler); return; }
      await ladeTags(S.board?.board_id);
    } });
  }
  // Auf dem VgV-Radar ist Aussortieren der normale Weg — das endgueltige Loeschen bleibt
  // daneben stehen, fuer Karten, die gar kein Verfahren sind (Notizen, Fehleintraege).
  if (S.active?.name === 'VgV-Radar' && !t.vgv_papierkorb) {
    items.push({ txt: 'Aussortieren…', do: () => aussortierDialog(t) });
  }
  items.push({ txt: 'Löschen…', danger: true, do: async () => {
    if (!await uiFrage(`Karte "${t.titel}" endgültig löschen? Unterpunkte, Kommentare und Dateien gehen mit verloren.`)) return;
    await mut('todo_loeschen', { todo_id: t.id }); await ladeBoard();
  } });
  ctxMenu(x, y, items);
}
function projektMenu(x, y, todoId, danach) {
  const fertig = danach || (async () => { await ladeBoard(); });
  if (!S.projects.length) { uiHinweis('Keine aktiven Projekte gefunden.'); return; }
  ctxMenu(x, y, S.projects.map((p) => ({ txt: p.name, do: async () => {
    await mut('todo_projekt', { todo_id: todoId, projekt: p.name }); await fertig();
  } })));
}

function renderCard(t) {
  const st = statusVon(t);
  const chip = t.selbst?.entscheid === 'erledigt' ? CHIPS.selbst : (st && CHIPS[st]) || (t.beobachten?.an ? CHIPS.beobachtet : null);
  const due = fmtDatum(t.faellig);
  const vrest = vgvRest(t.vgv_frist);
  const c = el('div', {
    class: 'card' + (st === 'arbeitet' ? ' aura' : '') + (st === 'rueckfrage' ? ' rf' : ''),
    draggable: 'true',
    'data-id': t.id,
    ondragstart: (e) => {
      S.drag = t.id;
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      // Erst im naechsten Bild blass werden — sonst nimmt der Browser die halb
      // durchsichtige Karte als Ziehbild und am Mauszeiger haengt fast nichts mehr.
      requestAnimationFrame(() => c.classList.add('dragging'));
    },
    // Ohne dragend blieb S.drag nach einem abgebrochenen Drag (Esc, daneben fallen
    // gelassen) haengen — und der 60s-Auto-Refresh war fuer den Rest der Sitzung tot.
    ondragend: () => { S.drag = null; c.classList.remove('dragging'); },
    onclick: () => openCard(t.id),
    oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); kartenMenu(e, t); },
  });
  if (t.zuarbeit) c.append(el('div', { class: 'chip zu' }, ico('swap'), 'Zuarbeit · vom Agenten'));
  if (chip) c.append(el('div', { class: 'chip', style: `background:${chip.bg};color:${chip.fg}` },
    el('span', { class: 'cdot', style: `background:${chip.dot}` }),
    chip.txt, st === 'fertig' && t.anhaenge_n ? ico('clip') : ''));
  c.append(el('div', { class: 't' }, t.titel));
  // Tags direkt unter dem Titel: auf dem VgV-Board soll ohne Aufklappen stehen,
  // mit wem ein Verfahren laeuft (Wunsch aus der Karte "TAGS", 17.09.).
  const tr = tagChips(t.id, null);
  const ff = istFederfuehrend(t.id);
  if (tr || ff) {
    const row = tr || el('div', { class: 'tagrow' });
    // Nur "ja" wird gezeigt — ein Chip "nicht federfuehrend" an jeder Karte waere Laerm.
    if (ff) row.append(el('span', { class: 'tagc ffchip', title: 'GHIW führt das Verfahren federführend' }, 'federführend'));
    c.append(row);
  }
  // Aussortiert: was hier steht, ist gleich weg — Restzeit und Grund gehoeren aufs Deckblatt.
  const pk = papierkorbRest(t);
  if (pk) c.append(el('div', { class: 'chip', style: 'background:#E8DFC5;color:#4A3B14' },
    ico('trash'), pk + ' zum Zurückholen'));
  // Zielbild-Pflicht (Marcels Regel): das WOFUER steht sichtbar VOR der Bitte.
  if (t.zuarbeit && t.zielbild) c.append(el('div', { class: 'wofuer' }, el('b', {}, 'Wofür: '), t.zielbild));
  // VgV-Karte: Empfehlung + Abgabefrist direkt auf der Kachel (Radar-Board)
  if (t.vgv_empfehlung || vrest) {
    const f = t.vgv_empfehlung === 'BEWERBEN' ? { bg: '#E8F5C4', fg: '#3C5D1E' }
      : t.vgv_empfehlung === 'PRUEFEN' ? { bg: '#FBEFDA', fg: '#8A5606' }
      : { bg: '#ECECE8', fg: '#75756E' };
    const row = el('div', { class: 'vgvrow' });
    if (t.vgv_empfehlung) row.append(el('span', { class: 'vchip', style: `background:${f.bg};color:${f.fg}` }, t.vgv_empfehlung));
    // Zurueckgebaut 31.08. (Marcel): die Karte bleibt clean — schlichter Frist-Text wie
    // vor dem 26.08., Ampelfarben und Verlaufsgrafik wohnen NUR im Dashboard.
    if (vrest) row.append(el('span', { class: 'vfrist' + (vrest.tage >= 0 && vrest.tage <= 7 ? ' urgent' : '') }, vrest.txt));
    c.append(row);
  }
  const meta = el('div', { class: 'meta' });
  // Redesign 10.08.: die Kachel zeigt nur Frist, Personen, Herkunft, Projekt — Zaehler
  // (Unterpunkte/Kommentare) und das ⌨-Icon stehen im Detail, nicht auf der Karte.
  if (t.quelle === 'voice') meta.append(el('span', { title: 'Per Anruf erstellt' }, ico('phone')));
  // Poool-Klammer: die Karte ist zugleich ein Ticket im CRM und laeuft synchron.
  if (t.poool_ticket_id) meta.append(el('span', {
    class: 'pchip', title: 'Läuft synchron mit Poool-Ticket ' + (t.poool_nr || t.poool_ticket_id)
  }, 'Poool ' + (t.poool_nr || '#' + t.poool_ticket_id)));
  if (due) meta.append(el('span', { class: 'due' + (due.urgent ? ' urgent' : '') }, due.txt));
  if ((t.zugewiesen || []).length) {
    const avs = el('span', { class: 'avs' });
    for (const p of t.zugewiesen.slice(0, 3)) avs.append(el('span', { class: 'av', style: 'background:' + avColor(p), title: personName(p) }, initialen(personName(p))));
    meta.append(avs);
  }
  // Fremde Karte, die mir zugewiesen wurde: sichtbar machen, von wem sie kommt.
  if (t.besitzer && S.board?.wer && t.besitzer !== S.board.wer && !S.board.ist_team && !S.board.projekt_id) {
    meta.append(el('span', { style: 'color:#8A5606' }, 'von ' + personName(t.besitzer)));
  }
  if (t.projekt_name) meta.append(el('span', { class: 'proj', style: 'color:' + projDot(t.projekt_name) }, t.projekt_name.replace(/^\d+\s*/, '')));
  c.append(meta);
  return c;
}

// ---------- Drawer ----------
async function openCard(id) {
  // Frisch angelegte Karten tragen bis zur Antwort des Servers eine Platzhalter-Kennung.
  if (!id || String(id).startsWith('neu-')) return;
  if (S.detail?.id !== id) { S.komEntwurf = ''; S.komAuf.clear(); S.komAnzahl = null; if (S.zuruf?.todoId !== id) S.zuruf = null; } // Entwurf und Anzeige gehoeren zu IHRER Karte
  try {
    S.detail = await lotse('todo_detail', { todo_id: id });
    renderDrawer();
    chatTakt(id);
  } catch (e) { console.error('openCard:', e); }
}

// Arbeitsweg des Zuruf-Agenten (Migration 141). Marcel am 11.09.2026: "damit ich nicht hier
// hocke und gar keine Ahnung habe, wo er ist, wie weit er in der Aufgabe ist". Gezeigt wird,
// was messbar ist: verstrichene Zeit, die uebliche Dauer aus den letzten Laeufen, die Zahl der
// Werkzeuge und Leser -- und die letzten Schritte mit Sekunde. Kein erfundener Prozentsatz:
// der Anteil ist ausdruecklich am Erfahrungswert gemessen und wird bei Ueberschreitung ehrlich
// als "laenger als ueblich" benannt. Bewusst schlichter Text, keine Balken (Design-Regel).
const ARBEITSWEG_ZEILEN = 6;
const ART_WORT = { denkt: 'denkt', sagt: 'Zwischenstand', leser: 'Leser', werkzeug: '', fertig: '' };
function mmss(s) { return Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0'); }
function stilleSek(d) {
  const l = d && d.agent_lauf;
  if (!l || !l.zuletzt || l.fertig || d.agent_status !== 'laeuft') return 0;
  return Math.max(0, Math.round((Date.now() - new Date(l.zuletzt).getTime()) / 1000));
}
function arbeitsweg(d) {
  const l = d && d.agent_lauf;
  if (!l || !Array.isArray(l.schritte) || !l.schritte.length) return '';
  const laeuft = d.agent_status === 'laeuft' && !l.fertig;
  const seit = l.start ? Math.round((Date.now() - new Date(l.start).getTime()) / 1000) : (l.dauer_s || 0);
  const kopf = [];
  if (laeuft) {
    kopf.push(`läuft seit ${seit} Sek.`);
    if (l.erwartet_s) kopf.push(seit > l.erwartet_s * 1.3
      ? `länger als üblich (sonst ~${l.erwartet_s})`
      : `üblich ~${l.erwartet_s} · etwa ${Math.min(95, Math.round(seit / l.erwartet_s * 100))} %`);
  } else {
    kopf.push(`fertig in ${l.dauer_s != null ? l.dauer_s : seit} Sek.`);
  }
  if (l.werkzeuge) kopf.push(`${l.werkzeuge} Werkzeuge`);
  if (l.leser) kopf.push(`${l.leser} Leser`);
  if (l.turns) kopf.push(`${l.turns} Züge`);
  const zeigen = laeuft ? l.schritte.slice(-ARBEITSWEG_ZEILEN) : l.schritte.slice(-ARBEITSWEG_ZEILEN);
  const box = el('div', { class: 'arbeitsweg' }, el('div', { class: 'awkopf' }, kopf.join(' · ')));
  // Lebenszeichen (Migr. 205): Zeit seit der letzten Zeile. „still" ist nur ein Hinweis -- bleibt der
  // Puls des Laufs 10 min aus, bricht der Runner ab und die Karte kippt auf fehlgeschlagen.
  const ruhe = stilleSek(d);
  if (ruhe >= 60) box.append(el('div', { class: 'awstill' + (ruhe >= 300 ? ' lang' : '') },
    `still seit ${mmss(ruhe)} – keine neue Zeile` + (ruhe >= 300 ? ', ungewöhnlich lang' : '')));
  // Arbeitsliste (TodoWrite des Agenten): wo er steht und was noch kommt.
  if (Array.isArray(l.plan) && l.plan.length) {
    const fertigN = l.plan.filter((p) => p.s === 'completed').length;
    const pl = el('div', { class: 'awplan' }, el('div', { class: 'awkopf' }, `Arbeitsliste ${fertigN} von ${l.plan.length}`));
    for (const p of l.plan) pl.append(el('div', { class: 'awp ' + (p.s || 'pending') },
      el('span', { class: 'awhaken' }, p.s === 'completed' ? '✓' : p.s === 'in_progress' ? '▸' : '○'), el('span', {}, p.t)));
    box.append(pl);
  }
  for (const s of zeigen) {
    const wort = ART_WORT[s.a] || '';
    box.append(el('div', { class: 'awzeile' },
      el('span', { class: 'awzeit' }, mmss(s.s || 0)),
      el('span', {}, (wort ? wort + ': ' : '') + s.t)));
  }
  if (l.schritte.length > zeigen.length) box.append(el('div', { class: 'awzeile awmehr' }, `… davor ${l.schritte.length - zeigen.length} weitere Schritte`));
  return box;
}


// Waehrend der Agent an der offenen Karte arbeitet, laeuft ein schneller Takt nur fuer
// diesen Kartenschnitt. Noetig, weil der 60s-Poll des Boards pausiert, solange ein Drawer
// offen ist (sonst raeumt er Eingaben weg) -- ohne den Takt sieht man die Antwort erst,
// wenn man die Karte schliesst und wieder oeffnet. Genau das nimmt dem Zuruf das
// Chat-Gefuehl. Neu gezeichnet wird nur, wenn sich wirklich etwas geaendert hat.
function kartenFinger(d) {
  const w = d?.agent_lauf?.schritte || [];
  const still = stilleSek(d);
  return [d?.agent_status || '', d?.agent_fortschritt || '', w.length, w.at(-1)?.t || '', d?.agent_lauf?.fertig ? 'f' : '',
    (d?.agent_lauf?.plan || []).map((p) => p.s).join(','), still >= 60 ? Math.floor(still / 15) : 0,
    (d?.anhaenge || []).length, (d?.kommentare || []).at(-1)?.text?.length || 0].join('|');
}
function chatTakt(id) {
  clearInterval(S.chatPoll); S.chatPoll = null;
  // Auch takten, solange nur die Bestaetigung steht: agent_status setzt erst der Server,
  // wenn er den Auftrag eingereiht hat -- bis dahin waere die Anzeige sonst eingefroren.
  if (statusVon(S.detail) !== 'arbeitet' && !(S.zuruf && S.zuruf.todoId === id)) return;
  // Notbremse: kein Dauertakt, wenn ein Lauf haengt. 13 min, weil der Zuruf im SDK-Zweig
  // nach 12 min abgebrochen wird (ZURUF_SDK_TIMEOUT_MIN) -- die Antwort soll noch ankommen.
  const bis = Date.now() + 13 * 60000;
  S.chatPoll = setInterval(async () => {
    if (!S.detail || S.detail.id !== id || Date.now() > bis) { clearInterval(S.chatPoll); S.chatPoll = null; return; }
    let neu;
    try { neu = await lotse('todo_detail', { todo_id: id }); } catch { return; }
    if (!neu || neu.fehler || !S.detail || S.detail.id !== id) return;
    const anders = kartenFinger(neu) !== kartenFinger(S.detail);
    const fertig = statusVon(neu) !== 'arbeitet';
    // Antwort da (oder Rueckfrage gestellt) -> Bestaetigung verschwindet.
    const letzter = (neu.kommentare || []).at(-1);
    if (S.zuruf && S.zuruf.todoId === id
        && ((letzter && letzter.von === 'agent'
             && (neu.kommentare || []).length > (S.detail.kommentare || []).length)
            || Date.now() - S.zuruf.seit > 5 * 60000)) S.zuruf = null;
    S.detail = neu;
    if (anders) {
      // Wer gerade tippt, darf durch das Neuzeichnen weder Text noch Cursor verlieren.
      const warFokus = document.activeElement?.id === 'kom-inp';
      renderDrawer();
      if (warFokus) {
        const n = document.getElementById('kom-inp');
        if (n) { n.focus(); n.selectionStart = n.selectionEnd = n.value.length; }
      }
    }
    if (fertig && !S.zuruf) {
      clearInterval(S.chatPoll); S.chatPoll = null;
      ladeBoard().catch(() => {}); // Karte traegt jetzt "Ergebnis da" -- Board nachziehen
    }
  }, 2500);
}
function closeDrawer() { clearInterval(S.chatPoll); S.chatPoll = null; S.detail = null; S.komEntwurf = ''; S.zuruf = null; document.getElementById('drawer-root').innerHTML = ''; }

function renderDrawer() {
  const root = document.getElementById('drawer-root');
  // Jeder Re-Render (Senden, Chat-Takt, Board-Poll) baute die Karte komplett neu auf und
  // riss beide Spalten auf Scroll-Position 0 zurueck -- Marcels Befund: "nach jeder
  // Nachricht ganz nach oben geschickt". Fix: Positionen VOR dem Wegwerfen sichern, nach
  // dem Neuaufbau wiederherstellen. Die Aufgaben-Spalte bekommt exakt ihre alte Position
  // zurueck; die Chat-Spalte bleibt unten, wenn sie schon unten war (oder beim ersten
  // Oeffnen) -- so sieht man die eigene gerade gesendete Nachricht bzw. die Antwort, ohne
  // beim Lesen aelterer Nachrichten weggerissen zu werden.
  const altDinfo = root.querySelector('.dinfo');
  const altChat = root.querySelector('.dchat-verlauf');
  const dinfoScroll = altDinfo ? altDinfo.scrollTop : null;
  const chatWarUnten = !altChat || (altChat.scrollHeight - altChat.scrollTop - altChat.clientHeight < 48);
  const chatScroll = altChat ? altChat.scrollTop : null;
  root.innerHTML = '';
  const d = S.detail; if (!d || d.fehler) { if (d?.fehler) uiHinweis(d.fehler); return; }
  const st = statusVon(d); const chip = st && CHIPS[st];
  const ov = el('div', { class: 'overlay', onclick: (e) => { if (e.target === ov) closeDrawer(); } });
  const dr = el('div', {
    class: 'drawer dropzone',
    // Dateien lassen sich irgendwo auf das Blatt fallen — nicht nur auf die Ablage unten.
    ondragover: (e) => { if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return; e.preventDefault(); dr.classList.add('filedrag'); },
    ondragleave: (e) => { if (!dr.contains(e.relatedTarget)) dr.classList.remove('filedrag'); },
    ondrop: (e) => {
      if (!e.dataTransfer || !e.dataTransfer.files.length) return;
      e.preventDefault(); e.stopPropagation(); dr.classList.remove('filedrag');
      ladeDateienHoch(e.dataTransfer.files, d.id);
    },
  });
  // Redesign 26.08. (Feedback-Meeting): der Kopf spannt oben ueber beide Spalten,
  // darunter links der Chat (dchat -- primaerer Umgang mit dem Agenten), rechts die
  // Aufgabe wie gehabt (dinfo -- eigenstaendig scrollend). Jede bisherige Sektion
  // behaelt ihre Logik unveraendert, wandert nur von dr.append(...) auf dinfo.append(...).
  const dkopf = el('div', { class: 'drawer-kopf' }); // eigene Klasse -- '.dkopf' ist anderswo (Dashboard) schon vergeben
  const dbody = el('div', { class: 'dbody' });
  const dchat = el('div', { class: 'dchat' });
  const dinfo = el('div', { class: 'dinfo' });

  // Kopf
  const head = el('div', { class: 'dsec dhead' });
  const chipRow = el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap' });
  if (chip) chipRow.append(el('span', { class: 'chip', style: `display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:600;padding:3px 10px;border-radius:10px;background:${chip.bg};color:${chip.fg}` }, chip.txt));
  if (d.zuarbeit) chipRow.append(el('span', { class: 'chip zu', style: 'font-size:11px;font-weight:700;padding:3px 10px;border-radius:10px' }, ico('swap'), 'Zuarbeit · vom Agenten' + (d.projekt ? ' für ' + d.projekt.name : '')));
  chipRow.append(el('span', { style: 'font-size:12px;color:#75756E' },
    ...(d.quelle === 'agent' ? [ico('bot'), 'vom Agenten angelegt'] : d.quelle === 'voice' ? [ico('phone'), 'per Anruf erstellt'] : d.quelle === 'claude' ? [ico('bot'), 'von Claude angelegt'] : [ico('tastatur'), 'in der App erstellt'])));
  // Tags stehen oben rechts im Kopf (Marcels Stelle, 17.09.) — beim Aufklappen als
  // Erstes im Blick, mit dem Anlege-Knopf direkt daneben.
  const tagNeu = async () => { await ladeTags(S.board?.board_id); renderDrawer(); };
  const tagBox = el('div', { class: 'tagbox' });
  const tagZeile = tagChips(d.id, async (t) => {
    const r = await restRpc('assistant_tag_entfernen', { p_todo_id: d.id, p_tag_id: t.id })
      .catch((err) => ({ fehler: err.message }));
    if (r?.fehler) { uiHinweis(r.fehler); return; }
    await tagNeu();
  });
  if (tagZeile) tagBox.append(tagZeile);
  tagBox.append(el('button', { class: 'tagplus', title: 'Tag setzen oder neuen Tag anlegen',
    onclick: (e) => tagMenu(e.clientX, e.clientY, d.id, tagNeu) }, '+ Tag'));
  // Nur an Verfahren: der Schalter fragt "führen WIR das?" — ohne VgV sinnlos.
  if (d.vgv) tagBox.append(ffSchalter(d.id, tagNeu));
  chipRow.append(tagBox);
  chipRow.append(el('button', { style: 'font-size:16px;color:#75756E', onclick: closeDrawer }, '✕'));
  const titelZeile = el('div', { class: 't', style: 'display:flex;gap:8px;align-items:baseline' }, d.titel,
    el('button', { title: 'Titel bearbeiten', style: 'font-size:13px;color:#9A9A93', onclick: async () => {
      const t2 = await uiEingabe('Titel bearbeiten:', d.titel);
      if (t2 !== null && t2.trim() && t2.trim() !== d.titel) { await mut('todo_update', { todo_id: d.id, titel: t2.trim() }); await openCard(d.id); await ladeBoard(); }
    } }, ico('pencil')));
  head.append(chipRow, titelZeile);
  const meta = el('div', { class: 'meta' });
  // Projekt: klickbar — zuweisen, aendern, entfernen (Migration 78).
  meta.append(el('button', { class: 'metabtn', title: 'Projekt zuweisen oder ändern', onclick: (e) => {
    if (S.board?.ist_team) { uiHinweis('Karte liegt auf einem Team-Board — Projekt-Zuordnung dort nicht möglich.'); return; }
    const x = e.clientX, y = e.clientY;
    const danach = async () => { await openCard(d.id); await ladeBoard(); };
    const items = S.projects.map((p) => ({ txt: p.name, do: async () => { await mut('todo_projekt', { todo_id: d.id, projekt: p.name }); await danach(); } }));
    if (d.projekt) items.push({ txt: 'Projekt entfernen', danger: true, do: async () => { await mut('todo_projekt', { todo_id: d.id, projekt: null }); await danach(); } });
    if (!items.length) { uiHinweis('Keine aktiven Projekte gefunden.'); return; }
    ctxMenu(x, y, items);
  } }, ico('folder'), d.projekt ? d.projekt.name : 'Projekt zuweisen'));
  // Frist: klickbar — Schnellwahl, freies Datum, entfernen (Migration 78: leerbar).
  const inTagen = (n) => { const dt = new Date(); dt.setDate(dt.getDate() + n);
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0'); };
  const fristBtn = el('button', { class: 'metabtn', title: 'Frist setzen oder ändern', onclick: (e) => {
    const x = e.clientX, y = e.clientY;
    const setze = async (body) => { await mut('todo_update', { todo_id: d.id, ...body }); await openCard(d.id); await ladeBoard(); };
    ctxMenu(x, y, [
      { txt: 'Heute', do: () => setze({ faellig: inTagen(0) }) },
      { txt: 'Morgen', do: () => setze({ faellig: inTagen(1) }) },
      { txt: 'In einer Woche', do: () => setze({ faellig: inTagen(7) }) },
      { txt: 'Datum wählen…', do: () => {
        const di = el('input', { type: 'date', class: 'metabtn', onchange: () => { if (di.value) setze({ faellig: di.value }); } });
        di.value = d.faellig || '';
        fristBtn.replaceWith(di); setTimeout(() => { di.focus(); di.showPicker?.(); });
      } },
      ...(d.faellig ? [{ txt: 'Frist entfernen', danger: true, do: () => setze({ faellig_leeren: true }) }] : []),
    ]);
  } }, ico('calendar'), d.faellig ? 'fällig ' + new Date(d.faellig).toLocaleDateString('de-DE') : 'Frist setzen');
  meta.append(fristBtn);
  // Beobachten (Migration 211): An/Aus. An = ein Agent verfolgt die Karte und schreibt sie mit
  // jedem neuen Dokument im Projektordner fort, bis alles beisammen ist.
  const bo = d.beobachten || {};
  const zuletzt = bo.zuletzt ? new Date(bo.zuletzt).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  meta.append(el('button', { class: 'metabtn', style: bo.an ? 'color:#4E6117;border-color:#4E6117' : '',
    title: bo.an ? 'Ein Agent beobachtet den Projektordner und schreibt die Karte mit jedem neuen Dokument fort. Klicken zum Ausschalten.'
      : 'Einschalten: ein Agent beobachtet den Projektordner und schreibt die Karte mit jedem neuen Dokument fort, bis alles beisammen ist.',
    onclick: async () => {
      if (!d.projekt) { uiHinweis('Erst ein Projekt zuweisen — beobachtet wird dessen Ordner.'); return; }
      const r = await mut('todo_beobachten', { todo_id: d.id, an: !bo.an });
      if (r?.fehler) return;
      await openCard(d.id); await ladeBoard();
    } }, ico('auge'), bo.an ? ('Beobachten an' + (zuletzt ? ' · zuletzt ' + zuletzt : ' · erster Durchgang folgt'))
      : bo.fertig_at ? 'Beobachten aus · fertig' : 'Beobachten aus'));
  meta.append(el('span', {}, 'Besitzer: ' + personName(d.besitzer)));
  head.append(meta);
  dkopf.append(head);

  // Zielbild-Pflicht (Loop B2): bei Zuarbeitskarten steht das WOFUER vor der Bitte.
  if (d.zuarbeit && d.zielbild) {
    const sec = el('div', { class: 'dsec' });
    sec.append(el('div', { class: 'slbl' }, 'Wofür der Agent das braucht'));
    sec.append(el('div', { class: 'zielbild' }, d.zielbild));
    dinfo.append(sec);
  }

  // Auftrag (editierbar — auch KI-formulierte Texte). Redesign 16.09.: der Text sitzt in
  // einem sichtbaren Feld, und ein Klick hinein oeffnet das Schreibfeld. Vorher war das ein
  // nackter Absatz mit einem grauen Woertchen daneben -- Marcel: "man weiss gar nicht, dass
  // man da was eingeben kann".
  {
    const sec = el('div', { class: 'dsec' });
    const kopf = el('div', { class: 'slbl' }, d.zuarbeit ? 'Die Bitte' : 'Auftrag');
    const leer = !String(d.notiz || '').trim();
    const inhalt = el('div', { class: 'feldtext schreibbar' + (leer ? ' leer' : ''), title: 'Klicken zum Bearbeiten' },
      leer ? 'Noch kein Auftrag hinterlegt — hier klicken und schreiben.' : d.notiz);
    const bearbeiten = () => {
      const ta = el('textarea', { class: 'feldta' });
      ta.value = d.notiz || '';
      gefaltet.forEach((n) => n.remove());
      kopf.querySelector('.minibtn')?.remove();
      sec.append(ta, el('div', { style: 'display:flex;gap:8px;margin-top:10px' },
        el('button', { class: 'btn', onclick: async () => {
          await mut('todo_update', { todo_id: d.id, notiz: ta.value }); await openCard(d.id);
        } }, 'Speichern'),
        el('button', { class: 'btn ghost', onclick: () => openCard(d.id) }, 'Abbrechen')));
      setTimeout(() => ta.focus());
    };
    inhalt.onclick = bearbeiten;
    kopf.append(el('button', { class: 'minibtn', onclick: bearbeiten }, 'Bearbeiten'));
    const gefaltet = feldFaltung(inhalt, d.notiz, 'auftrag-' + d.id);
    sec.append(kopf, ...gefaltet); dinfo.append(sec);
  }

  // VgV-Verfahren (Radar-Pipeline, Migration 45)
  if (d.vgv && typeof d.vgv === 'object') {
    const v = d.vgv;
    const sec = el('div', { class: 'dsec' });
    sec.append(el('div', { class: 'slbl' }, 'VgV-Verfahren'));
    if (v.empfehlung) {
      const f = v.empfehlung === 'BEWERBEN' ? { bg: '#E8F5C4', fg: '#3C5D1E' }
        : v.empfehlung === 'PRUEFEN' ? { bg: '#FBEFDA', fg: '#8A5606' }
        : { bg: '#ECECE8', fg: '#55554F' };
      const ban = el('div', { class: 'vgvban', style: `background:${f.bg};color:${f.fg}` });
      ban.append(el('div', { style: 'font-weight:700;font-size:13px' }, 'Erst-Empfehlung: ' + v.empfehlung));
      if (v.empfehlung_grund) ban.append(el('div', { style: 'font-size:12.5px;margin-top:3px' }, v.empfehlung_grund));
      sec.append(ban);
    }
    // Nach einer Neubewertung ist die Erst-Empfehlung oben ueberholt. Sie stehen zu lassen,
    // ohne das zu sagen, waere die schlimmere Variante -- dann entscheidet jemand nach einer
    // Einschaetzung, die der Agent selbst schon kassiert hat (Marcel 16.09.).
    if (v.neubewertung && v.neubewertung.am) {
      const nb = v.neubewertung;
      const tag = new Date(nb.am).toLocaleDateString('de-DE');
      const gr = [].concat(nb.gruende || []).filter(Boolean).join('; ');
      sec.append(el('div', { class: 'nbhin' },
        el('b', {}, `Neu bewertet am ${tag}` + (nb.durch ? ' durch ' + personName(nb.durch) : '')),
        el('div', { style: 'margin-top:3px' },
          'Maßgeblich ist die neueste Analyse an der Karte, nicht die Erst-Empfehlung oben.'
          + (gr ? ' Anlass: ' + gr + '.' : '') + (nb.notiz ? ' ' + nb.notiz : ''))));
    }
    const kv = el('div', { class: 'vgvkv' });
    const rest = vgvRest(v.frist);
    const paare = [
      ['Auftraggeber', v.auftraggeber], ['Ort', v.ort],
      ['Abgabefrist', v.frist ? v.frist + (rest ? ` (${rest.txt.replace('Abgabe ', '')})` : '') : null],
      ['Bieterfragen bis', v.frist_bieterfragen], ['Verfahrensart', v.verfahrensart],
      ['Volumen', v.volumen], ['Leistung', v.leistung],
      ['Konstellation', v.konstellation ? String(v.konstellation).toUpperCase() : null],
      ['Punkte (Passung)', v.score != null ? v.score + ' / 100 — ' + punkteStufe(v.score).wort : null],
    ];
    for (const [k2, w] of paare) if (w) kv.append(el('div', { class: 'k' }, k2), el('div', { class: 'w' }, String(w)));
    sec.append(kv);
    if (Array.isArray(v.referenzen) && v.referenzen.length) {
      sec.append(el('div', { class: 'slbl', style: 'margin-top:10px' }, 'Referenz-Anker'));
      for (const r of v.referenzen) sec.append(el('div', { style: 'font-size:12.5px;margin-bottom:2px' },
        el('b', {}, r.id || ''), r.grund ? ' — ' + r.grund : ''));
      if (v.luecke) sec.append(el('div', { style: 'font-size:12px;color:#8A5606;margin-top:3px' }, 'Lücke: ' + v.luecke));
    }
    const links = el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:10px' });
    if (v.ted_link) links.append(el('a', { class: 'btn ghost vgvlnk', href: v.ted_link, target: '_blank' }, 'TED-Bekanntmachung ↗'));
    if (v.portal_link) links.append(el('a', { class: 'btn ghost vgvlnk', href: v.portal_link, target: '_blank' }, (v.portal || 'Portal') + ' / Unterlagen ↗'));
    if (links.childNodes.length) sec.append(links);
    if (v.ordner) sec.append(el('div', { style: 'display:flex;gap:8px;align-items:center;margin-top:8px;font-size:12px;color:#75756E' },
      el('span', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, v.ordner),
      el('button', { class: 'btn ghost', style: 'font-size:11px;padding:3px 9px;flex:none', onclick: () => navigator.clipboard.writeText(v.ordner) }, 'Pfad kopieren')));
    // Heruntergeladene Portal-Dateien + Vollstaendigkeit
    const dat = Array.isArray(v.dateien) ? v.dateien : [];
    const kopf = el('div', { class: 'slbl', style: 'margin-top:12px;display:flex;gap:8px;align-items:center' },
      `Unterlagen aus dem Portal (${dat.length})`,
      v.vollstaendig ? el('span', { style: 'color:#3C5D1E;font-weight:700;font-size:11px' }, '✓ vollständig')
        : el('span', { style: 'color:#B4540A;font-weight:700;font-size:11px' }, ico('alert'), 'unvollständig'));
    sec.append(kopf);
    if (!v.vollstaendig && v.fehlend) sec.append(el('div', { style: 'font-size:12px;color:#B4540A;margin-bottom:5px' }, 'Fehlt: ' + v.fehlend));
    if (dat.length) {
      const box = el('div', { class: 'vgvdat' });
      for (const f2 of dat) box.append(el('div', {}, ico('file'), (f2.name || f2) + (f2.kb ? ` (${f2.kb} KB)` : '')));
      sec.append(box);
    }
    // Analyse-Dateien (Agent-Anhaenge) direkt oeffnen
    const ana = (d.anhaenge || []).filter((a2) => /(^|\d_)(VGV_?Analyse|Referenz_?Analyse|TERMINE)/i.test(a2.name));
    if (ana.length) {
      const row2 = el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:12px' });
      for (const a2 of ana.slice(0, 3)) row2.append(el('button', { class: 'btn', onclick: () => oeffneAnhaenge([a2]) },
        /TERMINE/i.test(a2.name) ? 'Termine' : /Referenz/i.test(a2.name) ? 'Referenzen' : 'Analyse'));
      if (ana.length > 1) row2.append(el('button', { class: 'btn lime', onclick: () => oeffneAnhaenge(ana.slice(0, 3)) }, `Alle ${Math.min(ana.length, 3)} öffnen`));
      sec.append(row2);
    }
    dinfo.append(sec);
  }

  // Ticket (Migration 246/247): Claude legt Aufträge per MCP als Ticket an — Problem, Kontext,
  // Definition of Done. Die DoD-Punkte sind Unterpunkte mit art 'dod' und stehen nur hier.
  if (d.ticket_status) {
    const TS = { offen: 'Offen', in_arbeit: 'In Arbeit', rueckfrage: 'Rückfrage', pruefen: 'Zur Prüfung', erledigt: 'Erledigt' };
    const sec = el('div', { class: 'dsec' });
    sec.append(el('div', { class: 'slbl' }, `Ticket ${d.schluessel} · ${TS[d.ticket_status] || d.ticket_status}`));
    if (d.problem) sec.append(el('div', { class: 'slbl', style: 'margin-top:6px' }, 'Problem'), el('div', { class: 'feldtext lesen' }, d.problem));
    if (d.ursache) sec.append(el('div', { class: 'slbl', style: 'margin-top:10px' }, 'Ursache'), el('div', { class: 'feldtext lesen' }, d.ursache));
    if (d.kontext) sec.append(el('div', { class: 'slbl', style: 'margin-top:10px' }, 'Kontext'), ...feldFaltung(el('div', { class: 'feldtext lesen' }, d.kontext), d.kontext, 'kontext-' + d.id));
    const dod = d.unterpunkte.filter((u) => u.art === 'dod');
    if (dod.length) {
      sec.append(el('div', { class: 'slbl', style: 'margin-top:10px' }, `Definition of Done (${dod.filter((u) => u.erledigt).length}/${dod.length})`));
      const li = el('div', { class: 'subliste' });
      for (const u of dod) li.append(el('div', { class: 'sub' },
        el('input', { type: 'checkbox', ...(u.erledigt ? { checked: '' } : {}), onchange: async (e) => { await mut('unterpunkt_setzen',{ unterpunkt_id: u.id, erledigt: e.target.checked }); await openCard(d.id); } }),
        el('span', { style: u.erledigt ? 'text-decoration:line-through;color:#8A8A83' : '' }, u.text)));
      sec.append(li);
    }
    dinfo.append(sec);
  }

  // Rueckfragen — Sammel-Modus (Marcels Wunsch 24.07.): Antworten zwischenspeichern
  // ('entwurf', Agent wartet weiter), Dateien in Ruhe anhaengen, erst "Losschicken" laesst
  // den Agenten weiterarbeiten. Telefon-Antworten bleiben sofort final.
  const offene = (d.rueckfragen || []).filter((f) => f.status === 'offen' || f.status === 'entwurf');
  const beantwortete = (d.rueckfragen || []).filter((f) => f.status === 'beantwortet' || f.status === 'uebersprungen');
  if (offene.length) {
    const sec = el('div', { class: 'dsec rfsec' });
    sec.append(el('div', { class: 'slbl' }, `${offene.length} Frage${offene.length > 1 ? 'n' : ''} — Antworten sammeln, dann losschicken`));
    const inputs = [];
    offene.forEach((f, i) => {
      sec.append(el('div', { class: 'frage' }, `${i + 1}. ${f.frage}`,
        f.status === 'entwurf' ? el('span', { style: 'font-size:11px;color:#5A6E1E;font-weight:700' }, ' zwischengespeichert') : ''));
      const inp = el('input', { placeholder: 'Deine Antwort…' });
      inp.value = f.antwort || '';
      inputs.push({ f, inp }); sec.append(inp);
      if (f.status === 'offen') sec.append(el('button', { style: 'font-size:11.5px;color:#8A5606;margin:4px 0 8px', onclick: async () => { await mut('rueckfrage_antworten',{ rueckfrage_id: f.id, antwort: 'ueberspringen' }); await openCard(d.id); await ladeBoard(); } }, 'Überspringen'));
    });
    const speichereEntwuerfe = async () => {
      for (const { f, inp } of inputs) if (inp.value.trim() && inp.value.trim() !== (f.antwort || '')) {
        const r = await lotse('rueckfrage_entwurf', { rueckfrage_id: f.id, antwort: inp.value.trim() });
        if (r.fehler) uiHinweis(r.fehler);
      }
    };
    const rowB = el('div', { style: 'display:flex;gap:9px;margin-top:10px;flex-wrap:wrap' });
    rowB.append(el('button', { class: 'btn warn', onclick: async () => {
      await speichereEntwuerfe();
      const r = await lotse('rueckfragen_absenden', { todo_id: d.id });
      if (r.fehler) uiHinweis(r.fehler);
      await openCard(d.id); await ladeBoard();
    } }, 'Losschicken – Agent arbeitet weiter'));
    rowB.append(el('button', { class: 'btn ghost', onclick: async () => {
      await speichereEntwuerfe();
      await openCard(d.id); await ladeBoard();
    } }, 'Zwischenspeichern'));
    sec.append(rowB);
    sec.append(el('div', { style: 'font-size:11.5px;color:#8A5606;margin-top:8px' }, 'Zwischengespeichert = der Agent wartet noch. Häng unten in Ruhe Dateien an – er bekommt sie beim Weiterarbeiten mit. Erst „Losschicken" lässt ihn weitermachen.'));
    dinfo.append(sec);
  }
  if (beantwortete.length) {
    const sec = el('div', { class: 'dsec' });
    sec.append(el('div', { class: 'slbl' }, 'Beantwortete Rückfragen'));
    for (const f of beantwortete) sec.append(
      el('div', { style: 'font-size:12.5px;color:#75756E;margin-bottom:2px' }, f.frage),
      el('div', { style: 'font-size:13px;margin-bottom:8px' }, '→ ' + (f.antwort || 'übersprungen')));
    dinfo.append(sec);
  }

  // Ergebnis
  if (d.agent_ergebnis && (st === 'fertig' || st === 'fehlgeschlagen' || !st)) {
    const sec = el('div', { class: 'dsec' });
    sec.append(el('div', { class: 'slbl' }, d.beobachten ? 'Aufbereitung (beobachtet)' : 'Ergebnis'));
    sec.append(...feldFaltung(el('div', { class: 'feldtext lesen' }, d.agent_ergebnis), d.agent_ergebnis, 'ergebnis-' + d.id));
    const m = d.agent_ergebnis.match(/Datei abgelegt:\s*([^\n—]+)/);
    if (m) sec.append(el('button', { class: 'btn ghost', style: 'margin-top:10px', onclick: () => { navigator.clipboard.writeText(m[1].trim()); } }, 'Datei-Pfad kopieren'));
    dinfo.append(sec);
  }

  // Unterpunkte (ohne die DoD-Punkte eines Tickets, die stehen oben im Ticket)
  const ups = d.unterpunkte.filter((u) => u.art !== 'dod');
  const su = el('div', { class: 'dsec' });
  // Leere Sektionen zeigen kein Label — nur die schlanke Hinzufuegen-Zeile (Redesign 10.08.).
  // Bei einem Ticket sind die Schritte das Vorgehen (Migration 248).
  if (ups.length) su.append(el('div', { class: 'slbl' }, `${d.ticket_status ? 'Vorgehen' : 'Unterpunkte'} (${ups.filter(u => u.erledigt).length}/${ups.length})`));
  // Redesign 16.09.: die Punkte stehen in einer umrandeten Liste mit Trennlinie je Zeile.
  // Vorher lagen sie ohne Abgrenzung untereinander und lasen sich wie ein Absatz.
  const suListe = el('div', { class: 'subliste' });
  if (ups.length) su.append(suListe);
  for (const u of ups) {
    suListe.append(el('div', { class: 'sub' },
      el('input', { type: 'checkbox', ...(u.erledigt ? { checked: '' } : {}), onchange: async (e) => { await mut('unterpunkt_setzen',{ unterpunkt_id: u.id, erledigt: e.target.checked }); await openCard(d.id); } }),
      el('span', { style: u.erledigt ? 'text-decoration:line-through;color:#8A8A83' : '' }, u.text),
      el('button', { class: 'del', onclick: async () => { await mut('unterpunkt_loeschen',{ unterpunkt_id: u.id }); await openCard(d.id); } }, '✕')));
  }
  const addU = el('div', { class: 'inline-add' });
  const uInp = el('input', { placeholder: 'Unterpunkt hinzufügen…', onkeydown: async (e) => { if (e.key === 'Enter' && uInp.value.trim()) { await mut('unterpunkt_anlegen',{ todo_id: d.id, text: uInp.value.trim() }); await openCard(d.id); } } });
  addU.append(uInp); su.append(addU); dinfo.append(su);

  // Personen
  const sp2 = el('div', { class: 'dsec' });
  sp2.append(el('div', { class: 'slbl' }, 'Personen'));
  for (const p of d.zugewiesen) sp2.append(el('span', { class: 'pill' },
    el('span', { class: 'av', style: 'width:16px;height:16px;border-radius:50%;color:#fff;font-size:8px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;background:' + avColor(p) }, initialen(personName(p))),
    personName(p), el('button', { style: 'color:#9A9A93', onclick: async () => { await mut('todo_zuweisen',{ todo_id: d.id, person: p, an: false }); await openCard(d.id); await ladeBoard(); } }, '✕')));
  sp2.append(el('button', { class: 'btn ghost', style: 'font-size:12px;padding:5px 11px', onclick: (e) => {
    const kandidaten = personListe().filter((p) => !d.zugewiesen.includes(p.kurz));
    if (!kandidaten.length) return;
    ctxMenu(e.clientX, e.clientY, kandidaten.map((p) => ({ txt: p.name, do: async () => { await mut('todo_zuweisen',{ todo_id: d.id, person: p.kurz, an: true }); await openCard(d.id); await ladeBoard(); } })));
  } }, '+ Person')); dinfo.append(sp2);

  // Anhaenge — Bild und PDF zeigen sich als Vorschau, statt erst nach dem Herunterladen
  // (Marcel, 25.08.). Ablegen geht per Drag&Drop auf das ganze Blatt.
  const sa = el('div', { class: 'dsec' });
  // Umschalter (17.09., Marcel): Karten-Dateien und Vergabeunterlagen sind zweierlei.
  // Die einen haengen an der Karte, die anderen liegen im Verfahrensordner auf N: --
  // und weil kein Portal sie zuverlaessig hergibt, muss man sie hier auch selbst
  // einraeumen koennen.
  const vgvDateien = (d.vgv && Array.isArray(d.vgv.dateien)) ? d.vgv.dateien : [];
  const reiter = d.vgv ? (S.dateiReiter || 'karte') : 'karte';
  if (d.vgv) {
    const um = el('div', { class: 'dumschalt' });
    const knopf = (id, txt, n, art) => el('button', {
      class: 'dabtab' + (reiter === id ? ' an' : '') + (art ? ' ' + art : ''),
      onclick: () => { S.dateiReiter = id; renderDrawer(); },
    }, txt, el('span', { class: 'dabn' }, String(n)));
    um.append(
      knopf('karte', 'Dateien an der Karte', d.anhaenge.length, ''),
      knopf('vgv', 'VgV-Unterlagen', vgvDateien.length, vgvDateien.length ? 'voll' : 'leer'));
    sa.append(um);
  } else {
    sa.append(el('div', { class: 'slbl' }, 'Dateien'));
  }
  if (reiter === 'vgv') { sa.append(vgvUnterlagenTeil(d, vgvDateien)); dinfo.append(sa); }
  else {
  const vorschaubar = d.anhaenge.filter((a) => istBild(a.name) || istPdf(a.name));
  if (vorschaubar.length) {
    const grid = el('div', { class: 'anhgrid' });
    for (const a of vorschaubar) grid.append(anhangKachel(a));
    sa.append(grid);
  }
  const saListe = el('div', { class: 'subliste' });
  if (d.anhaenge.length) sa.append(saListe);
  for (const a of d.anhaenge) saListe.append(el('div', { class: 'sub' },
    el('a', { href: '#', style: 'color:#1C1C1A;font-weight:500', onclick: async (e) => {
      e.preventDefault();
      if (istBild(a.name) || istPdf(a.name)) anhangGross(a); else await downloadAnhang(a);
    } }, ico(istBild(a.name) ? 'bild' : istPdf(a.name) ? 'file' : 'clip'), a.name),
    el('span', { style: 'color:#9A9A93;font-size:11.5px' }, a.groesse ? Math.round(a.groesse / 1024) + ' KB' : ''),
    el('button', { class: 'del', onclick: async () => { await mut('anhang_loeschen',{ anhang_id: a.id }); await openCard(d.id); } }, '✕')));
  const fileInp = el('input', { type: 'file', multiple: '', style: 'display:none',
    onchange: (e) => { const dateien = e.target.files; e.target.value = ''; ladeDateienHoch(dateien, d.id); } });
  sa.append(fileInp,
    el('div', { class: 'ablage', onclick: () => fileInp.click() }, 'Dateien hierher ziehen oder klicken zum Auswählen'),
    el('div', { id: 'anh-status', style: 'font-size:11.5px;color:#75756E;margin-top:6px' }));
  dinfo.append(sa);
  }

  // Kommentare -- der Chat. Eigene, feste linke Spalte (Redesign 26.08.): der Kopf
  // der Spalte traegt die Ueberschrift, darum entfällt das fruehere Inline-Label.
  const sk = el('div', { class: 'dchat-verlauf' });
  if (!d.kommentare.length) sk.append(el('div', { class: 'dchat-leer' },
    'Schreib hier — Tony antwortet und kann an dieser Karte alles: nachsehen, Unterpunkte, Fristen, Dateien anlegen. Mit @Name schreibst du nur einem Kollegen.'));
  // Chat wie WhatsApp (Marcel, 03.11.): Tagestrenner statt Datum an jeder Nachricht, die
  // Uhrzeit klein unten in der Blase, der Name nur ueber fremden Nachrichten und nur einmal
  // je Folge -- wer mehrmals hintereinander schreibt, bekommt keinen neuen Kopf.
  const tagTxt = (iso) => {
    const t = new Date(iso), heute = new Date(), gestern = new Date();
    gestern.setDate(heute.getDate() - 1);
    if (t.toDateString() === heute.toDateString()) return 'Heute';
    if (t.toDateString() === gestern.toDateString()) return 'Gestern';
    return t.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit',
      ...(t.getFullYear() !== heute.getFullYear() ? { year: 'numeric' } : {}) });
  };
  const uhr = (iso) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  let vorige = null;
  for (const k of d.kommentare) {
    const tag = tagTxt(k.am);
    if (!vorige || tagTxt(vorige.am) !== tag) { sk.append(el('div', { class: 'dchat-tag' }, el('span', {}, tag))); vorige = null; }
    const folge = vorige && vorige.von === k.von && new Date(k.am) - new Date(vorige.am) < 10 * 60000;
    vorige = k;
    const kopf = !k.meiner && !folge ? el('div', { class: 'von' }, komAbsender(k)) : null;
    const fuss = el('div', { class: 'fuss' });
    // Eigene Kommentare korrigieren und wegnehmen. Stift und Kreuz erscheinen erst beim
    // Hovern (Marcel, 25.08.) und sitzen seit 03.11. neben der Uhrzeit in der Blase.
    // Sie tragen ein title, damit die Bedeutung nicht am Symbol allein haengt.
    if (k.meiner && !k.wartet) {
      fuss.append(el('button', { class: 'edit', title: 'Kommentar bearbeiten', onclick: async () => {
        const neu = await uiEingabe('Kommentar bearbeiten:', k.text, { mehrzeilig: true });
        if (neu === null || !neu.trim() || neu.trim() === k.text) return;
        const r = await mut('kommentar_bearbeiten', { kommentar_id: k.id, text: neu.trim() });
        if (r && r.ok) await openCard(d.id);
      } }, ico('pencil')));
      fuss.append(el('button', { class: 'del', title: 'Kommentar löschen', onclick: async () => {
        if (!await uiFrage('Diesen Kommentar löschen?')) return;
        const r = await mut('kommentar_loeschen', { kommentar_id: k.id });
        if (r && r.ok) { await openCard(d.id); await ladeBoard(); }
      } }, '✕'));
    }
    fuss.append(el('span', { class: 'zeit', title: new Date(k.am).toLocaleString('de-DE') },
      (k.bearbeitet ? 'bearbeitet · ' : '') + (k.wartet ? 'wird gesendet…' : uhr(k.am))));
    // Eigene Nachrichten rechtsbuendig, alle anderen (Kollegen wie Agent) linksbuendig --
    // das gibt dem Chat sein Richtungsgefuehl. k.meiner traegt die App schon lange.
    const komKlasse = 'kom' + (komIstAgent(k) ? ' kom-agent' : '') + (k.meiner ? ' kom-mine' : '')
      + (folge ? ' kom-folge' : '') + (k.wartet ? ' kom-wartet' : '');
    const komZeile = el('div', { class: komKlasse, 'data-id': k.id }, kopf,
      el('div', { class: 'blase' }, ...chatFaltung(k.text, k.id), fuss));
    // Vorschlag mit Klick-Bestaetigung (Migration 115/116): eine Frist AENDERT eine
    // bestehende Eigenschaft der Karte, darum wirkt sie nie sofort -- der Agent
    // schlaegt vor, ein Mensch entscheidet mit einem Klick. Einmal entschieden bleibt
    // die Zeile stehen (ausgegraut), damit der Verlauf nachvollziehbar bleibt.
    // Beschriftung je Vorschlagsart -- neue Arten (Migration 117: 'folgekarte') brauchen
    // hier nur eine weitere Zeile, nicht noch einen Block wie oben.
    const vorschlagTxt = k.vorschlag_art === 'frist' && k.vorschlag?.datum
      ? 'Frist ' + new Date(k.vorschlag.datum + 'T00:00:00').toLocaleDateString('de-DE')
      : k.vorschlag_art === 'folgekarte' && k.vorschlag?.titel
        ? 'Folgekarte „' + k.vorschlag.titel + '“'
        : null;
    if (vorschlagTxt) {
      if (!k.vorschlag_status) {
        const zeile = el('div', { class: 'vorschlagzeile' },
          el('span', {}, vorschlagTxt + ' übernehmen?'));
        const entscheiden = async (annehmen) => {
          zeile.querySelectorAll('button').forEach((b) => { b.disabled = true; });
          const r = await mut('vorschlag_entscheiden', { kommentar_id: k.id, annehmen });
          if (r && r.ok) { await openCard(d.id); await ladeBoard(); }
          else zeile.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        };
        zeile.append(
          el('button', { class: 'btn', style: 'padding:3px 11px;font-size:12px', onclick: () => entscheiden(true) }, 'Übernehmen'),
          el('button', { class: 'btn ghost', style: 'padding:3px 11px;font-size:12px', onclick: () => entscheiden(false) }, 'Ablehnen'));
        komZeile.append(zeile);
      } else {
        komZeile.append(el('div', { class: 'vorschlagzeile entschieden' },
          el('span', {}, vorschlagTxt + ' — ' + (k.vorschlag_status === 'angenommen' ? 'übernommen ✓' : 'abgelehnt'))));
      }
    }
    sk.append(komZeile);
  }
  // Empfangsbestaetigung. Anforderung von Marcel: wenn ich den Agenten anschreibe,
  // muss DIREKT etwas kommen, damit ich weiss, dass er was macht. Die Zeile steht
  // sofort beim Absenden da -- also bevor der Server geantwortet hat -- und benennt
  // danach den echten Stand. Bewusst KEIN gespeicherter Kommentar: ein "bin dran"
  // in jedem Strang waere nach einer Woche nur noch Muell in der Historie.
  const zurufOffen = S.zuruf && S.zuruf.todoId === d.id;
  if (zurufOffen || statusVon(d) === 'arbeitet') {
    const wartet = Math.round((Date.now() - (S.zuruf?.seit || Date.now())) / 1000);
    // "arbeitet" statt "schreibt" (Marcel, 26.08.): der Agent liest und sucht die meiste
    // Zeit -- geschrieben wird erst ganz am Ende. "schreibt" verspricht eine Antwort in
    // der naechsten Sekunde und laesst 40s Wartezeit wie einen Fehler aussehen.
    const was = d.agent_status === 'laeuft' ? 'arbeitet…'
      : d.agent_status === 'wartet_info' ? 'hat eine Rückfrage an dich — siehe oben'
      : d.agent_status === 'wartet' ? 'hat den Auftrag angenommen und fängt gleich an'
      : wartet > 25 ? 'nimmt den Auftrag an — dauert heute länger als sonst'
      : 'hat deinen Zuruf bekommen';
    sk.append(el('div', { class: 'agenttippt' },
      el('span', { class: 'punkte' }, '•••'),
      el('span', {}, 'Agent ' + was),
      wartet > 3 ? el('small', { style: 'color:#9A9A93' }, ' ' + wartet + ' Sek.') : '',
      // Fortschritt live (A5): der Runner schreibt je Werkzeugaufruf, was der Agent gerade tut
      // ("liest Vergabevorschlag_WDVS.pdf"); nach dem Lauf ist das Feld wieder leer.
      d.agent_status === 'laeuft' && d.agent_fortschritt ? el('div', { class: 'fortschritt' }, d.agent_fortschritt) : '',
      // Arbeitsweg (Marcel, 11.09.): nicht nur WAS gerade laeuft, sondern der Weg dahin --
      // Schritt fuer Schritt mit Sekunde, dazu der Vergleich mit der ueblichen Dauer.
      arbeitsweg(d)));
  }
  const addK = el('div', { class: 'dchat-eingabe' });
  const senden = async () => {
    const txt = kInp.value.trim(); if (!txt) return;
    kInp.value = ''; S.komEntwurf = '';
    kInp.style.height = 'auto';   // mitgewachsenes Feld wieder auf eine Zeile
    // Sofort zeigen wie WhatsApp: die Nachricht steht als "wird gesendet…" im Verlauf,
    // bevor der Server antwortet. Scheitert das Senden, kommt der Text ins Feld zurueck.
    const platzhalter = { id: 'neu-' + Date.now(), von: '', text: txt, meiner: true, wartet: true,
      am: new Date().toISOString() };
    S.detail.kommentare = [...(S.detail.kommentare || []), platzhalter];
    S.komNeu = true;
    renderDrawer();
    document.getElementById('kom-inp')?.focus();
    const r = await mut('kommentar_anlegen', { todo_id: d.id, text: txt });
    if (!r || r.fehler) {
      if (S.detail?.id === d.id) {
        S.detail.kommentare = S.detail.kommentare.filter((k) => k !== platzhalter);
        S.komEntwurf = txt; renderDrawer();
      }
      return;
    }
    await openCard(d.id); await ladeBoard();
  };
  // Mehrzeiliges Eingabefeld, das mitwaechst (Marcel, 26.08.: "passt sich nicht der
  // Masse an Text an, ich muss mit der Pfeiltaste durchzippen"). Aufgebaut wie das
  // Claude-Chatfenster: Enter sendet, Shift+Enter macht einen Absatz, die Hoehe folgt
  // dem Text bis zu einer Deckelung -- danach scrollt das Feld selbst, statt den
  // halben Chat zu verdraengen.
  const kInp = el('textarea', { id: 'kom-inp', rows: '1',
    placeholder: 'Nachricht…  @Name benachrichtigt einen Kollegen',
    oninput: () => { S.komEntwurf = kInp.value; hoeheAnpassen(); },
    onkeydown: (e) => {
      // Waehrend die @-Vorschlagsliste offen ist, gehoert Enter der Auswahl.
      if (e.key === 'Enter' && !e.shiftKey && !document.querySelector('.mention, .mwahl')) { e.preventDefault(); senden(); }
    } });
  const hoeheAnpassen = () => {
    kInp.style.height = 'auto';                       // erst zurueck, sonst waechst es nur
    kInp.style.height = Math.min(kInp.scrollHeight, 180) + 'px';
  };
  kInp.value = S.komEntwurf || '';
  mentionHilfe(kInp);
  const atKnopf = el('button', { class: 'dchat-at', title: 'Kollegen erwähnen', 'aria-label': 'Kollegen erwähnen',
    onclick: () => mentionWahl(atKnopf, kInp, d) }, '@');
  addK.append(atKnopf, kInp, el('button', { class: 'btn', title: 'Senden (Enter) · Shift+Enter macht einen Absatz', onclick: senden }, 'Senden'));
  // Nach dem Einhaengen messen: vorher ist scrollHeight 0.
  setTimeout(hoeheAnpassen);
  dchat.append(el('div', { class: 'dchat-kopf' }, 'Kommentare',
    el('span', { class: 'dchat-hinweis' }, 'Claude liest sie über den MCP')), sk, addK);

  // Verlauf
  if ((d.verlauf || []).length) {
    const sv = el('div', { class: 'dsec' });
    sv.append(el('div', { class: 'slbl' }, 'Verlauf'));
    const WAS = { erstellt: 'Erstellt', rueckfragen: 'Rückfragen', gemeldet: 'Per Anruf gemeldet', erledigt: 'Erledigt' };
    for (const v of d.verlauf) sv.append(el('div', { class: 'vrow' },
      el('span', {}, new Date(v.am).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })),
      el('span', {}, (WAS[v.was] || v.was) + (v.detail ? ' — ' + v.detail : ''))));
    dinfo.append(sv);
  }

  // Aktionen
  const sf = el('div', { class: 'dsec', style: 'display:flex;gap:10px;flex-wrap:wrap;align-items:center' });
  if (d.status === 'offen') {
    sf.append(el('button', { class: 'btn erledigt', onclick: async () => {
      const kom = await uiEingabe('Kommentar zum Abschluss (fließt ins Agenten-Gedächtnis):', '');
      if (kom === null) return;
      await mut('todo_complete',{ todo_id: d.id, kommentar: kom || null });
      closeDrawer(); await ladeBoard();
    } }, 'Mit Kommentar abschließen'));
  }
  // "Neu bewerten" steht an der Stelle des frueheren, toten "Nachbessern" (Marcel 16.09.).
  // Nur bei VgV-Karten mit Verfahrensordner: ohne Unterlagen gibt es nichts neu zu bewerten.
  if (d.status === 'offen' && d.vgv && d.vgv.ordner) {
    sf.append(el('button', { class: 'btn ghost',
      title: 'Die VgV-Analyse mit dem heutigen Stand der Unterlagen noch einmal fahren',
      onclick: () => neuBewertenDialog(d, async () => { await openCard(d.id); }) }, 'Neu bewerten…'));
  }
  // "Nicht relevant" (Loop D): die Begruendung fliesst als Kommentar-Abschluss in die
  // Lernschleife (item_feedback via assistant_todo_abschliessen, Migration 52).
  if (d.status === 'offen' && (d.zuarbeit || d.quelle === 'agent')) {
    sf.append(el('button', { class: 'btn ghost gefahr', onclick: async () => {
      const grund = await uiEingabe('Warum ist das gerade nicht relevant? (fließt ins Agenten-Gedächtnis — er schlägt so etwas dann nicht mehr vor)');
      if (grund === null || !grund.trim()) return;
      await mut('todo_complete', { todo_id: d.id, kommentar: 'NICHT RELEVANT: ' + grund.trim() });
      closeDrawer(); await ladeBoard();
    } }, 'Nicht relevant…'));
  }
  // VgV-Verfahren werden aussortiert, nicht geloescht: der Grund ist das Wertvolle daran.
  if (S.active?.name === 'VgV-Radar' && d.vgv && !d.vgv.papierkorb_ab) {
    sf.append(el('button', { class: 'btn ghost', onclick: () => aussortierDialog(
      { id: d.id, titel: d.titel }, async () => { closeDrawer(); }) }, ico('trash'), 'Aussortieren…'));
  }
  sf.append(el('button', { class: 'btn ghost gefahr', style: 'margin-left:auto', onclick: async () => {
    if (!await uiFrage(`Karte "${d.titel}" endgültig löschen? Unterpunkte, Kommentare und Dateien gehen mit verloren.`)) return;
    const r = await mut('todo_loeschen', { todo_id: d.id });
    if (r && r.ok) { closeDrawer(); await ladeBoard(); }
  } }, 'Löschen'));
  dinfo.append(sf);

  // Marcels Korrektur nach dem ersten Blick (26.08.): Aufgabe links (primaer, mehr
  // Inhalt), Chat rechts wie eine Seitenleiste -- nicht umgekehrt.
  dbody.append(dinfo, dchat);
  dr.append(dkopf, dbody);
  ov.append(dr); root.append(ov);
  // Scroll-Positionen zurueckgeben (siehe oben). Erst NACH dem Einhaengen ins Dokument,
  // vorher sind scrollHeight/clientHeight noch 0.
  if (dinfoScroll) dinfo.scrollTop = dinfoScroll;
  // Neue Nachricht (eigene oder Antwort) gleitet ans Ende; beim Oeffnen steht der Chat sofort
  // unten. Wer aeltere Nachrichten liest, wird nicht weggerissen -- ausser er hat selbst gesendet.
  const neuDa = altChat && (S.komNeu || (S.komAnzahl != null && d.kommentare.length > S.komAnzahl));
  if (chatWarUnten || S.komNeu) {
    if (neuDa && chatScroll != null) { sk.scrollTop = chatScroll; requestAnimationFrame(() => sk.scrollTo({ top: sk.scrollHeight, behavior: 'smooth' })); }
    else sk.scrollTop = sk.scrollHeight;
  } else if (chatScroll) sk.scrollTop = chatScroll;
  S.komNeu = false; S.komAnzahl = d.kommentare.length;
}

// HTML-Anhaenge im neuen Tab ANZEIGEN statt herunterladen (VgV-Analyse-Dateien). Fenster
// synchron im Klick oeffnen (Popup-Blocker), Inhalt nach dem Fetch als Blob-URL setzen.
// VgV-Unterlagen: was im Verfahrensordner auf N: liegt — nicht, was an der Karte haengt.
// Der Ordner ist die Wahrheit; die Karte fuehrt nur die Liste. Weil kein Portal die
// Unterlagen zuverlaessig hergibt (AUMASS/DTVP/Deutsche eVergabe haben keinen Adapter),
// stehen hier die beiden Wege, sie von Hand hereinzuholen.
function vgvUnterlagenTeil(d, dateien) {
  const box = el('div', {});
  const voll = dateien.length > 0;
  const laeuft = (S.laeufe || []).some((l) => l.agent === 'vgv-unterlagen-uebernehmen'
    && ['queued', 'running'].includes(l.status) && (l.todo_id === d.id || l.meta?.todo_id === d.id));

  box.append(el('div', { class: 'dabband ' + (voll ? 'voll' : 'leer') },
    el('b', {}, voll ? dateien.length + ' Datei' + (dateien.length === 1 ? '' : 'en') + ' im Verfahrensordner'
                     : 'Keine Vergabeunterlagen im Verfahrensordner'),
    el('span', {}, voll
      ? (d.vgv.quelle_unterlagen ? 'von Hand eingeräumt' : 'vom Portal geladen')
      : 'Das Portal gibt sie nicht her — lade sie selbst herunter und räume sie hier ein.')));

  if (d.vgv.ordner) box.append(el('div', { class: 'dabpfad', title: d.vgv.ordner }, d.vgv.ordner));

  if (voll) {
    const liste = el('div', { class: 'subliste' });
    for (const f of dateien.slice(0, 60)) liste.append(el('div', { class: 'sub' },
      el('span', { style: 'color:#1C1C1A' }, ico(istPdf(f.name) ? 'file' : 'clip'), f.name),
      el('span', { style: 'color:#9A9A93;font-size:11.5px' }, f.kb ? f.kb + ' KB' : '')));
    box.append(liste);
    if (dateien.length > 60) box.append(el('div', { style: 'font-size:11.5px;color:#75756E;margin-top:4px' },
      '… und ' + (dateien.length - 60) + ' weitere'));
  }

  const anstossen = async (quelle) => {
    const r = await restRpc('assistant_vgv_unterlagen_uebernehmen',
      { p_todo_id: d.id, p_quelle: quelle || null }).catch((e) => ({ fehler: e.message }));
    if (r?.fehler) { uiHinweis(r.fehler); return; }
    uiHinweis('Übernahme läuft — die Dateien wandern in den Verfahrensordner.');
    await openCard(d.id);
  };

  const knoepfe = el('div', { class: 'dabakt' });
  knoepfe.append(el('button', { class: 'btn', disabled: laeuft || undefined, onclick: async () => {
    const pfad = await uiEingabe('Ordner, in dem die heruntergeladenen Unterlagen liegen '
      + '(voller Pfad, z.B. C:\\Users\\m.gutthann\\Downloads\\Kaisheim):');
    if (!pfad?.trim()) return;
    await anstossen(pfad.trim());
  } }, 'Ordner übernehmen…'));
  knoepfe.append(el('button', { class: 'btn ghost', disabled: laeuft || undefined, onclick: () => anstossen(null) },
    'Dateien von der Karte übernehmen' + (d.anhaenge.length ? ' (' + d.anhaenge.length + ')' : '')));
  box.append(knoepfe);
  box.append(el('div', { class: 'dabhint' }, laeuft
    ? 'Die Übernahme läuft gerade — das Ergebnis erscheint als Kommentar im Chat.'
    : 'Der zweite Weg: Dateien im Reiter „Dateien an der Karte" hochladen, dann hier übernehmen. '
      + 'ZIP-Archive werden dabei ausgepackt.'));
  return box;
}

async function oeffneAnhaenge(liste) {
  const wins = liste.map(() => window.open('about:blank'));
  for (let i = 0; i < liste.length; i++) {
    const a = liste[i];
    try {
      const r = await fetch(`${SUPA}/storage/v1/object/todo-anhaenge/${a.pfad}`, {
        headers: { apikey: ANON, Authorization: 'Bearer ' + S.session.access_token } });
      if (!r.ok) throw new Error(r.status);
      const buf = await r.arrayBuffer();
      const typ = a.name.toLowerCase().endsWith('.html') ? 'text/html' : (r.headers.get('content-type') || 'application/octet-stream');
      const u = URL.createObjectURL(new Blob([buf], { type: typ }));
      if (wins[i] && !wins[i].closed) wins[i].location = u; else window.open(u);
      setTimeout(() => URL.revokeObjectURL(u), 60000);
    } catch (e) { if (wins[i] && !wins[i].closed) wins[i].close(); uiHinweis('Öffnen fehlgeschlagen: ' + a.name); }
  }
}

// ---------- Dateien: Vorschau und Ablegen (25.08.) ----------
function istBild(n) { return /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(String(n || '')); }
function istPdf(n) { return /\.pdf$/i.test(String(n || '')); }
// Die Storage will den Anmelde-Kopf sehen, den ein <img src="…"> nicht mitschicken kann.
// Also holen wir die Datei einmal und merken uns ihre Blob-Adresse fuer diese Sitzung.
const anhangUrls = new Map();
async function anhangUrl(a) {
  if (anhangUrls.has(a.pfad)) return anhangUrls.get(a.pfad);
  const r = await fetch(`${SUPA}/storage/v1/object/todo-anhaenge/${a.pfad}`, {
    headers: { apikey: ANON, Authorization: 'Bearer ' + S.session.access_token } });
  if (!r.ok) throw new Error('Datei nicht abrufbar');
  const typ = istPdf(a.name) ? 'application/pdf' : (r.headers.get('content-type') || 'application/octet-stream');
  const u = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: typ }));
  anhangUrls.set(a.pfad, u);
  return u;
}
function anhangKachel(a) {
  const vs = el('div', { class: 'vs' }, el('span', { class: 'lade' }, 'lädt…'));
  const k = el('div', { class: 'anhkachel', title: a.name, onclick: () => anhangGross(a) },
    vs, el('div', { class: 'nm' }, a.name));
  anhangUrl(a).then((u) => {
    vs.innerHTML = '';
    vs.append(istBild(a.name)
      ? el('img', { src: u, alt: a.name })
      : el('iframe', { src: u + '#toolbar=0&navpanes=0&scrollbar=0&view=FitH', tabindex: '-1' }));
  }).catch(() => { vs.innerHTML = ''; vs.append(el('span', { class: 'lade' }, 'Vorschau nicht möglich')); });
  return k;
}
// Grosse Ansicht ueber dem Karten-Detail: Bild als Bild, PDF im Betrachter des Browsers.
function anhangGross(a) {
  const inhalt = el('div', { class: 'lbinhalt' }, 'Lädt…');
  const zu = () => { removeEventListener('keydown', taste, true); ov.remove(); };
  const taste = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); zu(); } };
  const ov = el('div', { class: 'overlay lightbox', onclick: (e) => { if (e.target === ov) zu(); } },
    el('div', { class: 'lbbox' },
      el('div', { class: 'lbkopf' },
        el('span', { class: 'nm' }, a.name),
        el('button', { class: 'btn ghost', onclick: () => downloadAnhang(a) }, 'Herunterladen'),
        el('button', { class: 'btn ghost', onclick: zu }, 'Schließen')),
      inhalt));
  document.body.append(ov);
  addEventListener('keydown', taste, true);
  anhangUrl(a).then((u) => {
    inhalt.innerHTML = '';
    inhalt.append(istBild(a.name) ? el('img', { src: u, alt: a.name }) : el('iframe', { src: u }));
  }).catch((e) => { inhalt.textContent = 'Konnte nicht geladen werden: ' + e.message; });
}
// Hochladen: mehrere Dateien am Stueck, mit Fortschritt unter der Dateiliste.
let anhangZaehler = 0;
// Datei -> base64. FileReader statt btoa(String.fromCharCode(...)): letzteres sprengt
// bei groesseren Dateien den Aufrufstapel.
function dateiAlsBase64(f) {
  return new Promise((fertig, schief) => {
    const r = new FileReader();
    r.onload = () => fertig(String(r.result).split(',')[1] || '');
    r.onerror = () => schief(new Error('Datei liess sich nicht lesen'));
    r.readAsDataURL(f);
  });
}

// Der OBJEKTSCHLUESSEL im Storage muss ASCII sein: Supabase lehnt Umlaute mit
// 400 {"error":"InvalidKey"} ab. Der Runner weiss das seit dem 09.09. (runner/anhang_schluessel.mjs);
// hier im Browser stand weiter die alte Fassung, die Umlaute ausdruecklich BEHIELT — jeder
// Anhang mit Umlaut im Namen scheiterte damit still, auch ueber den Rueckfallweg (gemessen 21.09.).
// Der ANGEZEIGTE Name in todo_anhaenge.name bleibt unveraendert mit echten Umlauten.
function asciiSchluessel(name) {
  const s = String(name)
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
    .replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w.\- ]/g, '_')
    .replace(/_{3,}/g, '__')
    .trim();
  return (/[A-Za-z0-9]/.test(s) ? s : 'datei').slice(0, 180);
}

async function ladeDateienHoch(dateien, todoId) {
  const liste = Array.from(dateien || []); if (!liste.length) return;
  const box = document.getElementById('anh-status');
  let n = 0;
  for (const f of liste) {
    n++;
    if (box) box.textContent = `Lädt hoch (${n}/${liste.length}): ${f.name}`;
    const pfad = `${todoId}/${Date.now()}_${++anhangZaehler}_${asciiSchluessel(f.name)}`;
    // Der Upload laeuft am Lotsen VORBEI direkt in den Speicher — und war darum der
    // einzige Weg ohne Token-Erneuerung. Ein Supabase-Zugangstoken laeuft nach einer
    // Stunde ab: wer das Board lange offen hat, konnte weiter Karten und Kommentare
    // schreiben (lotse() erneuert selbst), aber keine Datei mehr anhaengen. Die Meldung
    // dazu nannte keinen Grund. Beides ist hier behoben.
    const hochladen = () => fetch(`${SUPA}/storage/v1/object/todo-anhaenge/${encodeURI(pfad)}`, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: 'Bearer ' + (S.session?.access_token || ''),
        'x-upsert': 'true', 'Content-Type': f.type || 'application/octet-stream' },
      body: f });
    let up;
    try {
      up = await hochladen();
      if (up.status === 401 || up.status === 403) { if (await authRefresh()) up = await hochladen(); }
    } catch (e) { up = { ok: false, status: 0, text: async () => e.message || 'Netzwerkfehler' }; }
    if (!up.ok) {
      // Rueckfallweg: ueber den Lotsen, der mit dem Dienstschluessel arbeitet und
      // deshalb nicht davon abhaengt, wie alt die Browser-Sitzung gerade ist.
      if (f.size <= 12 * 1024 * 1024) {
        if (box) box.textContent = `Zweiter Versuch (${n}/${liste.length}): ${f.name}`;
        try {
          const b64 = await dateiAlsBase64(f);
          const r2 = await lotse('anhang_upload', { todo_id: todoId, name: f.name, mime: f.type || '', base64: b64 });
          if (r2 && !r2.fehler) { if (box) box.textContent = ''; continue; }
          var lotseFehler = r2 && r2.fehler;
        } catch (e) { var lotseFehler = e.message; }
      }
      let grund = '';
      try { const j = JSON.parse(await up.text()); grund = j.message || j.error || ''; } catch {}
      if (box) box.textContent = '';
      uiHinweis(`Upload fehlgeschlagen: ${f.name}`
        + (up.status ? ` (${up.status}${grund ? ' — ' + grund : ''})` : ' — keine Verbindung')
        + (typeof lotseFehler === 'string' && lotseFehler ? ` — auch über den Lotsen nicht: ${lotseFehler}` : ''));
      return;
    }
    await mut('anhang_registrieren', { todo_id: todoId, pfad, name: f.name, groesse: f.size });
  }
  if (box) box.textContent = '';
  await openCard(todoId); await ladeBoard();
}

async function downloadAnhang(a) {
  const r = await fetch(`${SUPA}/storage/v1/object/todo-anhaenge/${a.pfad}`, {
    headers: { apikey: ANON, Authorization: 'Bearer ' + S.session.access_token } });
  if (!r.ok) { uiHinweis('Download fehlgeschlagen'); return; }
  const blob = await r.blob();
  const u = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = u; link.download = a.name; link.click();
  setTimeout(() => URL.revokeObjectURL(u), 5000);
}

// ---------- Login + Start ----------
// ---------- Sprach-Knopf: Live-Moderator (voice/BAUPLAN.md, Paket C) ----------
// Ein Klick verbindet das Mikrofon per WebRTC mit GPT-Live; die Edge Function live-session
// handelt die Sitzung aus (OpenAI-Schluessel bleibt dort). Denken tut der Moderator nicht
// selbst: bei 'session.delegation.created' fragt der Browser live-backend und reicht die
// Antwort als 'session.commentary.append' zurueck. Zweiter Klick beendet.
const LIVE_SESSION = SUPA + '/functions/v1/live-session';
const LIVE_BACKEND = SUPA + '/functions/v1/live-backend';
const LIVE_NACHBEREITUNG = SUPA + '/functions/v1/live-nachbereitung';

function liveKnopf() {
  const z = S.live?.zustand || 'aus';
  return el('button', { class: 'micbtn ' + z, id: 'micbtn',
    title: z === 'aus' ? 'Mit dem Moderator sprechen' : 'Gespräch beenden',
    onclick: () => (z === 'aus' ? liveStart() : liveEnde()) },
  el('span', { class: 'mdot' }), ico('mic'), { aus: 'Moderator', verbindet: 'verbindet…', spricht: 'spricht' }[z]);
}
function liveProjekt() { return S.detail?.projekt || (S.active?.typ === 'projekt' ? S.active.name : undefined); }
function liveZustand(z) {
  if (S.live) S.live.zustand = z;
  document.getElementById('micbtn')?.replaceWith(liveKnopf());
  liveFenster();
}

// Kleines Fenster unten rechts: was gesagt wird, was das Backend liefert, was schiefgeht.
// Steht ausserhalb der Topbar, damit ein Neuzeichnen des Boards es nicht wegwischt.
function liveFenster() {
  let p = document.getElementById('live-panel');
  if (!S.live) { p?.remove(); return; }
  if (!p) { p = el('div', { class: 'livepanel', id: 'live-panel' }); document.body.appendChild(p); }
  const z = S.live.zustand;
  p.innerHTML = '';
  const kopf = el('div', { class: 'lkopf' }, el('b', {}, 'Moderator'),
    el('span', { class: 'lstat' }, { aus: 'beendet', verbindet: 'verbindet …', spricht: 'hört zu' }[z]));
  kopf.append(el('button', { class: 'lhand' + (handmausGewuenscht() ? ' an' : ''), id: 'lhand',
    title: handmausGewuenscht() ? 'Klick schaltet die Handmaus aus' : 'Klick schaltet die Handmaus ein (Maus per Hand vor der Kamera, nur auf PCs mit Handmaus-Helfer)',
    onclick: handmausUmschalten }, handmausText()));
  if (z === 'aus') kopf.append(el('button', { class: 'lzu', title: 'Fenster schließen', onclick: () => { S.live = null; liveFenster(); } }, '×'));
  p.append(kopf);
  const liste = el('div', { class: 'lliste' });
  if (!S.live.zeilen.length) liste.append(el('div', { class: 'lleer' }, 'Sprich einfach los — hier steht mit, was gesagt wird.'));
  const WER = { nutzer: 'Du', assistent: 'Moderator', backend: 'Backend', hinweis: 'Hinweis', fehler: 'Fehler', ruecknahme: 'Karte', bildschirm: 'Bildschirm' };
  for (const zl of S.live.zeilen) {
    const zeile = el('div', { class: 'lzeile ' + zl.rolle },
      el('span', { class: 'lzeit' }, zl.zeit), el('span', { class: 'lwer' }, WER[zl.rolle]), el('span', { class: 'ltxt' }, zl.text));
    if (zl.ruecknahme && !zl.ruecknahme.erledigt) {
      zeile.append(el('button', { class: 'lzurueck', onclick: () => liveRuecknahme(zl) },
        zl.ruecknahme.laeuft ? 'nimmt zurück …' : 'Rückgängig'));
    }
    liste.append(zeile);
  }
  p.append(liste);
  liste.scrollTop = liste.scrollHeight;
}
// GPT-Live schickt Transkripte NUR als Wortstuecke (session.input_transcript.delta /
// session.output_transcript.delta mit start_ms/end_ms), nie ein abschliessendes Ereignis
// (gemessen 11.09.). Ein Stueck haengt an den letzten Zug derselben Rolle, wenn es
// nahtlos anschliesst; eine Pause ab 2,5 s ist ein neuer Zug.
function liveZeile(rolle, text, ev) {
  if (!S.live) return; // aus dem Chat gerufen: kein Gespraechsfenster offen
  const zl = S.live.zeilen;
  // Wortstücke hängen an der letzten Gesprächszeile, auch wenn Schnellbahn oder Bildschirm
  // dazwischen eine Zeile geschrieben haben -- sonst zählt der Rest des Satzes als neuer Satz.
  const letzte = ev ? [...zl].reverse().find((z) => z.rolle === 'nutzer' || z.rolle === 'assistent') : zl[zl.length - 1];
  if (ev && letzte && letzte.rolle === rolle && letzte.bis != null && ev.start_ms - letzte.bis <= 2500) {
    letzte.text += text; letzte.bis = ev.end_ms;
  } else zl.push({ rolle, text, zeit: new Date().toTimeString().slice(0, 5), bis: ev?.end_ms });
  liveFenster();
  // Auflegen: sagt der Moderator die Abschiedsformel aus dem Prompt, beenden wir die Session selbst
  // (er kann die Verbindung nicht trennen -- gleiche Regel wie im Telefondienst).
  if (rolle === 'assistent' && !S.live.auflegen && /auf wiederh[oö]ren|ich lege (jetzt )?auf/i.test(zl[zl.length - 1].text)) {
    S.live.auflegen = setTimeout(() => liveEnde('Moderator hat das Gespräch beendet'), 2500);
  }
}
function liveFehler(text) { console.error('[live]', text); if (S.live) liveZeile('fehler', String(text)); else uiHinweis(text); }

// Diktat an der offenen Karte (18.09.2026, Marcels Ansage: "er soll waehrend ich in einer
// Karte drin bin parallel das reinschreiben"). Geschrieben wird sofort, nicht auf Zuruf
// bestaetigt -- damit das gefahrlos bleibt, merkt sich der Browser den Stand der Karte VOR
// der Delegation und vergleicht danach. Was neu ist, bekommt einen Rueckgaengig-Knopf im
// Sprachfenster. Verglichen wird nur, wenn dieselbe Karte noch offen ist; hat Marcel
// inzwischen weitergeklickt, fasst der Browser nichts an.
const LIVE_SCHREIBWERKZEUG = /(todo_bearbeiten|todo_verschieben|todo_zuweisen|todo_projekt|unterpunkt_|kommentar_|tag_|vorschlag_entscheiden)/;
function liveKartenstand() {
  const d = S.detail;
  if (!d) return null;
  return { id: d.id, titel: d.titel, notiz: d.notiz, faellig: d.faellig,
    unterpunkte: (d.unterpunkte || []).map((u) => u.id),
    kommentare: (d.kommentare || []).map((k) => k.id) };
}
async function liveNachziehen(werkzeuge, vorher) {
  if (!Array.isArray(werkzeuge) || !werkzeuge.some((w) => LIVE_SCHREIBWERKZEUG.test(String(w)))) return;
  if (!vorher || S.detail?.id !== vorher.id) return;
  await openCard(vorher.id);
  const d = S.detail;
  if (!d || d.id !== vorher.id) return;
  const neueUp = (d.unterpunkte || []).filter((u) => !vorher.unterpunkte.includes(u.id));
  const neueKom = (d.kommentare || []).filter((k) => !vorher.kommentare.includes(k.id));
  const textGeaendert = d.titel !== vorher.titel || d.notiz !== vorher.notiz || d.faellig !== vorher.faellig;
  if (!neueUp.length && !neueKom.length && !textGeaendert) return;
  const was = [
    neueUp.length ? neueUp.length + (neueUp.length > 1 ? ' Unterpunkte' : ' Unterpunkt') : '',
    neueKom.length ? neueKom.length + (neueKom.length > 1 ? ' Kommentare' : ' Kommentar') : '',
    textGeaendert ? 'Text der Karte' : '',
  ].filter(Boolean).join(', ');
  liveZeile('ruecknahme', 'Neu in der Karte: ' + was + '.');
  S.live.zeilen[S.live.zeilen.length - 1].ruecknahme = {
    karte: vorher, neueUp: neueUp.map((u) => u.id), neueKom: neueKom.map((k) => k.id), textGeaendert };
  liveFenster();
}
// Tony bedient den Bildschirm (18.09.2026). Das Werkzeug `oberflaeche` tut serverseitig
// nichts; live-backend reicht seine Aufrufe als Feld `oberflaeche` an den Browser durch,
// und ausgefuehrt wird hier -- mit denselben Funktionen, die auch ein Klick ruft.
// Gefunden wird nach Namen, weil Tony beim Sprechen Titel nennt und keine Kennungen.
function liveTreffer(kandidaten, ziel) {
  const z = String(ziel || '').trim().toLowerCase();
  if (!z) return null;
  return kandidaten.find((k) => String(k.name || '').toLowerCase() === z)
    || kandidaten.find((k) => String(k.name || '').toLowerCase().includes(z))
    || kandidaten.find((k) => z.includes(String(k.name || '').toLowerCase()) && String(k.name || '').length > 3)
    || null;
}
function liveKarteFinden(ziel) {
  const z = String(ziel || '').trim();
  if (/^[0-9a-f-]{36}$/i.test(z)) return z;
  const karten = (S.board?.todos || []).map((t) => ({ id: t.id, name: t.titel }));
  return liveTreffer(karten, z)?.id || null;
}
function liveBretter() {
  return [
    { typ: 'radar', id: null, name: 'Mein Dashboard' },
    ...(S.liste?.boards || []).map((b) => ({ typ: 'board', id: b.id, name: b.name })),
    ...(S.liste?.team_boards || []).map((b) => ({ typ: 'board', id: b.id, name: b.name })),
    ...(S.projects || []).map((p) => ({ typ: 'projekt', id: p.id, name: p.name, begriffe: p.begriffe || [] })),
  ];
}

// Wie Marcel ein Haus ruft, steht im Glossar (public.projekt_begriffe, Migration 176)
// und kommt mit der Projektliste mit. Ohne das fand board_oeffnen "Hemau GS" nicht:
// im Projektnamen steht "3901 GS u MS Hemau", dieselben Wörter in anderer Reihenfolge.
// Am 22.09. hat das gereicht, damit Tony etwas anderes tat, statt nachzufragen.
const LIVE_FUELL = new Set(['dashboard', 'board', 'projekt', 'projekts', 'karte', 'karten',
  'ansicht', 'liste', 'das', 'dem', 'den', 'der', 'die', 'von', 'vom', 'zum', 'zur', 'zu',
  'ins', 'in', 'im', 'auf', 'bei', 'fuer', 'mit', 'und', 'u', 'mir', 'mich', 'mal', 'bitte',
  'mach', 'oeffne', 'zeig', 'zeige', 'geh', 'wechsle', 'ich', 'will', 'moechte', 'rein',
  'hier', 'da', 'ein', 'eine', 'einen']);
const liveNorm = (t) => String(t ?? '').toLowerCase()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, ' ').trim();
function liveBrettTreffer(ziel) {
  const bretter = liveBretter();
  const direkt = liveTreffer(bretter, ziel);
  if (direkt) return direkt;
  const woerter = liveNorm(ziel).split(' ').filter((w) => w && !LIVE_FUELL.has(w));
  if (!woerter.length) return null;
  const punkte = bretter
    .map((b) => {
      const heu = [liveNorm(b.name), ...(b.begriffe || [])].join(' ');
      return { b, n: woerter.filter((w) => heu.includes(w)).length };
    })
    .filter((x) => x.n > 0)
    .sort((x, y) => y.n - x.n);
  // Gleichstand heisst nicht raten: dann sagt Tony, dass er nachfragen muss.
  if (!punkte.length || (punkte[1] && punkte[1].n === punkte[0].n)) return null;
  return punkte[0].b;
}
const LIVE_ANSICHTEN = { aufgaben: 'board', board: 'board', karten: 'board', dashboard: 'dash', dash: 'dash',
  kalender: 'kal', termine: 'kal', terminplan: 'termin', terminplanung: 'termin' };

// ---------- Was auf dem Bildschirm steht und was man dort drücken kann ----------
// Marcel am 18.09.: "er muss alles können" und "er hatte keinen Zugriff, konnte es mir
// bloss nicht benennen". Beides hat dieselbe Wurzel: Tony kannte den Bildschirm nicht.
// Statt für jede der rund 200 Schaltflächen ein eigenes Werkzeug zu pflegen, wird hier
// gesammelt, was gerade bedienbar IST -- generisch, also auch für das Projekt-Dashboard,
// dessen Knöpfe über data-Attribute verdrahtet sind und kein eigenes onclick tragen:
// Formularelemente, Elemente mit eigenem onclick, und alles, was der Zeiger als klickbar
// ausweist. Diese Liste geht mit jeder Delegation an live-backend (Feld `sicht`), und
// dieselbe Liste bedient anschliessend den Klick -- was Tony sieht, kann er auch drücken.
const LIVE_SICHT_MAX = 200;
function liveBeschriftung(e) {
  // Der sichtbare Text gewinnt: der Mensch sagt, was er liest. Ein title-Attribut ist
  // oft ein ganzer Erklärsatz (der DEV-Knopf trägt einen) und würde „DEV" verdecken.
  if (!/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName)) {
    const t = (e.innerText || '').replace(/\s+/g, ' ').trim();
    if (t) return t.slice(0, 60);
    return (e.getAttribute('aria-label') || e.getAttribute('title') || '').trim().slice(0, 60);
  }
  // Eingabefelder tragen ihre Beschriftung meist im umschliessenden <label> — so sind
  // die Formulare der Beteiligtenliste gebaut (Vorname, Nachname, PLZ …). Genommen wird
  // nur der eigene Text des Labels, nicht der Inhalt seiner Felder.
  const fest = (e.getAttribute('aria-label') || e.placeholder || '').trim();
  if (fest) return fest.slice(0, 60);
  const lab = e.closest('label') || (e.id ? document.querySelector('label[for="' + e.id + '"]') : null);
  if (lab) {
    const eigen = [...lab.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent)
      .join(' ').replace(/\s+/g, ' ').trim();
    if (eigen) return eigen.slice(0, 60);
  }
  return (e.getAttribute('title') || e.name || e.id || '').trim().slice(0, 60);
}
function liveBedienbar() {
  const gefunden = [];
  const gesehen = new Set();
  for (const e of document.body.querySelectorAll('*')) {
    if (gefunden.length >= LIVE_SICHT_MAX) break;
    if (!e.offsetParent) continue; // unsichtbar oder ausgeblendet
    const formular = /^(BUTTON|INPUT|TEXTAREA|SELECT|A)$/.test(e.tagName);
    const eigener = typeof e.onclick === 'function';
    let zeiger = false;
    if (!formular && !eigener) {
      try { zeiger = getComputedStyle(e).cursor === 'pointer'; } catch { zeiger = false; }
      // Ein äusserer Kasten, der nur den Zeiger erbt, ist kein Bedienelement —
      // sein klickbares Kind steht ohnehin gleich selbst in der Liste.
      if (zeiger && e.querySelector('button, input, textarea, select, a')) zeiger = false;
    }
    if (!formular && !eigener && !zeiger) continue;
    if (e.disabled) continue;
    const text = liveBeschriftung(e);
    if (!text) continue;
    const schluessel = e.tagName + '|' + text;
    if (gesehen.has(schluessel)) continue;
    gesehen.add(schluessel);
    gefunden.push({ el: e, text, eingabe: /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) });
  }
  return gefunden;
}
function liveDialog() { return document.querySelector('.uidlg'); }
// Der Terminplan lebt in einem Rahmen mit eigener Seite und eigener Rechenkette. Weil er
// von derselben Adresse kommt, lässt sich seine Sprachschicht direkt aufrufen
// (terminplan/plan.html, window.terminplanApi) — kein Nachbauen von Balken-Gesten.
function livePlanApi() {
  if (S.ansicht !== 'termin') return null;
  const rahmen = document.querySelector('#termin-root iframe');
  try { return rahmen?.contentWindow?.terminplanApi || null; } catch { return null; }
}
function liveBildschirm() {
  const teile = [];
  teile.push('Bereich: ' + (S.active?.name || 'keiner') + (S.ansicht && S.ansicht !== 'board' ? ' (Ansicht ' + S.ansicht + ')' : ''));
  if (S.detail) teile.push('Offene Karte: ' + (S.detail.titel || '').slice(0, 120));
  const dlg = liveDialog();
  if (dlg) {
    teile.push('ACHTUNG, ein Dialog wartet auf Antwort: "' + (dlg.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200) +
      '" — beantworte ihn mit oberflaeche tu=bestaetigen, ziel ja oder nein; erst danach geht wieder etwas anderes.');
  }
  // Steht der Terminplan offen, gehört sein Inhalt zum Bildschirm: ohne die Vorgänge
  // mit Terminen kann Tony „schieb den Rohbau zwei Wochen nach hinten" nicht ausführen.
  const plan = livePlanApi()?.lage?.();
  if (plan && !plan.fehler) {
    const zeilen = (plan.vorgaenge || []).slice(0, 60).map((v) => '  ' + v.name + ': ' + v.start +
      (v.meilenstein ? ' (Meilenstein)' : ' bis ' + v.ende + ', ' + v.dauer + ' Tage') +
      (v.fixiert ? ', fixiert' : '') + (v.vor?.length ? ', nach ' + v.vor.join(' und ') : ''));
    teile.push('Terminplan offen (' + (plan.vorgaenge || []).length + ' Vorgänge, Dauern in ' + plan.einheit +
      (plan.eingefroren ? ', eingefrorener Stand — nicht änderbar' : '') + '); bediene ihn mit dem Werkzeug terminplan:\n' + zeilen.join('\n'));
  }
  const b = liveBedienbar();
  const knoepfe = b.filter((x) => !x.eingabe).map((x) => x.text);
  const felder = b.filter((x) => x.eingabe).map((x) => x.text);
  if (knoepfe.length) teile.push('Anklickbar (tu=klick, ziel ist der Text): ' + knoepfe.join(' · '));
  if (felder.length) teile.push('Eingabefelder (tu=tippen, ziel ist die Beschriftung, wert der Text): ' + felder.join(' · '));
  return teile.join('\n');
}
function liveElementFinden(ziel, nurEingabe) {
  const z = String(ziel || '').trim().toLowerCase();
  const liste = liveBedienbar().filter((x) => (nurEingabe ? x.eingabe : !x.eingabe));
  if (!z) return liste.length === 1 ? liste[0].el : null;
  const treffer = liste.find((x) => x.text.toLowerCase() === z)
    || liste.find((x) => x.text.toLowerCase().includes(z))
    || liste.find((x) => z.includes(x.text.toLowerCase()) && x.text.length > 3);
  return treffer?.el || null;
}
// Gibt zurueck, was NICHT geklappt hat. Diese Saetze haengt liveDelegation an Tonys
// Antwort -- damit spricht er aus, woran es lag, statt "darauf habe ich keinen Zugriff".
async function liveOberflaeche(befehle) {
  const misslungen = [];
  const schiefging = (satz) => { liveZeile('bildschirm', satz); misslungen.push(satz); };
  if (!Array.isArray(befehle) || !befehle.length) return misslungen;
  for (const b of befehle) {
    const ziel = String(b?.ziel ?? '').trim();
    try {
      if (b.tu === 'karte_oeffnen') {
        const id = liveKarteFinden(ziel);
        if (!id) { schiefging('Keine Karte gefunden zu „' + ziel + '“ — sie liegt wohl auf einem anderen Board.'); continue; }
        await openCard(id);
        liveZeile('bildschirm', 'Karte offen: ' + (S.detail?.titel || ziel));
      } else if (b.tu === 'karte_schliessen') {
        closeDrawer();
        liveZeile('bildschirm', 'Karte geschlossen.');
      } else if (b.tu === 'board_oeffnen') {
        const t = liveBrettTreffer(ziel);
        if (!t) { schiefging('Kein Board und kein Projekt zu „' + ziel + '“.'); continue; }
        await wechsle(t.typ, t.id, t.name);
        liveZeile('bildschirm', 'Offen: ' + t.name);
      } else if (b.tu === 'ansicht') {
        const w = LIVE_ANSICHTEN[ziel.toLowerCase()];
        if (!w) { schiefging('Diese Ansicht kenne ich nicht: „' + ziel + '“.'); continue; }
        // Dashboard, Kalender und Terminplan gibt es nur innerhalb eines Projekts.
        // „Mein Dashboard" ist dagegen der persönliche Bereich — die beiden werden im
        // Gespräch regelmäßig verwechselt, deshalb hier abgefangen statt ins Leere laufen.
        if (w !== 'board' && S.active?.typ !== 'projekt') {
          // 22.09.: Marcel wollte in das Dashboard von Hemau, um dort an die
          // Beteiligtenliste zu kommen. Tony rief ansicht dashboard, ohne vorher das
          // Projekt zu öffnen -- und hier sprang die Anwendung still auf "Mein
          // Dashboard". Von aussen sah das aus, als habe Tony das Projekt in den
          // persönlichen Bereich gelegt. Wer nicht weiss, welches Dashboard gemeint
          // ist, fragt: geraten wird hier nicht mehr.
          schiefging(w === 'dash'
            ? 'Das Dashboard gehört zu einem Projekt — welches Projekt soll ich aufmachen? („Mein Dashboard“ ist der persönliche Bereich, den mache ich als Board auf.)'
            : 'Kalender und Terminplan gibt es nur in einem Projekt — welches Projekt soll ich aufmachen?');
          continue;
        }
        zeigeAnsicht(w);
        liveZeile('bildschirm', 'Ansicht: ' + ziel);
      } else if (b.tu === 'aktualisieren') {
        await ladeBoard();
        liveZeile('bildschirm', 'Board neu geladen.');
      } else if (b.tu === 'plan') {
        // Migration 241: terminplan_takt hat in die Datenbank geschrieben -- offenen Plan neu laden,
        // sonst ueberschreibt sein naechstes Speichern den Takt. Ist keiner offen, gibt es nichts zu tun.
        if (b.plan?.tu === 'neu_laden') {
          const rahmen = S.ansicht === 'termin' ? document.querySelector('#termin-root iframe') : null;
          try { rahmen?.contentWindow?.location.reload(); } catch {}
          if (rahmen) liveZeile('bildschirm', 'Terminplan neu geladen.');
          continue;
        }
        const api = livePlanApi();
        if (!api) { schiefging('Der Terminplan ist gerade nicht offen — sag mir zuerst, welches Projekt, dann mache ich ihn auf.'); continue; }
        const r = api.tu(b.plan || {}) || {};
        if (r.fehler) { schiefging(r.fehler); continue; }
        liveZeile('bildschirm', r.satz || 'Im Terminplan erledigt.');
        // Tony antwortet, bevor der Plan rechnet: was mitgewandert ist oder jetzt kollidiert,
        // kann er nicht wissen. Die Rueckgabe dieser Funktion haengen alle Aufrufer an seine
        // Antwort an -- so spricht er die Folgen trotzdem aus (Marcel 08.10.2026).
        if (r.meldung) misslungen.push(r.meldung);
      } else if (b.tu === 'klick') {
        // Wartet ein Dialog, gehört die Antwort ihm — sonst klickt Tony blind dahinter.
        if (liveDialog()) { schiefging('Ein Dialog wartet noch auf Ja oder Nein — erst den beantworten.'); continue; }
        const ziel2 = liveElementFinden(ziel, false);
        if (!ziel2) { schiefging('Nichts Anklickbares zu „' + ziel + '“ auf dem Bildschirm.'); continue; }
        const was = liveBeschriftung(ziel2);
        // Sichtbar machen, was gedrueckt wird -- sonst passiert es ausserhalb des Bildes.
        try { ziel2.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch {}
        ziel2.click();
        liveZeile('bildschirm', 'Gedrückt: ' + was);
        await new Promise((r) => setTimeout(r, 300));
        const dlg = liveDialog();
        // Die App fragt an gefährlichen Stellen selbst nach. Diese Frage bleibt stehen:
        // Tony muss sie ausdrücklich beantworten, ein Klick allein löscht hier nichts.
        if (dlg) liveZeile('bildschirm', 'Es fragt zurück: ' + (dlg.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160));
      } else if (b.tu === 'tippen') {
        const wert = String(b?.wert ?? '');
        const feld = liveDialog()?.querySelector('.uidlg-i') || liveElementFinden(ziel, true);
        if (!feld) { schiefging('Kein Eingabefeld zu „' + ziel + '“ gefunden.'); continue; }
        try { feld.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch {}
        feld.focus();
        feld.value = wert;
        feld.dispatchEvent(new Event('input', { bubbles: true }));
        feld.dispatchEvent(new Event('change', { bubbles: true }));
        liveZeile('bildschirm', 'Eingetragen in ' + (liveBeschriftung(feld) || 'das Feld') + ': ' + wert.slice(0, 80));
      } else if (b.tu === 'bestaetigen') {
        const dlg = liveDialog();
        if (!dlg) { schiefging('Es steht gerade keine Frage offen.'); continue; }
        const ja = !/^(nein|abbrechen|nicht|stopp?|no)$/i.test(ziel || 'ja');
        dlg.querySelector(ja ? '[data-ui="ok"]' : '[data-ui="nein"]')?.click();
        liveZeile('bildschirm', ja ? 'Bestätigt.' : 'Abgebrochen.');
        await new Promise((r) => setTimeout(r, 400));
        if (S.detail?.id) await openCard(S.detail.id);
      }
    } catch (e) {
      liveFehler('Bildschirm: ' + (e?.message || e));
      misslungen.push('Auf dem Bildschirm ging etwas schief: ' + (e?.message || e));
    }
  }
  return misslungen;
}

// ---------- Reflexbahn: Navigation ohne Umweg über das Denkmodell (22.09.2026) ----------
// Gemessen am 22.09. über 30 Tage journald: 98 Delegationen, keine einzige unter 3 s
// (Median 8,6 s), auch dann nicht, wenn Tony gar nichts nachschlägt (9,5 s im Schnitt).
// Die Zeit geht ins Formulieren, nicht ins Suchen -- das steht seit dem 11.09. in
// live-backend (r = 0,77 bis 0,85 zwischen Antwortlänge und Dauer). Ein Satz wie
// "öffne das VGV-Board" hat darin nichts verloren: er fährt heute vom Browser über die
// Edge Function zum Modell, von dort zum MCP-Server, der nur quittiert, und wieder
// zurück -- um am Ende wechsle() zu rufen, das zwei Zeilen neben dem Mikrofon liegt.
// Deshalb greift der Browser solche Sätze selbst ab, sobald sie im Transkript stehen,
// und schaltet sofort um. Tony redet trotzdem -- aber das Bild wartet nicht auf die Stimme.
// Bewusst nur Navigation: umkehrbar, beliebig oft ausführbar, nichts wird geschrieben.
// Klick, Tippen und Bestätigen bleiben beim Backend, weil sie das nicht sind.
// Marcel spricht nicht in Befehlsform. Aus dem Gespräch vom 22.09., 08:54, wörtlich:
// „Dann machen wir das VGV-Radar auf" und „ähm Dann öffne jetzt meine Aufgaben". Beide
// sind am ersten Entwurf vorbeigelaufen, weil der das Verb am Satzanfang verlangte und
// „machen wir … auf" gar nicht kannte. Deshalb wird erst der Vorlauf abgeschnitten --
// gesprochene Sätze fangen mit Räuspern, „dann", „also", „so" an, nicht mit dem Verb.
const LIVE_REFLEX_VORLAUF = /^(?:(?:ähm|ähh|äh|öhm|hm|so|okay|ok|dann|jetzt|also|und|ja|gut|tony|bitte|hey|komm)\b[\s,]*)+/;
const LIVE_REFLEX_VERB = /^(?:machen wir|öffnen wir|gehen wir|wechseln wir|springen wir|mach|mache|machen|öffne|oeffne|öffnen|zeig|zeige|zeigen|geh|gehe|gehen|wechsle|wechsel|wechseln|spring|springe|ruf|rufe|hol|hole)\s+(.+)$/;
// Zwei Stufen, weil ein Boardname selbst aus Füllwörtern bestehen kann: „Meine Aufgaben"
// wäre nach einem pauschalen Streichen nur noch „aufgaben" und damit die Ansicht statt
// das Board. Deshalb wird erst nur der Artikel entfernt, und die Gattungswörter erst,
// wenn die längere Fassung nichts trifft. Gefunden am 22.09. vom Prüfstand, nicht von mir.
const LIVE_REFLEX_ARTIKEL = /\b(?:mir|uns|mal|bitte|doch|jetzt|kurz|nochmal|auf|zu|in|ins|im|zum|zur|das|der|die|den|dem|ein|eine|einen|hier|hin|auch|noch)\b/g;
const LIVE_REFLEX_GATTUNG = /\b(?:board|brett|projekt|ansicht|seite|karte|mein|meine|meinen|unser|unsere)\b/g;
const LIVE_REFLEX_FEST = [
  [/^(?:karte\s+zu|karte\s+schließen|karte\s+schliessen|schließ(?:e)?\s+die\s+karte|schliess(?:e)?\s+die\s+karte|mach\s+die\s+karte\s+zu)$/, { tu: 'karte_schliessen' }],
  [/^(?:aktualisier(?:e|en)?|neu\s+laden|lad(?:e)?\s+neu|board\s+neu\s+laden)$/, { tu: 'aktualisieren' }],
];
// Der gesprochene Rest muss IM Namen stecken, nicht der Name irgendwo im Satz: sonst trifft
// "zeig mir mal was auf dem Radar alles liegen geblieben ist" das Radar-Board, der Reflex
// meldet es als erledigt und verschluckt die Frage. Genau so am 22.09. vom Prüfstand
// gefunden -- liveTreffer darf das (dort hat das Modell das Ziel schon herausgelöst),
// der Reflex bekommt den rohen Satz und darf es nicht.
function liveReflexTreffer(kandidaten, teil) {
  return kandidaten.find((k) => String(k.name || '').toLowerCase() === teil)
    || kandidaten.find((k) => String(k.name || '').toLowerCase().includes(teil))
    || null;
}
// Aus einem gesprochenen Satz einen Bildschirmbefehl machen -- oder nichts, dann geht der
// Satz den normalen Weg. Nichts zu finden ist der Regelfall und keine Störung: der Reflex
// darf nur greifen, wenn der ganze Satz aufgeht, sonst verschluckt er halbe Aufträge.
// Die Reihenfolge entscheidet: ein Name, der genau passt, schlägt jede Ansicht; erst wenn
// nichts genau passt, zählen Ansichtsnamen, und ungefähre Treffer kommen zuletzt.
function liveReflexBefehl(satz) {
  const roh = String(satz || '').toLowerCase().replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Der Vorlauf fällt weg, bevor irgendetwas geprüft wird -- auch die festen Wendungen
  // sollen nach einem "dann" noch greifen.
  const satzOhneVorlauf = roh.replace(LIVE_REFLEX_VORLAUF, '').trim();
  if (!satzOhneVorlauf) return null;
  for (const [muster, befehl] of LIVE_REFLEX_FEST) {
    if (muster.test(satzOhneVorlauf)) return { ...befehl, schluessel: befehl.tu };
  }
  const m = satzOhneVorlauf.match(LIVE_REFLEX_VERB);
  if (!m) return null;
  const lang = m[1].replace(LIVE_REFLEX_ARTIKEL, ' ').replace(/\s+/g, ' ').trim();
  if (!lang) return null;
  const kurz = lang.replace(LIVE_REFLEX_GATTUNG, ' ').replace(/\s+/g, ' ').trim();
  const fassungen = kurz && kurz !== lang ? [lang, kurz] : [lang];
  const bretter = liveBretter();
  const alsBrett = (t) => ({ tu: 'board_oeffnen', ziel: t.name, schluessel: 'board:' + t.typ + ':' + t.id });
  for (const f of fassungen) {
    const t = bretter.find((k) => String(k.name || '').toLowerCase() === f);
    if (t) return alsBrett(t);
  }
  for (const f of fassungen) {
    if (LIVE_ANSICHTEN[f]) return { tu: 'ansicht', ziel: f, schluessel: 'ansicht:' + LIVE_ANSICHTEN[f] };
  }
  for (const f of fassungen) {
    const t = liveReflexTreffer(bretter, f);
    if (t) return alsBrett(t);
  }
  const karten = (S.board?.todos || []).map((t) => ({ id: t.id, name: t.titel }));
  for (const f of fassungen) {
    const k = liveReflexTreffer(karten, f);
    if (k) return { tu: 'karte_oeffnen', ziel: k.id, schluessel: 'karte:' + k.id };
  }
  return null;
}
// Feuert, sobald der Satz im Transkript steht -- nicht erst nach der Sprechpause von 2,5 s,
// die das Modell abwartet, bevor es überhaupt delegiert. Zweimal derselbe Befehl in Folge
// wird verworfen, weil das Transkript in Stücken wächst und jedes Stück hier ankommt.
async function liveReflexFeuern(satz) {
  const b = liveReflexBefehl(satz);
  if (!b || !S.live) return;
  if (S.live.reflex?.schluessel === b.schluessel) return;
  const t0 = performance.now();
  S.live.reflex = { schluessel: b.schluessel, satz: '' };
  const misslungen = await liveOberflaeche([{ tu: b.tu, ziel: b.ziel }]);
  const ms = Math.round(performance.now() - t0);
  // Misslingt es, hat der Reflex nichts erledigt -- die Delegation muss dann doch laufen.
  if (misslungen.length) { S.live.reflex = null; return; }
  const letzte = S.live.zeilen[S.live.zeilen.length - 1];
  S.live.reflex.satz = letzte?.rolle === 'bildschirm' ? letzte.text : 'Erledigt.';
  S.live.reflex.ms = ms;
  console.log('[live] Reflex ' + b.schluessel + ' in ' + ms + ' ms');
}

async function liveRuecknahme(zeile) {
  const r = zeile.ruecknahme;
  if (!r || r.laeuft || r.erledigt) return;
  r.laeuft = true; liveFenster();
  try {
    for (const id of r.neueUp) await mut('unterpunkt_loeschen', { unterpunkt_id: id });
    for (const id of r.neueKom) await mut('kommentar_loeschen', { kommentar_id: id });
    if (r.textGeaendert) {
      await mut('todo_update', { todo_id: r.karte.id, titel: r.karte.titel, notiz: r.karte.notiz ?? '',
        faellig: r.karte.faellig || null, faellig_leeren: !r.karte.faellig });
    }
    r.erledigt = true;
    zeile.text = 'Zurückgenommen: ' + zeile.text.replace(/^Neu in der Karte: /, '');
    if (S.detail?.id === r.karte.id) await openCard(r.karte.id);
  } catch (e) {
    r.laeuft = false;
    liveFehler('Rücknahme: ' + e.message);
  }
  liveFenster();
}

async function liveFetch(url, body, retried = false) {
  const r = await fetch(url, { method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + (S.session?.access_token || '') },
    body: JSON.stringify(body) });
  if (r.status === 401 && !retried && await authRefresh()) return liveFetch(url, body, true);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || j.fehler || (r.status === 404 ? 'Sprachdienst nicht erreichbar (404)' : 'HTTP ' + r.status));
  return j;
}

// Handmaus (agentic-os/handmaus): ein Helfer auf diesem PC steuert die echte Maus mit der Hand
// vor der Kamera. Laeuft mit dem Moderator an und aus. Je Geraet einzuschalten (localStorage),
// damit Kollegen ohne Helfer weder Fehlermeldung noch Chrome-Nachfrage zum lokalen Netz sehen.
// Der Puls alle 2 s haelt sie an und liefert den Stand fuer den Knopf (Kamera startet / sucht
// Hand / Hand erkannt); bleibt er aus (Tab zu), schaltet sie sich nach 30 s selbst ab.
// 16.10.: der Knopf zeigte nur "Handmaus an" -- Marcel hat ihn elf Mal umgeschaltet, ohne zu
// sehen, ob die Kamera ueberhaupt lief. Darum steht jetzt der echte Zustand darauf.
const HANDMAUS = 'http://127.0.0.1:47811';
function handmausGewuenscht() { try { return localStorage.getItem('handmaus') === 'an'; } catch { return false; } }
async function handmaus(pfad) { return (await fetch(HANDMAUS + pfad, { method: 'POST' })).json(); }
function handmausText() {
  if (!handmausGewuenscht()) return 'Handmaus aus';
  const L = S.live;
  if (!L?.handpuls) return 'Handmaus an';
  if (L.handweg) return 'Handmaus · nicht erreichbar';
  const st = L.handstand;
  if (!st?.an) return 'Handmaus · startet';
  return st.haende ? 'Handmaus · Hand erkannt' : st.bilder ? 'Handmaus · sucht Hand' : 'Handmaus · Kamera startet';
}
function handmausAnzeige(L, j) {
  if (j) L.handstand = j;
  const k = document.getElementById('lhand');
  if (k && S.live === L) k.textContent = handmausText();
}
function handmausStart() {
  const L = S.live;
  if (!L || !handmausGewuenscht() || L.handpuls) return;
  // Der Puls merkt auch, wenn der Helfer zwischendurch neu gestartet wurde (dann ist er aus,
  // ohne Fehler: wieder einschalten) oder ganz weg ist (einmal sagen statt still weiterlaufen).
  L.handpuls = setInterval(() => handmaus('/puls').then((j) => {
    L.handweg = false;
    handmausAnzeige(L, j);
    if (j.fehler && !L.handfehler) { L.handfehler = true; liveZeile('fehler', 'Handmaus: ' + j.fehler); }
    else if (!j.an && !j.fehler) handmaus('/start').catch(() => {});
  }).catch(() => {
    if (!L.handweg && S.live === L) liveZeile('hinweis', 'Handmaus: Verbindung zum Helfer verloren — versuche es weiter.');
    L.handweg = true;
    handmausAnzeige(L);
  }), 2000);
  handmausAnzeige(L);
  handmaus('/start')
    .then((j) => { handmausAnzeige(L, j); if (S.live === L) liveZeile('hinweis', 'Handmaus an — Kneifen oder Faust: klicken und ziehen · rechte Faust halten und mit der linken Hand wischen: scrollen · andere Hand heben und senken: Rechtsklick · beide Hände greifen: zoomen und drehen. Das Kamerafenster unten rechts zeigt, was erkannt wird.'); else handmausStop(L); })
    .catch(() => { clearInterval(L.handpuls); L.handpuls = null; handmausAnzeige(L); if (S.live === L) liveZeile('hinweis', 'Handmaus nicht erreichbar: läuft der Helfer auf diesem PC, und darf das Board darauf zugreifen? (Schloss-Symbol neben der Adresse)'); });
}
function handmausStop(L) {
  if (!L?.handpuls) return;
  clearInterval(L.handpuls); L.handpuls = null;
  handmaus('/stop').catch(() => {});
}
function handmausUmschalten() {
  const an = !handmausGewuenscht();
  try { localStorage.setItem('handmaus', an ? 'an' : 'aus'); } catch { /* privates Fenster */ }
  if (S.live?.pc) { if (an) handmausStart(); else { handmausStop(S.live); liveZeile('hinweis', 'Handmaus aus.'); } }
  liveFenster();
}

async function liveStart() {
  if (S.live?.pc) return;
  S.live = { zustand: 'verbindet', zeilen: [], pc: null, dc: null, stream: null, audio: null, begonnen: new Date().toISOString() };
  liveZustand('verbindet');
  handmausStart(); // Kamera braucht ~3 s zum Anlaufen -- parallel zum Verbindungsaufbau
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) throw new Error('Dieser Browser kann kein Mikrofon/WebRTC');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const pc = new RTCPeerConnection();
    S.live.stream = stream; S.live.pc = pc;
    for (const t of stream.getTracks()) pc.addTrack(t, stream);
    const audio = el('audio', { autoplay: '' }); document.body.appendChild(audio); S.live.audio = audio;
    pc.ontrack = (e) => { audio.srcObject = e.streams[0]; };
    pc.onconnectionstatechange = () => {
      console.log('[live] Verbindung:', pc.connectionState);
      if (/failed|disconnected/.test(pc.connectionState)) liveEnde('Verbindung ' + pc.connectionState + ' — Gespräch beendet.', true);
    };
    const dc = pc.createDataChannel('oai-events'); S.live.dc = dc;
    dc.onopen = () => console.log('[live] Datenkanal offen');
    dc.onmessage = (e) => { try { liveEreignis(JSON.parse(e.data)); } catch { console.warn('[live] kein JSON:', e.data); } };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const j = await liveFetch(LIVE_SESSION, { sdp: offer.sdp, karte_id: S.detail?.id, projekt: liveProjekt() });
    if (!j.sdp) throw new Error('live-session ohne SDP-Antwort');
    await pc.setRemoteDescription({ type: 'answer', sdp: j.sdp });
    console.log('[live] Sitzung', j.session_id, 'als', j.email);
  } catch (e) {
    liveFehler(e.name === 'NotAllowedError' ? 'Mikrofon nicht freigegeben' : e.message);
    liveEnde(null, true);
  }
}
function liveSenden(obj) {
  const dc = S.live?.dc;
  if (!dc || dc.readyState !== 'open') return liveFehler('Datenkanal nicht offen — ' + obj.type + ' nicht gesendet');
  dc.send(JSON.stringify(obj));
}
function liveEnde(hinweis, still) {
  const L = S.live; if (!L) return;
  if (!still && L.dc?.readyState === 'open') L.dc.send(JSON.stringify({ type: 'session.close' }));
  for (const t of L.stream?.getTracks() || []) t.stop();
  handmausStop(L);
  L.pc?.close(); L.audio?.remove();
  L.pc = null; L.dc = null; L.stream = null; L.audio = null;
  if (hinweis) liveZeile('hinweis', hinweis);
  liveZustand('aus');
  liveNachbereiten(L);
}
// Gedaechtnis des Moderators (Migration 149): ab vier gesprochenen Zuegen geht der Verlauf als
// Gespraech an live-nachbereitung, die daraus dauerhaft Nuetzliches ueber den Nutzer lernt.
// Feuer und vergiss -- das Gespraech ist vorbei, das Ergebnis steht nur in der Konsole.
function liveNachbereiten(L) {
  if (L.nachbereitet) return;
  const verlauf = L.zeilen.filter((z) => z.rolle === 'nutzer' || z.rolle === 'assistent').map((z) => ({ rolle: z.rolle, text: z.text }));
  if (verlauf.length < 4) return;
  L.nachbereitet = true;
  liveFetch(LIVE_NACHBEREITUNG, { kanal: 'board', verlauf, begonnen: L.begonnen, beendet: new Date().toISOString() })
    .then((j) => console.log('[live] Nachbereitung:', (j.gelernt || []).length + ' gelernt', j))
    .catch((e) => console.warn('[live] Nachbereitung fehlgeschlagen:', e.message));
}

// Alle Ereignisse landen in der Konsole -- die Namen der Transkript-Ereignisse sind
// noch nicht belegt (BAUPLAN), deshalb wird hier bewusst breit gefangen.
function liveEreignis(ev) {
  console.log('[live]', ev.type, ev);
  const typ = String(ev.type || '');
  if (typ === 'session.started' || typ === 'session.start') return liveZustand('spricht');
  if (typ === 'session.closed') return liveEnde('Der Moderator hat das Gespräch beendet.', true);
  if (typ === 'session.delegation.created') return liveDelegation(ev);
  if (typ === 'error' || ev.error) return liveFehler(ev.error?.message || ev.message || JSON.stringify(ev.error || ev));
  if (/transcript|text/i.test(typ)) {
    const text = [ev.transcript, ev.text, ev.delta, ev.content, ev.item?.transcript, ev.item?.text].find((x) => typeof x === 'string' && x);
    if (!text) return;
    const rolle = /input|user/i.test(typ) || ev.role === 'user' ? 'nutzer' : 'assistent';
    liveZeile(rolle, text, /delta/i.test(typ) ? ev : null);
    // Navigationssätze schaltet der Browser selbst, ohne auf die Delegation zu warten -- aber
    // erst, wenn 600 ms kein Wortstück mehr kam. Vorher feuerte jedes Stück: bei „öffne
    // Aufgabe…" traf das halbe Wort schon „Meine Aufgaben", bevor das „n" da war (01.10.).
    if (rolle === 'nutzer') {
      clearTimeout(S.live?.reflexUhr);
      // Greift der Reflex (lokal, ohne Netz) nicht, entscheidet Jev am selben Satz.
      if (S.live) S.live.reflexUhr = setTimeout(() => {
        const satz = S.live?.zeilen.filter((z) => z.rolle === 'nutzer').pop()?.text;
        if (liveReflexBefehl(satz)) liveReflexFeuern(satz); else liveSchnellFeuern(satz);
      }, 600);
    }
  }
}
// Schnellbahn (01.10.2026, live-backend/jev-bedienen.ts). nurBedienen: vom Transkript
// ausgelöst, der Satz kann noch unfertig sein -- dann wird nur navigiert, nie geschrieben.
function liveSchnellFragen(aufgabe, nurBedienen) {
  return liveFetch(LIVE_BACKEND, { schnell: true, nur_bedienen: nurBedienen, aufgabe, karte_id: S.detail?.id, projekt: liveProjekt(),
    kanal: 'board', sicht: liveBildschirm(), bretter: liveBretter().map((b) => ({ name: b.name, begriffe: b.begriffe })),
    karten: (S.board?.todos || []).map((t) => t.titel).filter(Boolean) });
}
// Marcel, 01.10.: „kann Jev sich nicht direkt an das Transkript hängen?" -- ja: nach 600 ms
// Ruhe geht der Satz sofort an Jev, nicht erst nach den 2,5 s, die das Modell bis zur
// Delegation wartet. Ausgeführt wird nur, wenn währenddessen kein neues Wort kam.
async function liveSchnellFeuern(satz) {
  if (!S.live || !satz || S.live.schnell?.satz === satz) return;
  let fertig;
  const eintrag = { satz, ergebnis: null, fertig: new Promise((r) => { fertig = r; }) };
  S.live.schnell = eintrag;
  try {
    const s = await liveSchnellFragen(satz, true);
    const nutzer = S.live?.zeilen.filter((z) => z.rolle === 'nutzer');
    if (!s.schnell || S.live?.schnell !== eintrag || nutzer[nutzer.length - 1]?.text !== satz) return;
    const misslungen = await liveOberflaeche(s.oberflaeche);
    eintrag.ergebnis = { ...s, ausgefuehrt: true, misslungen };
    liveZeile('backend', 'Schnellbahn am Transkript (' + s.ms + ' ms): ' + [s.text, ...misslungen].filter(Boolean).join(' '));
  } catch (e) { console.warn('[live] schnellbahn am transkript:', e); }
  finally { fertig(); }
}
async function liveDelegation(ev) {
  const d = ev.delegation || ev;
  // Gemessen 11.09.: die Delegation ist nur {id, type:'delegation', target:'client'} --
  // OHNE Aufgabentext. Die Aufgabe ist, was der Nutzer zuletzt gesagt hat; der Verlauf
  // liefert den Rest. Falls OpenAI spaeter doch ein Textfeld mitschickt, gewinnt das.
  console.log('[live] delegation:', JSON.stringify(d));
  const nutzer = S.live.zeilen.filter((z) => z.rolle === 'nutzer');
  let aufgabe = d.task || d.input || d.instructions || d.prompt || nutzer[nutzer.length - 1]?.text || '';
  const id = d.id || ev.delegation_id || d.delegation_id;
  if (!aufgabe) return liveFehler('Delegation, aber noch kein Nutzertext im Transkript (siehe Konsole)');
  liveZeile('backend', 'Aufgabe: ' + aufgabe);
  // Hat die Reflexbahn den Satz schon erledigt, entfällt die Delegation -- sonst kostet die
  // bloße Bestätigung noch einmal die volle Denkstufe (gemessen 4 bis 19 s).
  const reflex = liveReflexBefehl(aufgabe);
  if (reflex && S.live.reflex?.schluessel === reflex.schluessel && S.live.reflex.satz) {
    liveZeile('backend', 'Direkt erledigt, ohne Umweg über das Backend (' + S.live.reflex.ms + ' ms).');
    liveSenden({ type: 'session.commentary.append', delegation_id: id, content: S.live.reflex.satz });
    return;
  }
  // Schnellbahn (01.10.2026, live-backend/jev-bedienen.ts): Jev entscheidet reine Bedienung in
  // unter einer Sekunde. Was sie nicht sicher weiß („schau mal", Fragen), bleibt als Rest für
  // den alten Weg; sagt sie gar nichts zu, läuft alles wie bisher.
  let schnellText = '';
  try {
    // Hat Jev denselben Satz schon am Transkript erledigt (liveSchnellFeuern), gilt das --
    // sonst würde ein Klick zweimal gedrückt. Hat er dort nur abgewunken, fragt die Delegation
    // noch einmal mit dem ganzen Satz, jetzt auch mit Anlegen und Eintippen.
    const fr = S.live.schnell;
    if (fr && fr.satz === aufgabe) await fr.fertig;
    const vorherS = liveKartenstand();
    const s = fr?.satz === aufgabe && fr.ergebnis ? fr.ergebnis : await liveSchnellFragen(aufgabe, false);
    if (s.schnell) {
      const misslungen = s.ausgefuehrt ? s.misslungen : await liveOberflaeche(s.oberflaeche);
      if ((s.werkzeuge || []).includes('todo_anlegen')) await ladeBoard().catch(() => {});
      await liveNachziehen(s.werkzeuge, vorherS).catch((e) => console.warn('[live] nachziehen:', e));
      schnellText = [s.text, ...misslungen].filter(Boolean).join(' ');
      if (!s.ausgefuehrt) liveZeile('backend', 'Schnellbahn (' + s.ms + ' ms): ' + schnellText);
      if (!s.rest || misslungen.length) {
        liveSenden({ type: 'session.commentary.append', delegation_id: id, content: schnellText || 'Erledigt.' });
        return;
      }
      aufgabe = s.rest + ' (Schon erledigt, nicht wiederholen: ' + s.text + ')';
    }
  } catch (e) { console.warn('[live] schnellbahn:', e); }
  const verlauf = S.live.zeilen.filter((z) => z.rolle === 'nutzer' || z.rolle === 'assistent').slice(-10).map((z) => ({ rolle: z.rolle, text: z.text }));
  let text;
  // Nach 20 s ohne Antwort ein Lebenszeichen ins Gespraech, sonst schweigt der Moderator bis zu
  // zwei Minuten (11.09.: Backend-Abbruch nach 90 s blieb im Gespraech unhoerbar).
  const lebenszeichen = setTimeout(() => {
    liveSenden({ type: 'session.commentary.append', delegation_id: id, content: 'Ich bin noch dran, das dauert einen Moment.' });
  }, 20000);
  const vorher = liveKartenstand();
  try {
    const antwort = await liveFetch(LIVE_BACKEND, { aufgabe, verlauf, karte_id: S.detail?.id, projekt: liveProjekt(), kanal: 'board', sicht: liveBildschirm() });
    text = antwort.text || '';
    // Erst den Bildschirm einstellen (Karte auf/zu, Board, Ansicht), dann nachziehen.
    const misslungen = await liveOberflaeche(antwort.oberflaeche);
    // Was der Bildschirm zurueckmeldet, spricht Tony aus -- sonst behauptet er, er habe
    // etwas geoeffnet, das es gar nicht gibt (gemessen am 18.09. mit der Maengelliste).
    if (misslungen.length) text = (text ? text + ' ' : '') + misslungen.join(' ');
    // Gescheiterte Werkzeuge stehen sonst nirgends: hier werden sie sichtbar, damit Marcel
    // sieht, WORAUF Tony keinen Zugriff hatte (18.09., sein Befund aus einem Gespraech).
    for (const pr of antwort.probleme || []) liveZeile('fehler', 'Werkzeug ' + pr.werkzeug + ': ' + pr.meldung);
    // Hat das Backend an der Karte geschrieben, zieht der Drawer sofort nach -- Marcel
    // soll das Ergebnis sehen, ohne die Karte neu zu oeffnen.
    await liveNachziehen(antwort.werkzeuge, vorher).catch((e) => console.warn('[live] nachziehen:', e));
    // Die Stimme erfaehrt leise (nicht gesprochen), was wirklich getan wurde -- wie am Telefon
    // (voice/live-sip.mjs): "was hast du gerade angelegt?" beantwortet sie dann ohne neue Delegation.
    if (antwort.aktionen?.length) {
      liveSenden({ type: 'session.thinking.append', delegation_id: id,
        content: 'Tatsächlich ausgeführt (nicht vorlesen, nur wissen): ' + antwort.aktionen.map((a) => a.replace(/\s*\([0-9a-f-]{36}\)/, '')).join('; ') + '.' });
    }
  } catch (e) {
    liveFehler('Backend: ' + e.message);
    text = 'Das Backend hat nicht geantwortet. Bitte später noch einmal versuchen.';
  } finally {
    clearTimeout(lebenszeichen);
  }
  if (schnellText) text = schnellText + ' ' + text;
  liveZeile('backend', text);
  // Stuecke bis 1500 Zeichen (etwa 400 Token), Schnitt moeglichst am Satzende.
  for (let rest = text; rest.length;) {
    let n = rest.length > 1500 ? rest.lastIndexOf('. ', 1500) + 1 : rest.length;
    if (n < 1) n = 1500;
    liveSenden({ type: 'session.commentary.append', delegation_id: id, content: rest.slice(0, n).trim() });
    rest = rest.slice(n);
  }
}

function showLogin() {
  document.getElementById('login').classList.remove('hidden');
  document.getElementById('app').classList.add('hidden');
}
async function start() {
  document.getElementById('login').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  try { await ladeAlles(); }
  catch (e) {
    console.error('start:', e);
    await new Promise((s2) => setTimeout(s2, 1200));
    try { await ladeAlles(); } catch (e2) {
      document.getElementById('board').innerHTML = '<div class="empty" style="padding:20px">Verbindung fehlgeschlagen — bitte neu laden.</div>';
      throw e2;
    }
  }
  // ?karte=<id> oeffnet die Karte direkt (Knopf "Im Board öffnen" im Teams-Ping, Migr. 292).
  const karte = new URLSearchParams(location.search).get('karte');
  if (karte) { history.replaceState(null, '', location.pathname); await openCard(karte); }
  // ?stunden[=JJJJ-MM-TT] oeffnet die Stunden-Seite (optional in der Woche dieses Tages).
  const stLink = new URLSearchParams(location.search);
  if (stLink.has('stunden')) {
    const stTag = /^\d{4}-\d{2}-\d{2}$/.test(stLink.get('stunden') || '') ? stLink.get('stunden') : null;
    history.replaceState(history.state, '', location.pathname);
    await stundenOeffne(stTag || stLink.get('stunden'));
  }
  // ?ava=<Projekt-ID>[&lv=<LV-ID>] oeffnet die AVA im Projekt (Links aus Claude und die AVA-Adresse selbst fuehren
  // hierher, Marcel 09.11.: keine zweite Anmeldung -- angemeldet wird nur im Board).
  const avaLink = new URLSearchParams(location.search);
  if (avaLink.get('ava')) {
    const pr = S.projects.find((x) => String(x.id) === avaLink.get('ava'));
    history.replaceState(null, '', location.pathname);
    if (pr) { S.avaZiel = avaLink.get('lv') ? '#/lv/' + avaLink.get('lv') : null; await wechsle('projekt', pr.id, pr.name); zeigeAnsicht('ava'); }
  }
  // Bildschirmbefehle aus Claude-Sitzungen (Migr. 302, Marcel 09.11.: „wenn ich sage mach das auf, muss es auf meinem
  // Monitor erscheinen“): alle 3 s abholen, nur für das eigene Konto, und ausführen.
  clearInterval(S.bildschirmPoll);
  S.bildschirmPoll = setInterval(async () => {
    if (S.bildschirmLaeuft) return;
    S.bildschirmLaeuft = true;
    try {
      const befehle = await restRpc('bildschirm_abholen', {});
      for (const b of Array.isArray(befehle) ? befehle : []) await bildschirmAusfuehren(b);
    } catch {} finally { S.bildschirmLaeuft = false; }
  }, 3000);
  clearInterval(S.poll);
  // Auto-Aktualisierung pausiert, solange jemand schreibt (Karte anlegen, Drawer offen,
  // Cursor in einem Eingabefeld) — sonst raeumt der Neu-Aufbau die Eingabe weg.
  S.poll = setInterval(async () => {
    const tippt = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if (S.detail || S.newCardCol || S.drag || S.spaltenDrag || S.kalDrag || tippt) return;
    try {
      await ladeBoard();
      // Offener Kalender-Tab bekommt Frist-Aenderungen anderer auch mit.
      if (S.ansicht === 'kal' && S.active?.typ === 'projekt') await renderKalender();
    } catch {}
  }, 60000);
  // Agentenleiste (Migr. 205): solange ein Lauf aktiv ist, alle 15 s nur die Leiste nachziehen --
  // auch bei offener Karte (renderTopbar fasst Drawer und Eingaben nicht an).
  clearInterval(S.leistePoll);
  S.leistePoll = setInterval(async () => {
    if (!(S.laeufe || []).some((l) => l.status === 'running' || l.status === 'queued')) return;
    if (document.getElementById('topbar')?.contains(document.activeElement)) return;
    try { S.laeufe = (await lotse('agent_laeufe')).laeufe || []; renderTopbar(); } catch {}
  }, 15000);
}
document.getElementById('li-btn').addEventListener('click', doLogin);
document.getElementById('li-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
async function doLogin() {
  const err = document.getElementById('li-err'); err.textContent = '';
  try {
    await authLogin(document.getElementById('li-mail').value.trim(), document.getElementById('li-pw').value);
    await start();
  } catch (e) { err.textContent = e.message; }
}
// Eine Datei daneben fallen zu lassen oeffnete sie bisher im Browser — die App war weg.
// Ausserhalb der Ablagezonen passiert jetzt nichts mehr.
for (const ereignis of ['dragover', 'drop']) {
  addEventListener(ereignis, (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    if (e.target && e.target.closest && e.target.closest('.dropzone, .col, #radar-root')) return;
    e.preventDefault();
  });
}
const radarRoot = document.getElementById('radar-root');
if (radarRoot) {
  radarRoot.addEventListener('dragover', (e) => { if (!istDateiZug(e)) return; e.preventDefault(); radarRoot.classList.add('dragover'); });
  radarRoot.addEventListener('dragleave', (e) => { if (!radarRoot.contains(e.relatedTarget)) radarRoot.classList.remove('dragover'); });
  radarRoot.addEventListener('drop', (e) => {
    if (!istDateiZug(e)) return;
    e.preventDefault(); e.stopPropagation(); radarRoot.classList.remove('dragover');
    mailsAusZug(e, null); // ohne Spalte: die Karte landet in den eigenen Aufgaben
  });
}
addEventListener('unhandledrejection', (e) => console.error('unhandled:', e.reason));
loadSession();
if (S.session?.access_token) start().catch(() => showLogin());
else showLogin();
