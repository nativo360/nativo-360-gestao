// Nativo 360 Gestão — GitHub Pages + Firestore (external version)
// Firebase config: public web-app config (safe to embed in the client).
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, collection, doc, getDocs, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyC9nMsbn4vfQfellj7CxEXTWDFORGb_GGo",
  authDomain: "nativo-360-gestao.firebaseapp.com",
  projectId: "nativo-360-gestao",
  storageBucket: "nativo-360-gestao.firebasestorage.app",
  messagingSenderId: "551574688102",
  appId: "1:551574688102:web:0f255129909e32a60df8a7"
};
const DEFAULT_PASSWORD = "123456";
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
let authOk = false;
try { await signInAnonymously(auth); authOk = true; }
catch (e) { console.warn("Anonymous auth not enabled yet — reads fall back to the Firestore test rules.", e); }

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const BRL = c => (c == null ? "—" : (c < 0 ? "-R$ " : "R$ ") + Math.abs(c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const money = s => { let t = String(s ?? "").replace(/R\$/g, "").replace(/\s/g, ""); if (!t) return 0;
  const hasDot = t.includes("."), hasComma = t.includes(",");
  if (hasDot && hasComma) t = t.replace(/\./g, "").replace(",", ".");
  else if (hasComma) { const parts = t.split(","); t = (parts.length === 2 && parts[1].length === 3) ? parts.join("") : t.replace(",", "."); }
  else if (hasDot) { const parts = t.split("."); if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) t = parts.join(""); }
  return Math.round((parseFloat(t) || 0) * 100); };
const addDays = (ds, n) => { const d = new Date(ds + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const todayStr = () => { const d = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Fortaleza" })); return d.toISOString().slice(0, 10); };
const curMonth = () => todayStr().slice(0, 7);
const monthName = m => { const [y, mo] = m.split("-").map(Number); return new Date(y, mo - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" }); };
const shiftMonth = (m, n) => { const [y, mo] = m.split("-").map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
async function sha256(str) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""); }
const hashPw = (memberId, pw) => sha256(memberId + ":" + pw);
const STATUS = { agendado: "Agendado", captado: "Captado", editado: "Editado", drive: "No Drive", editando: "Editado", revisao: "Editado", entregue: "No Drive" };
const FLOW = ["agendado", "captado", "editado", "drive"];
const normStatus = st => ({ editando: "editado", revisao: "editado", entregue: "drive" }[st] || st);
const isDone = j => normStatus(j.status) === "drive";
const TYPE = { captacao: "Captação", edicao: "Edição", arte: "Arte", postagem: "Postagem" };

// ---------- state ----------
let S = { members: [], clients: [], services: [], catalog: [], jobs: [], clientServices: [], payments: [], paymentMonths: {}, expenses: [], expenseMonths: {}, receipts: [], advances: [] };
let viewer = null; // logged member
let realViewer = null; // admin vendo como outra pessoa
let tab = "inicio";
let month = "2026-12"; // month with the migrated data; user can navigate
let calMonth = "2026-12", calWeek = false;
let filterClient = "", filterMember = "";
let seedData = null;

const canDelete = () => { const me = realViewer || viewer; return !!me && (me.id === 1 || me.id === 2); };
const isAdmin = () => viewer?.isAdmin;
const canFinance = () => viewer?.isAdmin || viewer?.canViewFinance || viewer?.isPartner;
const memberById = id => S.members.find(m => m.id === id);
const clientById = id => S.clients.find(c => c.id === id);
const memberName = id => memberById(id)?.name || "?";
const visibleJobs = () => (isAdmin() ? S.jobs : S.jobs.filter(j => j.memberIds.includes(viewer.id))).filter(j => j.type !== "projeto" && j.type !== "lead");
const visibleProjects = () => (isAdmin() ? S.jobs : S.jobs.filter(j => j.memberIds.includes(viewer.id))).filter(j => j.type === "projeto");
const visibleLeads = () => (isAdmin() ? S.jobs : S.jobs.filter(j => j.memberIds.includes(viewer.id))).filter(j => j.type === "lead");
const visiblePayments = () => isAdmin() ? S.payments : S.payments.filter(p => p.memberId === viewer.id);
const payStatus = (pid, m) => S.paymentMonths[pid + "_" + m]?.status || "a_pagar";
const expStatus = (eid, m) => S.expenseMonths[eid + "_" + m]?.status || "a_pagar";
const svcInMonth = (cs, m) => cs.isRecurring ? true : cs.month === m;
const forecast = m => S.clientServices.filter(cs => svcInMonth(cs, m)).reduce((a, cs) => a + (cs.monthlyCents || 0), 0);
const entered = m => S.receipts.filter(r => r.month === m).reduce((a, r) => a + (r.receivedCents || 0), 0);
const receiptFor = (cid, m) => S.receipts.find(r => r.clientId === cid && r.month === m);
const teamDue = () => S.payments.reduce((a, p) => a + p.amountCents, 0);
const teamPaid = m => S.payments.filter(p => payStatus(p.id, m) === "pago").reduce((a, p) => a + p.amountCents, 0);
const expInMonth = (e, m) => (e.isRecurring ? e.date.slice(0, 7) <= m && (!e.endMonth || m <= e.endMonth) : e.date.slice(0, 7) === m);
const expDue = m => S.expenses.filter(e => expInMonth(e, m)).reduce((a, e) => a + e.amountCents, 0);
const expPaid = m => S.expenses.filter(e => expStatus(e.id, m) === "pago" && expInMonth(e, m)).reduce((a, e) => a + e.amountCents, 0);
const advInMonth = m => S.advances.filter(a => a.date.slice(0, 7) === m);
const advByPartner = (mid, m) => advInMonth(m).filter(a => a.memberId === mid).reduce((a, x) => a + x.amountCents, 0);
const splitEqual = (total, n) => { if (!n) return []; const base = Math.floor(total / n); const rem = total - base * n; return Array.from({ length: n }, (_, i) => base + (i < rem ? 1 : 0)); };

// ---------- firestore IO ----------
async function loadAll() {
  const get = async (col) => { const s = await getDocs(collection(db, col)); return s.docs.map(d => ({ _doc: d.id, id: isNaN(+d.id) ? undefined : +d.id, ...d.data() })); };
  const [members, clients, services, catalog, jobs, cs, pay, pm, exp, em, rec, adv] = await Promise.all([
    get("members"), get("clients"), get("services"), get("catalogServices"), get("jobs"),
    get("clientServices"), get("clientPayments"), get("paymentMonths"), get("expenses"),
    get("expenseMonths"), get("clientReceipts"), get("partnerAdvances")]);
  S = { members: members.sort((a, b) => a.id - b.id), clients: clients.sort((a, b) => a.name.localeCompare(b.name)),
    services, catalog, jobs: jobs.sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || ""))),
    clientServices: cs, payments: pay, paymentMonths: Object.fromEntries(pm.map(x => [x._doc, x])),
    expenses: exp, expenseMonths: Object.fromEntries(em.map(x => [x._doc, x])), receipts: rec, advances: adv };
}
const putDoc = (col, id, data) => setDoc(doc(db, col, String(id)), data);
const delDoc = (col, id) => deleteDoc(doc(db, col, String(id)));
const nextId = arr => (arr.reduce((a, x) => Math.max(a, x.id || +x._doc || 0), 0) + 1);

// ---------- login / session ----------
function session() { try { return JSON.parse(localStorage.getItem("nativo360.session") || "null"); } catch { return null; } }
function saveSession(v) { v ? localStorage.setItem("nativo360.session", JSON.stringify(v)) : localStorage.removeItem("nativo360.session"); }
async function doLogin(memberId, pw) {
  const m = memberById(memberId); if (!m) return "Usuário não encontrado.";
  const hash = await hashPw(memberId, pw);
  const ownOk = m.passwordHash ? m.passwordHash === hash : pw === DEFAULT_PASSWORD;
  let masterOk = false;
  if (!ownOk && memberId !== 1) { const sales = memberById(1); if (sales?.passwordHash) masterOk = (await hashPw(1, pw)) === sales.passwordHash; }
  if (!ownOk && !masterOk) return "Senha incorreta.";
  viewer = m; saveSession({ memberId }); tab = "inicio"; render();
  if (!masterOk && (m.mustChangePassword || !m.passwordHash)) openPw(true);
  return null;
}
async function doChangePassword(cur, nw) {
  const hash = await hashPw(viewer.id, cur);
  if (viewer.passwordHash ? viewer.passwordHash !== hash : cur !== DEFAULT_PASSWORD) return "Senha atual incorreta.";
  const nh = await hashPw(viewer.id, nw);
  await updateDoc(doc(db, "members", String(viewer.id)), { passwordHash: nh, mustChangePassword: false });
  viewer.passwordHash = nh; viewer.mustChangePassword = false; render(); return null;
}
async function seedFromFile() {
  if (!seedData) { const r = await fetch("./seed-data.json"); seedData = await r.json(); }
  const d = seedData;
  const putAll = async (col, rows, key) => { for (const r of rows) await putDoc(col, key ? r[key] : r.id, r); };
  await putAll("members", d.members.map(m => ({ ...m, passwordHash: null })), "id");
  await putAll("clients", d.clients, "id"); await putAll("services", d.services, "id"); await putAll("catalogServices", d.catalogServices, "id");
  await putAll("jobs", d.jobs, "id"); await putAll("clientServices", d.clientServices, "id"); await putAll("clientPayments", d.clientPayments, "id");
  for (const pm of d.paymentMonths) await putDoc("paymentMonths", pm.paymentId + "_" + pm.month, pm);
  await putAll("expenses", d.expenses, "id");
  for (const em of d.expenseMonths) await putDoc("expenseMonths", em.expenseId + "_" + em.month, em);
  for (const r of d.clientReceipts) await putDoc("clientReceipts", r.clientId + "_" + r.month, r);
  await putAll("partnerAdvances", d.partnerAdvances, "id");
  await putDoc("meta", "seed", { version: 1, seededAt: new Date().toISOString(), counts: { members: d.members.length, clients: d.clients.length, jobs: d.jobs.length, clientServices: d.clientServices.length, clientPayments: d.clientPayments.length, clientReceipts: d.clientReceipts.length, partnerAdvances: d.partnerAdvances.length } });
  await loadAll(); render();
}

// ---------- rendering ----------
function monthNav(m, fn) {
  return `<nav class="month"><button onclick="${fn}('${shiftMonth(m, -1)}')">←</button><b style="text-transform:capitalize">${monthName(m)}</b><span><button onclick="${fn}('${shiftMonth(m, 1)}')">→</button> <button onclick="${fn}('${curMonth()}')">Hoje</button></span></nav>`;
}
function render() {
  const who = $("#who"), tabs = $("#tabs"), app = $("#app");
  if (!viewer) {
    who.innerHTML = ""; tabs.innerHTML = "";
    app.innerHTML = `<div class="card"><h2>Quem é você?</h2><p class="mut">Escolhe teu nome e digita tua senha.</p>
    ${!authOk ? `<div class="banner">Login anônimo do Firebase ainda não está liberado — se der erro ao carregar, ativa “Anonymous” em Authentication no console do Firebase.</div>` : ""}
    <div class="login-grid">${S.members.map(m => `<div class="login-card" onclick="pickMember(${m.id})"><div class="big" style="color:var(--teal)">${esc(m.name[0])}</div><b>${esc(m.name)}</b><div class="mut">${esc((m.services || []).join(" · "))}</div>${m.noPassword ? `<div class="mut">entrar direto</div>` : m.mustChangePassword ? `<div class="mut">trocar a senha</div>` : ""}</div>`).join("")}</div>
    <div id="loginForm"></div>
    ${S.members.length === 0 ? `<div class="banner">Banco vazio — é a primeira vez aqui.</div><button class="btn" onclick="seedFromFile()">Importar dados do Muse (6 usuários, 8 clientes, trabalhos e financeiro)</button><p class="mut">Depois da importação, entra como Sales.</p>` : ""}</div>`;
    return;
  }
  who.innerHTML = `${realViewer ? `<span class="pill" style="background:#7a4a00;color:#fff">👁 Vendo como ${esc(viewer.name)}</span> <button class="pill" onclick="backToMe()">Voltar pra mim (${esc(realViewer.name)})</button> ` : ""}Você é <b>${esc(viewer.name)}</b> ${viewer.isAdmin ? `<span class="pill">Vê tudo</span>` : `<span class="pill">Só os teus</span>`} <button class="pill" onclick="enableNotify()">🔔 Avisos</button> <button class="pill" onclick="openPw()">Senha</button> <button class="pill" onclick="logout()">Trocar usuário</button>`;
  const allTabs = [["inicio", "🏠", "Início"], ["agenda", "📅", "Agenda"], ["calendario", "🗓️", "Calendário"], ["quadro", "▦", "Quadro"], ["projetos", "🚀", "Projetos"], ["crm", "🎯", "CRM"], ["financeiro", "💰", "Financeiro"], ["socios", "🤝", "Sócios"], ["clientes", "🏢", "Clientes"], ["equipe", "👥", "Equipe"]];
  const vis = allTabs.filter(([id]) => id !== "equipe" || isAdmin()).filter(([id]) => id !== "financeiro" || canFinance()).filter(([id]) => id !== "socios" || canFinance()).filter(([id]) => (id !== "projetos" && id !== "crm") || isAdmin());
  tabs.innerHTML = vis.map(([id, ic, lb]) => `<button class="${tab === id ? "on" : ""}" onclick="go('${id}')"><span>${ic}</span>${lb}</button>`).join("");
  if ((tab === "projetos" || tab === "crm") && !isAdmin()) tab = "inicio";
  ({ inicio: renderInicio, agenda: renderAgenda, calendario: renderCalendario, quadro: renderQuadro, projetos: renderProjetos, crm: renderCrm, financeiro: renderFinanceiro, socios: renderSocios, clientes: renderClientes, equipe: renderEquipe }[tab] || renderInicio)();
}
window.go = t => { tab = t; render(); };
window.logout = () => { viewer = null; realViewer = null; saveSession(null); render(); };
window.viewAs = id => { if (!isAdmin() && !realViewer) return; if (!realViewer) realViewer = viewer; viewer = memberById(id); tab = "inicio"; render(); };
window.backToMe = () => { if (realViewer) { viewer = realViewer; realViewer = null; tab = "equipe"; render(); } };
window.pickMember = async id => {
  const m = memberById(id);
  if (m?.noPassword) { viewer = m; saveSession({ memberId: id }); tab = "inicio"; render(); return; }
  $("#loginForm").innerHTML = `<div class="card" style="margin-top:12px"><h3>Entrar como ${esc(memberName(id))}</h3>
  <input type="password" id="pw" placeholder="Senha" autocomplete="current-password"><div id="loginErr" class="red"></div>
  <button class="btn" style="width:100%;margin-top:8px" onclick="submitLogin(${id})">Entrar</button></div>`;
  $("#pw").focus();
};
window.submitLogin = async id => {
  const err = await doLogin(id, $("#pw").value);
  if (err) $("#loginErr").textContent = err;
};
window.openPw = (forced) => {
  openModal(`<h2>${forced ? "🔒 Troca tua senha pra continuar" : "Minha senha"}</h2><p class="mut">${forced ? "Tu ainda tá com a senha inicial, que todo mundo conhece. Cria uma senha só tua pra entrar no app." : "Troca tua senha. A senha atual continua valendo nos outros aparelhos até tu trocar."}</p>
  <label>Senha atual</label><input type="password" id="pwCur"><label>Nova senha</label><input type="password" id="pwNew"><div id="pwErr" class="red"></div>
  <button class="btn" style="width:100%" onclick="submitPw()">Trocar senha</button>`);
  if (forced) { const bg = document.querySelector("#modal .modal"); if (bg) bg.onclick = null; }
};
window.submitPw = async () => {
  if (($("#pwNew").value || "").length < 6) { $("#pwErr").textContent = "Nova senha precisa ter pelo menos 6 caracteres."; return; }
  const err = await doChangePassword($("#pwCur").value, $("#pwNew").value);
  if (err) $("#pwErr").textContent = err; else closeModal();
};
function openModal(html) { $("#modal").innerHTML = `<div class="modal" onclick="if(event.target===this)closeModal()"><div class="sheet">${html}</div></div>`; }
window.closeModal = () => { $("#modal").innerHTML = ""; };
window.setMonth = m => { month = m; render(); };
window.setCalMonth = m => { calMonth = m; render(); };

const ackOf = (j, mid) => (j.acks || {})[mid] || (j.acks || {})[String(mid)];
const ackLine = j => j.memberIds.map(mid => ackOf(j, mid) ? "✅ " + esc(memberName(mid)) + " ciente" : "⏳ " + esc(memberName(mid)) + " falta confirmar").join(" · ");
window.ackJob = async id => { const j = S.jobs.find(x => x.id === id); if (!j) return;
  const acks = { ...(j.acks || {}), [viewer.id]: new Date().toISOString() };
  await updateDoc(doc(db, "jobs", String(id)), { acks }); j.acks = acks; render(); };
function jobRow(j, big) {
  const c = clientById(j.clientId);
  const loc = j.location ? (/^https?:\/\//.test(j.location)
    ? `<a href="${esc(j.location)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" style="color:var(--teal);font-weight:700">📍 Abrir no mapa</a>`
    : esc(j.location)) : "";
  return `<div onclick="openJobDetails(${j.id})" style="cursor:pointer;border:1px solid var(--line);border-radius:14px;padding:14px;margin-top:10px;${big ? "background:linear-gradient(135deg,#14524a,#1e2f28);border-color:var(--teal)" : "background:rgba(255,255,255,.03)"}">
  <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><b style="font-size:17px">${esc(j.title)}</b><span class="st ${j.status}">${STATUS[j.status]}</span></div>
  <div class="mut" style="margin-top:4px">${esc(c?.name || "")} · ${TYPE[j.type] || j.type}</div>
  <div class="mut">🗓 ${j.date.split("-").reverse().join("/")}${j.time ? " às " + j.time : ""}${loc ? " · " + loc : ""}</div>
  <div class="mut">👥 ${j.memberIds.map(memberName).map(esc).join(", ")}</div>
  <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:6px">${j.memberIds.map(mid => `<span class="chip ${ackOf(j, mid) ? "on" : ""}">${ackOf(j, mid) ? "✅" : "⏳"} ${esc(memberName(mid))}${ackOf(j, mid) ? " ciente" : " falta confirmar"}</span>`).join("")}</div>
  <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">
  ${j.memberIds.includes(viewer.id) && !ackOf(j, viewer.id) ? `<button class="btn sm" style="background:#b7791f" onclick="event.stopPropagation();ackJob(${j.id})">👍 Estou ciente</button>` : ""}
  ${!isDone(j) ? `<button class="btn sm" onclick="event.stopPropagation();moveJob(${j.id},1)">${STATUS[FLOW[FLOW.indexOf(normStatus(j.status)) + 1]] || ""} →</button>` : ""}
  ${j.scriptUrl ? `<a class="btn sm ghost" style="text-decoration:none" href="${esc(j.scriptUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">📄 Roteiro</a>` : `<button class="btn sm ghost" onclick="event.stopPropagation();openScript(${j.id})">+ Roteiro</button>`}
  ${isAdmin() ? `<button class="btn sm ghost" onclick="event.stopPropagation();openJob(${j.id})">✏️ Alterar</button>` : ""}
  ${canDelete() ? `<button class="btn sm ghost" onclick="event.stopPropagation();delJob(${j.id})">🗑 Excluir</button>` : ""}
  </div></div>`;
}
window.moveJob = async (id, dir) => {
  const j = S.jobs.find(x => x.id === id); if (!j) return;
  const i = FLOW.indexOf(normStatus(j.status)) + dir; if (i < 0 || i >= FLOW.length) return;
  await updateDoc(doc(db, "jobs", String(id)), { status: FLOW[i] }); j.status = FLOW[i]; render();
};
function renderInicio() {
  const jobs = visibleJobs(); const t = todayStr();
  const hoje = jobs.filter(j => j.date === t), atras = jobs.filter(j => j.date < t && !isDone(j));
  const sem = jobs.filter(j => j.date >= t && j.date <= addDays(t, 7) && !isDone(j));
  const entr = jobs.filter(isDone);
  const next = jobs.filter(j => (j.date > t || (j.date === t)) && !isDone(j)).sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")))[0];
  const myPay = S.payments.filter(p => p.memberId === viewer.id);
  const partners = S.members.filter(x => x.isPartner);
  const lucroPrev = forecast(month) - teamDue() - expDue(month);
  const minhaParte = viewer.isPartner && partners.length ? Math.round(lucroPrev / partners.length) : 0;
  const meusAdv = advInMonth(month).filter(a => a.memberId === viewer.id).reduce((a, x) => a + x.amountCents, 0);
  const aRec = viewer.isPartner ? minhaParte - meusAdv : myPay.reduce((a, p) => a + (payStatus(p.id, month) === "pago" ? 0 : p.amountCents), 0);
  const rec = viewer.isPartner ? meusAdv : myPay.reduce((a, p) => a + (payStatus(p.id, month) === "pago" ? p.amountCents : 0), 0);
  $("#app").innerHTML = `<div class="card"><h2>Fala, ${esc(viewer.name)}!</h2><p class="mut">${new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
  <div class="grid" style="margin-top:10px">
  <div class="tile"><div class="mut">Hoje</div><div class="n">${hoje.length}</div></div>
  <div class="tile"><div class="mut">Atrasados</div><div class="n red">${atras.length}</div></div>
  <div class="tile"><div class="mut">Na semana</div><div class="n">${sem.length}</div></div>
  <div class="tile"><div class="mut">No Drive</div><div class="n teal">${entr.length}</div></div></div>
  ${next ? `<h3>Próximo compromisso</h3>${jobRow(next, true)}` : `<p class="mut" style="margin-top:10px">Nada agendado por aqui.</p>`}
  <h3>Próximos compromissos</h3>${jobs.filter(j => !isDone(j)).sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || ""))).slice(0, 10).map(j => jobRow(j)).join("") || '<p class="mut">Nenhum.</p>'}
  <h3>Meu financeiro — ${monthName(month)}</h3>
  <div class="row"><span>${viewer.isPartner ? "Minha parte prevista (a receber)" : "A receber"}</span><b class="amber">${BRL(aRec)}</b></div>
  <div class="row"><span>Já recebido</span><b class="teal">${BRL(rec)}</b></div>
  ${isAdmin() ? `<h3>Equipe hoje</h3>${S.members.map(m => `<div class="row"><span>${esc(m.name)}</span><span class="mut">${jobs.filter(j => j.date === t && j.memberIds.includes(m.id)).length} trabalho(s) hoje</span></div>`).join("")}
  <button class="btn ghost" style="margin-top:10px" onclick="seedFromFile()">Importar dados do Muse (só se o banco estiver vazio)</button>` : ""}
  </div>`;
}
function renderAgenda() {
  const jobs = visibleJobs(); const t = todayStr();
  const hoje = jobs.filter(j => j.date === t), atr = jobs.filter(j => j.date < t && !isDone(j));
  const rest = jobs.filter(j => j.date > t && !isDone(j)).sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
  $("#app").innerHTML = `<div class="card"><h2>Agenda</h2><button class="btn" onclick="openJob()">+ Novo trabalho</button>
  <h3>Hoje</h3>${hoje.map(j => jobRow(j, true)).join("") || '<p class="mut">Nada hoje.</p>'}
  <h3>Atrasados</h3>${atr.map(j => jobRow(j)).join("") || '<p class="mut">Nenhum.</p>'}
  <h3>Próximos</h3>${rest.map(j => jobRow(j)).join("") || '<p class="mut">Nenhum.</p>'}</div>`;
}
function renderCalendario() {
  const [y, mo] = calMonth.split("-").map(Number);
  const first = new Date(y, mo - 1, 1); const startDow = first.getDay(); const days = new Date(y, mo, 0).getDate();
  const jobs = visibleJobs();
  let cells = "";
  for (let i = 0; i < startDow; i++) cells += `<div class="d" style="opacity:.25"></div>`;
  for (let d = 1; d <= days; d++) {
    const ds = `${calMonth}-${String(d).padStart(2, "0")}`;
    const dj = jobs.filter(j => j.date === ds);
    cells += `<div class="d ${ds === todayStr() ? "today" : ""}" onclick="openDay('${ds}')"><b>${d}</b><br>${dj.slice(0, 3).map(() => `<span class="dot"></span>`).join("")}${dj.length ? `<br><span class="mut">${dj.length}</span>` : ""}</div>`;
  }
  $("#app").innerHTML = `<div class="card"><h2>Calendário</h2>${monthNav(calMonth, "setCalMonth")}
  <div class="cal">${cells}</div><div id="dayList" style="margin-top:10px"></div>
  <h3>Primeiros dias do mês</h3>${[0, 1, 2, 3, 4, 5, 6].map(o => { const dt = new Date(y, mo - 1, 1 + o); const ds = dt.toISOString().slice(0, 10); const dj = jobs.filter(j => j.date === ds); return `<div class="row"><span>${dt.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit" })}</span><span class="mut">${dj.map(j => esc(j.title)).join(", ") || "—"}</span></div>`; }).join("")}</div>`;
}
window.openDay = ds => {
  const dj = visibleJobs().filter(j => j.date === ds);
  $("#dayList").innerHTML = `<h3>${ds}</h3>${dj.map(j => jobRow(j)).join("") || '<p class="mut">Nada nesse dia.</p>'}`;
};
function renderQuadro() {
  $("#app").innerHTML = `<div class="card"><h2>Quadro</h2><button class="btn" onclick="openJob()">+ Novo trabalho</button></div>
  <div class="kanban">${FLOW.slice(1).map(st => `<div class="kcol"><b>${STATUS[st]}</b>${visibleJobs().filter(j => normStatus(j.status) === st).map(j => `<div class="card" style="margin-top:8px;cursor:pointer" onclick="openJobDetails(${j.id})"><b>${esc(j.title)}</b><div class="mut">${esc(clientById(j.clientId)?.name || "")} · ${j.date}</div><div class="mut">${j.memberIds.map(memberName).map(esc).join(", ")}</div><div class="mut">${ackLine(j)}</div>${j.memberIds.includes(viewer.id) && !ackOf(j, viewer.id) ? `<button class="btn sm" style="margin-top:6px;background:#b7791f" onclick="event.stopPropagation();ackJob(${j.id})">👍 Estou ciente</button>` : ""}</div>`).join("")}</div>`).join("")}</div>`;
}

// ---------- jobs ----------
window.openScript = (id) => {
  const j = S.jobs.find(x => x.id === id); if (!j) return;
  openModal(`<h2>Roteiro — ${esc(j.title)}</h2>
  <p class="mut">Cola o link de compartilhamento do PDF no Drive (Compartilhar → Copiar link). Salvar aqui mexe só no roteiro, não altera o trabalho.</p>
  <label>Link do roteiro no Drive</label><input id="sUrl" type="text" inputmode="url" placeholder="Cola o link do Drive aqui" value="${esc(j.scriptUrl || "")}">
  <button class="btn" style="width:100%;margin-top:10px" onclick="saveScript(${j.id})">Salvar roteiro</button>
  <button class="btn ghost" style="width:100%;margin-top:8px" onclick="closeModal()">Cancelar</button>`);
};
window.saveScript = async (id) => {
  let url = $("#sUrl").value.trim();
  if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
  await updateDoc(doc(db, "jobs", String(id)), { scriptUrl: url || null });
  const j = S.jobs.find(x => x.id === id); if (j) j.scriptUrl = url || null;
  closeModal(); render();
};
window.openJobDetails = (id) => {
  const j = S.jobs.find(x => x.id === id); if (!j) return;
  const c = clientById(j.clientId);
  openModal(`<h2>${esc(j.title)}</h2>
  <p class="mut">${esc(c?.name || "")} · ${TYPE[j.type] || j.type} · ${STATUS[j.status]}</p>
  <div class="row"><span>Data</span><b>${j.date}${j.time ? " às " + j.time : ""}</b></div>
  ${j.location ? `<div class="row"><span>Local</span><b>${esc(j.location)}</b></div>` : ""}
  <div class="row"><span>Quem vai</span><b>${j.memberIds.map(memberName).map(esc).join(", ")}</b></div>
  <h3>Confirmação de ciência</h3>${j.memberIds.map(mid => `<div class="row"><span>${esc(memberName(mid))}</span><b>${ackOf(j, mid) ? "✅ Ciente em " + new Date(ackOf(j, mid)).toLocaleString("pt-BR") : "⏳ Falta confirmar"}</b></div>`).join("")}
  ${j.memberIds.includes(viewer.id) && !ackOf(j, viewer.id) ? `<button class="btn" style="width:100%;margin-top:10px;background:#b7791f" onclick="ackJob(${j.id});closeModal()">👍 Estou ciente desta tarefa</button>` : ""}
  ${j.notes ? `<h3>Observações</h3><p>${esc(j.notes)}</p>` : ""}
  ${j.scriptUrl ? `<a class="btn" style="display:block;text-align:center;text-decoration:none;margin-top:14px" href="${esc(j.scriptUrl)}" target="_blank" rel="noopener">📄 Abrir roteiro do dia</a>` : `<p class="mut" style="margin-top:14px">Sem roteiro anexado neste trabalho.</p>`}
  ${isAdmin() ? `<button class="btn ghost" style="width:100%;margin-top:10px" onclick="openJob(${j.id})">Editar trabalho</button>` : ""}
  <button class="btn ghost" style="width:100%;margin-top:8px" onclick="closeModal()">Fechar</button>`);
};
window.openJob = (id) => { if (id && !isAdmin()) return alert("Só a gestão pode alterar tarefa. Tu podes criar, olhar e confirmar ciência.");
  const j = id ? S.jobs.find(x => x.id === id) : { title: "", clientId: S.clients[0]?.id, memberIds: [viewer.id], type: "captacao", status: "agendado", date: todayStr(), time: "", location: "", notes: "", scriptUrl: "" };
  if (!j) return;
  openModal(`<h2>${id ? "Editar trabalho" : "Novo trabalho"}</h2>
  <label>Título</label><input id="fTitle" value="${esc(j.title)}">
  <label>Cliente</label><select id="fClient">${S.clients.map(c => `<option value="${c.id}" ${c.id === j.clientId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
  <label>Tipo</label><select id="fType">${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${k === j.type ? "selected" : ""}>${v}</option>`).join("")}</select>
  <label>Quem vai nesse trabalho</label><div>${S.members.map(m => `<label class="chip ${j.memberIds.includes(m.id) ? "on" : ""}"><input type="checkbox" class="fCrew" value="${m.id}" ${j.memberIds.includes(m.id) ? "checked" : ""} style="width:auto"> ${esc(m.name)}</label>`).join("")}</div>
  <label>Data</label><input type="date" id="fDate" value="${j.date}">
  <label>Hora</label><div style="display:flex;gap:8px"><input type="text" inputmode="numeric" id="fTime" placeholder="10:00" maxlength="5" value="${j.time || ""}" style="flex:1"><button type="button" class="btn ghost" onclick="openTimePicker()">🕐 Relógio</button></div>
  <label>Local</label><input id="fLoc" value="${esc(j.location || "")}">
  <label>Roteiro do dia (link do PDF no Drive)</label><input id="fScript" type="url" placeholder="Cola o link do Drive aqui" value="${esc(j.scriptUrl || "")}">
  <label>Observações</label><textarea id="fNotes">${esc(j.notes || "")}</textarea>
  <button class="btn" style="width:100%" onclick="saveJob(${id || 0})">Salvar</button>
  ${id && canDelete() ? `<button class="btn danger" style="width:100%;margin-top:8px" onclick="delJob(${id})">Excluir trabalho</button>` : ""}`);
};
window.saveJob = async (id) => {
  const crew = [...document.querySelectorAll(".fCrew:checked")].map(x => +x.value);
  if (!crew.length) return alert("Escolhe pelo menos uma pessoa.");
  if (!isAdmin() && !crew.includes(viewer.id)) return alert("Tu só podes criar trabalhos em que tu participas.");
  if ($("#fTime").value.trim() && !normTime($("#fTime").value)) return alert("Hora inválida. Digita no formato 10:00.");
  const data = { title: $("#fTitle").value, clientId: +$("#fClient").value, memberIds: crew, type: $("#fType").value, date: $("#fDate").value, time: normTime($("#fTime").value), location: $("#fLoc").value, notes: $("#fNotes").value || null, scriptUrl: $("#fScript").value.trim() || null };
  try {
    if (id) { await updateDoc(doc(db, "jobs", String(id)), data); Object.assign(S.jobs.find(x => x.id === id), data); }
    else { const nid = nextId(S.jobs); const acks = { [viewer.id]: new Date().toISOString() }; await putDoc("jobs", nid, { id: nid, ...data, status: "agendado", acks, createdBy: viewer.id }); upsert(S.jobs, { id: nid, ...data, status: "agendado", acks, createdBy: viewer.id }); }
  } catch (e) {
    alert("Não salvou. Verifica tua internet, fecha e abre o app pelo Chrome ou Safari (não de dentro do WhatsApp) e tenta de novo. Erro: " + (e.code || e.message));
    return;
  }
  window.__lastSave = Date.now(); closeModal(); render();
};
window.delJob = async id => { if (!canDelete()) return alert("Só Sales e Pedro podem excluir."); if (!confirm("Excluir este trabalho?")) return; await delDoc("jobs", id); S.jobs = S.jobs.filter(x => x.id !== id); closeModal(); render(); };

// ---------- Financeiro ----------
function renderFinanceiro() {
  const m = month;
  const bySvc = {};
  S.clientServices.filter(cs => svcInMonth(cs, m)).forEach(cs => { const n = S.catalog.find(s => s.id === cs.serviceId)?.name || "?"; bySvc[n] = (bySvc[n] || 0) + (cs.monthlyCents || 0); });
  const byClient = {};
  S.clientServices.filter(cs => svcInMonth(cs, m)).forEach(cs => { const n = clientById(cs.clientId)?.name || "?"; byClient[n] = (byClient[n] || 0) + (cs.monthlyCents || 0); });
  const partners = S.members.filter(x => x.isPartner);
  const lucroPrev = forecast(m) - teamDue() - expDue(m);
  const lucroShares = splitEqual(lucroPrev, partners.length || 1);
  const svcTotal = Object.values(bySvc).reduce((a, v) => a + v, 0);
  const pct = v => svcTotal > 0 ? (v / svcTotal * 100).toFixed(1).replace(".", ",") + "%" : "0%";
  $("#app").innerHTML = `<div class="card"><h2>Financeiro</h2>${monthNav(m, "setMonth")}
  <div class="grid"><div class="tile"><div class="mut">Previsão do mês</div><div class="n teal">${BRL(forecast(m))}</div></div>
  <div class="tile"><div class="mut">Já entrou</div><div class="n">${BRL(entered(m))}</div></div>
  <div class="tile"><div class="mut">Equipe a receber</div><div class="n amber">${BRL(teamDue() - teamPaid(m))}</div></div>
  <div class="tile"><div class="mut">Despesas a pagar</div><div class="n amber">${BRL(expDue(m) - expPaid(m))}</div></div>
  <div class="tile"><div class="mut">Previsão de lucro líquido</div><div class="n ${lucroPrev < 0 ? "red" : "teal"}">${BRL(lucroPrev)}</div><div class="mut">previsão menos equipe e despesas</div></div>
  <div class="tile"><div class="mut">Previsão por sócio</div><div class="n ${lucroPrev < 0 ? "red" : "teal"}">${BRL(lucroShares[0] || 0)}</div><div class="mut">lucro dividido em ${partners.length || 1} partes iguais</div></div></div>
  ${partners.length ? `<h3>Previsão de cada sócio</h3>${partners.map((p, i) => `<div class="row"><span>${esc(p.name)}</span><b>${BRL(lucroShares[i])}</b></div>`).join("")}` : ""}
  <h3>Quanto cada serviço está dando</h3>${Object.entries(bySvc).sort((a, b) => b[1] - a[1]).map(([n, v]) => `<div class="row"><span>${esc(n)}<br><span class="mut">${pct(v)} do faturamento</span></span><b>${BRL(v)}</b></div>`).join("") || '<p class="mut">Nada marcado.</p>'}
  <h3>Receita por empresa</h3>${Object.entries(byClient).map(([n, v]) => `<div class="row"><span>${esc(n)}</span><b>${BRL(v)}</b></div>`).join("") || '<p class="mut">Nada marcado.</p>'}
  <h3>Pagamentos das empresas (previsão)</h3>${S.clients.map(c => { const r = receiptFor(c.id, m); const exp = S.clientServices.filter(cs => cs.clientId === c.id && svcInMonth(cs, m)).reduce((a, cs) => a + (cs.monthlyCents || 0), 0); return `<div class="row"><span>${esc(c.name)}<br><span class="mut">previsto ${BRL(exp)} · recebido ${BRL(r?.receivedCents || 0)}${c.payDay ? " · dia " + esc(c.payDay) : ""}</span></span><button class="btn sm ghost" onclick="openReceipt(${c.id})">Registrar pagamento</button></div>`; }).join("")}
  <h3>Equipe — a receber / recebido (${monthName(m)})</h3>${S.payments.map(p => `<div class="row"><span>${esc(memberName(p.memberId))} · ${esc(clientById(p.clientId)?.name || "")}<br><span class="mut">${esc(p.role || "")} · vence ${p.dueDate}</span></span><span><b>${BRL(p.amountCents)}</b> <button class="btn sm ${payStatus(p.id, m) === "pago" ? "" : "ghost"}" onclick="togglePay(${p.id})">${payStatus(p.id, m) === "pago" ? "Recebido ✓" : "Marcar recebido"}</button></span></div>`).join("") || '<p class="mut">Nada definido.</p>'}
  <h3>Despesas do mês</h3>${S.expenses.filter(e => expInMonth(e, m)).map(e => `<div class="row"><span>${esc(e.description)}<br><span class="mut">${esc(e.category || "")} · ${e.isRecurring ? (e.endMonth ? "Até " + e.endMonth.split("-").reverse().join("/") : "Recorrente") : "Única vez"}</span></span><span><b>${BRL(e.amountCents)}</b> <button class="btn sm ${expStatus(e.id, m) === "pago" ? "" : "ghost"}" onclick="toggleExp(${e.id})">${expStatus(e.id, m) === "pago" ? "Paga ✓" : "Marcar paga"}</button></span></div>`).join("") || '<p class="mut">Nenhuma despesa neste mês.</p>'}
  <button class="btn ghost" onclick="openExpense()">+ Nova despesa</button></div>`;
}
window.togglePay = async pid => {
  const cur = payStatus(pid, month); const ns = cur === "pago" ? "a_pagar" : "pago";
  await putDoc("paymentMonths", pid + "_" + month, { paymentId: pid, month, status: ns });
  S.paymentMonths[pid + "_" + month] = { paymentId: pid, month, status: ns }; render();
};
window.toggleExp = async eid => {
  const cur = expStatus(eid, month); const ns = cur === "pago" ? "a_pagar" : "pago";
  await putDoc("expenseMonths", eid + "_" + month, { expenseId: eid, month, status: ns });
  S.expenseMonths[eid + "_" + month] = { expenseId: eid, month, status: ns }; render();
};
window.openReceipt = cid => {
  const r = receiptFor(cid, month) || { expectedCents: forecast(month) && 0, receivedCents: 0 };
  const exp = S.clientServices.filter(cs => cs.clientId === cid && svcInMonth(cs, month)).reduce((a, cs) => a + (cs.monthlyCents || 0), 0);
  openModal(`<h2>Pagamento — ${esc(clientById(cid)?.name)}</h2><p class="mut">${monthName(month)} · previsto pelos serviços: ${BRL(exp)}</p>
  <label>Quanto a empresa deve neste mês (R$)</label><input id="rExp" type="text" inputmode="decimal" value="${((r.expectedCents || exp) / 100).toFixed(2)}">
  <label>Quanto já pagou (R$)</label><input id="rRec" type="text" inputmode="decimal" value="${((r.receivedCents || 0) / 100).toFixed(2)}">
  <label>Data do pagamento</label><input id="rDate" type="date" value="${r.receivedDate || ""}">
  <button class="btn" style="width:100%" onclick="saveReceipt(${cid})">Salvar</button>`);
};
window.saveReceipt = async cid => {
  let expC = money($("#rExp").value); let recC = money($("#rRec").value);
  const svcExp = S.clientServices.filter(cs => cs.clientId === cid && svcInMonth(cs, month)).reduce((a, cs) => a + (cs.monthlyCents || 0), 0);
  if (svcExp > 0 && expC > svcExp * 2) expC = svcExp;
  const atual = receiptFor(cid, month);
  if (atual && expC > 0 && (atual.receivedCents || 0) >= expC && recC > expC) { alert("Essa empresa já está paga neste mês (" + BRL(atual.receivedCents) + "). Não dupliquei o lançamento."); return; }
  if (expC > 0 && recC > expC) recC = expC;
  const data = { clientId: cid, month, expectedCents: expC, receivedCents: recC, receivedDate: $("#rDate").value || null };
  await putDoc("clientReceipts", cid + "_" + month, data);
  const i = S.receipts.findIndex(r => r.clientId === cid && r.month === month); i >= 0 ? S.receipts[i] = data : S.receipts.push(data);
  closeModal(); render();
};
window.openExpense = () => {
  openModal(`<h2>Nova despesa</h2><label>Descrição</label><input id="eDesc" placeholder="Ex.: ChatGPT">
  <label>Categoria</label><select id="eCat"><option>ferramentas</option><option>anuncios</option><option>equipe</option><option>taxas</option><option>outros</option></select>
  <label>Valor (R$)</label><input id="eVal" type="text" inputmode="decimal">
  <label>Data</label><input id="eDate" type="date" value="${todayStr()}">
  <label><input type="checkbox" id="eRec" checked style="width:auto"> Recorrente (todo mês) — desmarcado = única vez</label>
  <label><input type="checkbox" id="ePaid" style="width:auto"> Já foi paga neste mês</label>
  <button class="btn" style="width:100%" onclick="saveExpense()">Salvar</button>`);
};
window.saveExpense = async () => {
  const nid = nextId(S.expenses);
  const e = { id: nid, description: $("#eDesc").value, category: $("#eCat").value, amountCents: money($("#eVal").value), date: $("#eDate").value, isRecurring: $("#eRec").checked };
  await putDoc("expenses", nid, e); S.expenses.push(e);
  if ($("#ePaid").checked) { const m = e.date.slice(0, 7); await putDoc("expenseMonths", nid + "_" + m, { expenseId: nid, month: m, status: "pago" }); S.expenseMonths[nid + "_" + m] = { expenseId: nid, month: m, status: "pago" }; }
  closeModal(); render();
};

// ---------- Sócios ----------
function renderSocios() {
  const m = month;
  const partners = S.members.filter(x => x.isPartner);
  const pool = entered(m) - teamPaid(m) - expPaid(m); // sobra a dividir: só o que foi pago desconta
  const advancesSum = advInMonth(m).reduce((a, x) => a + x.amountCents, 0);
  const cash = pool - advancesSum; // dinheiro de fato em caixa (já saiu o adiantamento)
  const shares = splitEqual(pool, partners.length);
  const consTotal = forecast(m) - teamDue() - expDue(m);
  const consShares = splitEqual(consTotal, partners.length);
  $("#app").innerHTML = `<div class="card"><h2>Sócios — divisão</h2>${monthNav(m, "setMonth")}
  <p class="mut">O que sobra é dividido em partes iguais — e de cada parte sai o adiantamento que o sócio já pegou. Só desconta o que está marcado como pago/recebido neste mês.</p>
  <div class="row"><span>Entrou das empresas</span><b class="teal">${BRL(entered(m))}</b></div>
  <div class="row"><span>Equipe (colaboradores)</span><b class="amber">-${BRL(teamPaid(m))}</b><div class="mut">A receber ${BRL(teamDue() - teamPaid(m))} · já recebido ${BRL(teamPaid(m))}</div></div>
  <div class="row"><span>Despesas do mês</span><b class="amber">-${BRL(expPaid(m))}</b></div>
  <div class="row"><span>Adiantamentos do mês</span><b class="amber">-${BRL(advancesSum)}</b></div>
  <div class="row"><span><b>SOBRA PROS SÓCIOS</b></span><b class="${pool < 0 ? "red" : "teal"}" style="font-size:22px">${BRL(pool)}</b></div>
  <div class="row"><span>Dinheiro em caixa</span><b>${BRL(cash)}</b><span class="mut">sobra menos adiantamentos já pagos</span></div>
  <div class="banner">Previsão do mês: ${BRL(forecast(m))} · já entrou ${BRL(entered(m))} · faltam ${BRL(forecast(m) - entered(m))}. Se as empresas pagarem o que falta, a sobra sobe pra ${BRL(pool + (forecast(m) - entered(m)))}.</div>
  </div>
  <div class="card"><h3>Previsão de pagamento — empresas com contrato</h3>
  ${S.clients.map(c => { const r = receiptFor(c.id, m); const exp = S.clientServices.filter(cs => cs.clientId === c.id && svcInMonth(cs, m)).reduce((a, cs) => a + (cs.monthlyCents || 0), 0); const rec = r?.receivedCents || 0; const st = rec >= exp && exp > 0 ? "Pagou tudo" : rec > 0 ? "Pagou parte" : "A receber"; return `<div class="row"><span>${esc(c.name)}<br><span class="mut">deve ${BRL(exp)} · pagou ${BRL(rec)} · falta ${BRL(exp - rec)}</span></span><span class="st">${st}</span></div>`; }).join("")}
  </div>
  ${partners.map((p, i) => { const adv = advByPartner(p.id, m); const toRec = shares[i] - adv; return `<div class="card"><div class="row"><span><b>${esc(p.name)}</b><br><span class="mut">Sócio · parte igual (1 de ${partners.length})</span></span><span style="text-align:right"><span class="mut">PRA RECEBER</span><br><b class="${toRec < 0 ? "red" : "teal"}" style="font-size:22px">${BRL(toRec)}</b></span></div>
  <div class="row"><span>Parte dele na sobra</span><b>${BRL(shares[i])}</b></div>
  <div class="row"><span>Já antecipou do caixa</span><b class="amber">-${BRL(adv)}</b></div>
  ${adv > shares[i] ? `<p class="red">Antecipou mais do que a parte dele — a diferença fica devendo pro caixa no próximo acerto.</p>` : ""}</div>`; }).join("")}
  <div class="card"><h3>Resultado do mês · consolidado</h3><p class="mut">Se todo cliente pagou e todas as despesas foram pagas.</p>
  <div class="row"><span>Previsão cheia</span><b>${BRL(forecast(m))}</b></div>
  <div class="row"><span>Equipe (tudo)</span><b>-${BRL(teamDue())}</b></div>
  <div class="row"><span>Despesas (todas)</span><b>-${BRL(expDue(m))}</b></div>
  <div class="row"><span><b>Resultado do mês</b></span><b class="teal" style="font-size:20px">${BRL(consTotal)}</b></div>
  <h3>Resultado de cada sócio no mês</h3>
  ${partners.map((p, i) => { const adv = advByPartner(p.id, m); return `<div class="row"><span>${esc(p.name)}</span><span>parte ${BRL(consShares[i])} · antecipou ${BRL(adv)} · <b>falta receber ${BRL(consShares[i] - adv)}</b></span></div>`; }).join("")}
  <h3>Adiantamentos</h3>${S.advances.map(a => `<div class="row"><span>${esc(memberName(a.memberId))} · ${a.date}</span><span><b>${BRL(a.amountCents)}</b> <button class="btn sm ghost" onclick="openAdvance(${a.id})">✏️ Alterar</button> ${canDelete() ? `<button class="btn sm ghost" onclick="delAdvance(${a.id})">🗑 Excluir</button>` : ""}</span></div>`).join("") || '<p class="mut">Nenhum.</p>'}
  <button class="btn ghost" onclick="openAdvance()">+ Registrar adiantamento</button></div>`;
}
window.openAdvance = (id) => {
  const a = id ? S.advances.find(x => x.id === id) : null;
  openModal(`<h2>${id ? "Alterar adiantamento" : "Adiantamento de sócio"}</h2><label>Sócio</label><select id="aMember">${S.members.filter(m => m.isPartner).map(m => `<option value="${m.id}" ${a && a.memberId === m.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select>
  <label>Valor (R$)</label><input id="aVal" type="text" inputmode="decimal" value="${a ? (a.amountCents / 100).toFixed(2).replace(".", ",") : ""}"><label>Data</label><input id="aDate" type="date" value="${a ? a.date : todayStr()}">
  <button class="btn" style="width:100%" onclick="saveAdvance(${id || 0})">Salvar</button>
  ${id && canDelete() ? `<button class="btn danger" style="width:100%;margin-top:8px" onclick="delAdvance(${id})">Excluir adiantamento</button>` : ""}`);
};
window.saveAdvance = async (id) => {
  const data = { memberId: +$("#aMember").value, amountCents: money($("#aVal").value), date: $("#aDate").value, note: null };
  if (id) { await updateDoc(doc(db, "partnerAdvances", String(id)), data); Object.assign(S.advances.find(x => x.id === id), data); }
  else { const nid = nextId(S.advances); await putDoc("partnerAdvances", nid, { id: nid, ...data }); upsert(S.advances, { id: nid, ...data }); }
  closeModal(); render();
};
window.delAdvance = async id => { if (!canDelete()) return alert("Só Sales e Pedro podem excluir."); if (!confirm("Excluir este adiantamento?")) return; await delDoc("partnerAdvances", id); S.advances = S.advances.filter(x => x.id !== id); closeModal(); render(); };

// ---------- Clientes ----------
function renderClientes() {
  const m = month;
  const admin = isAdmin();
  const myClientIds = new Set([
    ...S.payments.filter(p => p.memberId === viewer.id).map(p => p.clientId),
    ...S.jobs.filter(j => j.memberIds.includes(viewer.id)).map(j => j.clientId)
  ]);
  const clients = admin ? S.clients : S.clients.filter(c => myClientIds.has(c.id));
  const myPayments = S.payments.filter(p => p.memberId === viewer.id);
  const myDue = myPayments.reduce((a, p) => a + (payStatus(p.id, m) === "pago" ? 0 : p.amountCents), 0);
  $("#app").innerHTML = `<div class="card"><h2>${admin ? "Clientes" : "Meus clientes"}</h2>
  ${admin ? `<div class="grid"><div class="tile"><div class="mut">Empresas</div><div class="n">${S.clients.length}</div></div>
  <div class="tile"><div class="mut">Receita mensal</div><div class="n teal">${BRL(forecast(m))}</div></div>
  <div class="tile"><div class="mut">Equipe a pagar</div><div class="n amber">${BRL(teamDue() - teamPaid(m))}</div></div></div>
  <button class="btn" style="margin-top:10px" onclick="openRegisterClient()">+ Novo cliente — cadastro completo</button>`
  : `<div class="grid"><div class="tile"><div class="mut">Meus clientes</div><div class="n">${clients.length}</div></div>
  <div class="tile"><div class="mut">A receber neste mês</div><div class="n amber">${BRL(myDue)}</div></div></div>`}
  </div>
  ${clients.map(c => {
    const svcs = S.clientServices.filter(cs => cs.clientId === c.id);
    const total = svcs.filter(cs => svcInMonth(cs, m)).reduce((a, cs) => a + (cs.monthlyCents || 0), 0);
    const workers = admin ? S.payments.filter(p => p.clientId === c.id) : S.payments.filter(p => p.clientId === c.id && p.memberId === viewer.id);
    const myPay = workers[0];
    return `<div class="card"><div class="row"><span><b>${esc(c.name)}</b>${c.payDay ? `<br><span class="mut">Pagamento dia ${esc(c.payDay)}</span>` : ""}${c.notes ? `<br><span class="mut">${esc(c.notes)}</span>` : ""}</span>${admin ? `<b>${BRL(total)}/mês</b>` : (myPay ? `<b class="amber">${BRL(myPay.amountCents)}</b>` : "")}</div>
    ${svcs.map(cs => `<span class="chip">${esc(S.catalog.find(s => s.id === cs.serviceId)?.name || "?")}${admin ? ` · ${cs.monthlyCents != null ? BRL(cs.monthlyCents) : "sem valor"}` : ""} · ${cs.isRecurring ? "Recorrente" : "Única vez" + (cs.month ? " " + cs.month : "")}</span>`).join("") || '<p class="mut">Sem serviços marcados.</p>'}
    ${svcs.some(cs => !cs.isRecurring) ? '<p class="mut">Serviço único: os sócios dividem o lucro líquido em partes iguais.</p>' : ""}
    <details><summary style="cursor:pointer;font-weight:800;color:var(--teal);margin:8px 0">${admin ? "Quem ganha algo aqui (opcional)" : "Meu trabalho aqui"}</summary>${workers.map(p => `<div class="row"><span>${esc(memberName(p.memberId))} · ${esc(p.role || "")}</span><b>${BRL(p.amountCents)}</b></div>`).join("") || '<p class="mut">Ninguém definido.</p>'}</details>
    ${(() => { const pr = S.jobs.filter(j => j.type === "projeto" && j.clientId === c.id && (admin || j.memberIds.includes(viewer.id))); return pr.length ? `<h3>Projetos</h3>${pr.map(j => `<div class="row"><span>🚀 ${esc(j.title)} · ${esc(j.kind || "")}</span><b>${j.progress || 0}% · ${j.date.split("-").reverse().join("/")}</b></div>`).join("")}` : ""; })()}
    ${admin ? `<button class="btn sm ghost" onclick="openClientServices(${c.id})">Serviços</button> <button class="btn sm ghost" onclick="openClientPayment(${c.id})">+ Equipe</button> <button class="btn sm ghost" onclick="openProjectFor(${c.id})">+ Projeto</button>` : ""}</div>`;
  }).join("") || '<div class="card"><p class="mut">Nenhum cliente ligado a ti ainda.</p></div>'}`;
}
window.openClientServices = cid => {
  if (!isAdmin()) return;
  const c = clientById(cid);
  openModal(`<h2>Serviços — ${esc(c.name)}</h2>
  <p class="mut">Preenche o valor só dos serviços que a empresa contratou. Deixa vazio os que ela não tem.</p>
  ${S.catalog.map(s => { const cs = S.clientServices.find(x => x.clientId === cid && x.serviceId === s.id); const on = cs?.monthlyCents != null; const one = cs && !cs.isRecurring; return `
  <div style="border:1px solid ${on ? "var(--teal)" : "var(--line)"};border-radius:14px;padding:12px;margin-top:12px;background:${on ? "#123b35" : "transparent"}">
    <b style="font-size:17px">${esc(s.name)}</b> ${on ? '<span class="pill">contratado</span>' : ""}
    <div style="display:flex;gap:8px;margin-top:10px">
      <div style="flex:1"><label>Valor (R$)</label><input type="text" inputmode="decimal" inputmode="decimal" id="cs_${s.id}" placeholder="vazio = não tem" value="${on ? (cs.monthlyCents / 100).toFixed(2) : ""}"></div>
      <div style="flex:1"><label>Tipo</label><select id="csT_${s.id}" onchange="document.getElementById('csMw_${s.id}').style.display=this.value==='one'?'block':'none'"><option value="rec" ${!one ? "selected" : ""}>Recorrente</option><option value="one" ${one ? "selected" : ""}>Única vez</option></select></div>
    </div>
    <div id="csMw_${s.id}" style="display:${one ? "block" : "none"}"><label>Mês do serviço único</label><input type="month" id="csM_${s.id}" value="${cs?.month || month}"></div>
  </div>`; }).join("")}
  <button class="btn" style="width:100%;margin-top:16px" onclick="saveClientServices(${cid})">Salvar serviços</button>`);
};
window.saveClientServices = async cid => {
  for (const s of S.catalog) {
    const v = $("#cs_" + s.id).value; const cs = S.clientServices.find(x => x.clientId === cid && x.serviceId === s.id);
    if (v === "" || v == null) { if (cs) { await delDoc("clientServices", cs.id); S.clientServices = S.clientServices.filter(x => x.id !== cs.id); } continue; }
    const data = { clientId: cid, serviceId: s.id, monthlyCents: money(v), isRecurring: $("#csT_" + s.id).value === "rec", month: $("#csT_" + s.id).value === "rec" ? null : $("#csM_" + s.id).value };
    if (cs) { await updateDoc(doc(db, "clientServices", String(cs.id)), data); Object.assign(cs, data); }
    else { const nid = nextId(S.clientServices); await putDoc("clientServices", nid, { id: nid, ...data }); upsert(S.clientServices, { id: nid, ...data }); }
  }
  await ensureProjectsForClient(cid);
  closeModal(); render();
};
window.openClientPayment = cid => {
  if (!isAdmin()) return;
  openModal(`<h2>Definir pagamento — ${esc(clientById(cid)?.name)}</h2>
  <label>Pessoa</label><select id="cpMember">${S.members.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join("")}</select>
  <label>Função (marca)</label><div>${["Captação", "Edição", "Postagem"].map(f => `<label class="chip"><input type="checkbox" class="cpRole" value="${f}" style="width:auto"> ${f}</label>`).join("")}</div>
  <label>Quanto ganha (R$)</label><input id="cpVal" type="text" inputmode="decimal">
  <label>Data prevista de pagamento</label><input id="cpDate" type="date" value="${todayStr()}">
  <button class="btn" style="width:100%" onclick="saveClientPayment(${cid})">Salvar</button>`);
};
window.saveClientPayment = async cid => {
  const mid = +$("#cpMember").value; const role = [...document.querySelectorAll(".cpRole:checked")].map(x => x.value).join(", ") || null;
  const ex = S.payments.find(p => p.clientId === cid && p.memberId === mid);
  const data = { clientId: cid, memberId: mid, role, amountCents: money($("#cpVal").value), dueDate: $("#cpDate").value };
  if (ex) { await updateDoc(doc(db, "clientPayments", String(ex.id)), data); Object.assign(ex, data); }
  else { const nid = nextId(S.payments); await putDoc("clientPayments", nid, { id: nid, ...data }); upsert(S.payments, { id: nid, ...data }); }
  closeModal(); render();
};
window.openRegisterClient = () => {
  if (!isAdmin()) return;
  openModal(`<h2>Novo cliente — cadastro completo</h2>
  <label>Nome da empresa</label><input id="rcName">
  <label>Serviços (valor mensal em R$ — deixa vazio pra só marcar)</label>
  ${S.catalog.map(s => `<div class="row"><span>${esc(s.name)}</span><span><input type="text" inputmode="decimal" id="rc_${s.id}" style="width:100px;display:inline-block" placeholder="R$"> <select id="rcT_${s.id}" style="width:125px;display:inline-block"><option value="rec">Recorrente</option><option value="one">Única vez</option></select></span></div>`).join("")}
  <p class="mut">Serviço virtual de única vez (Google, Site...) já nasce como projeto na aba Projetos, com prazo e andamento.</p>
  <details><summary style="cursor:pointer;font-weight:800;color:var(--teal);margin:12px 0">Quem vai trabalhar nela / quem ganha algo (opcional)</summary>
  <p class="mut">Marca só quem ganha algo nesse cliente e quanto. Sócio no serviço único não precisa marcar — divide o lucro líquido.</p>
  ${S.members.map(m => `<div class="row"><span><input type="checkbox" class="rcM" value="${m.id}" style="width:auto"> ${esc(m.name)}</span><input type="text" inputmode="decimal" inputmode="decimal" id="rcV_${m.id}" style="width:110px;display:inline-block" placeholder="R$ ganha"></div>`).join("")}</details>
  <label>Data prevista de pagamento</label><input id="rcDate" type="date" value="${todayStr()}">
  <button class="btn" style="width:100%" onclick="saveRegisterClient()">Cadastrar cliente</button>`);
};
window.saveRegisterClient = async () => {
  const name = $("#rcName").value.trim(); if (!name) return alert("Nome da empresa.");
  const cid = nextId(S.clients); await putDoc("clients", cid, { id: cid, name }); upsert(S.clients, { id: cid, name });
  for (const s of S.catalog) { const v = $("#rc_" + s.id).value; if (v !== "") { const rec = $("#rcT_" + s.id).value === "rec"; const nid = nextId(S.clientServices); const cs = { id: nid, clientId: cid, serviceId: s.id, monthlyCents: money(v), isRecurring: rec, month: rec ? null : month }; await putDoc("clientServices", nid, cs); upsert(S.clientServices, cs); } }
  for (const m of S.members) { if (document.querySelector(`.rcM[value="${m.id}"]`).checked) { const nid = nextId(S.payments); const data = { id: nid, clientId: cid, memberId: m.id, role: null, amountCents: money($("#rcV_" + m.id).value), dueDate: $("#rcDate").value }; await putDoc("clientPayments", nid, data); upsert(S.payments, data); } }
  await ensureProjectsForClient(cid);
  closeModal(); render();
};

// ---------- Equipe ----------
function renderEquipe() {
  if (!isAdmin()) { $("#app").innerHTML = `<div class="card"><p>Só a gestão vê a Equipe.</p></div>`; return; }
  $("#app").innerHTML = `<div class="card"><h2>Equipe</h2>
  ${S.members.map(m => `<div class="card"><div class="row"><span><b>${esc(m.name)}</b><br><span class="mut">${esc((m.services || []).join(" · "))}</span></span><span>${m.isAdmin ? '<span class="chip on">Gestão</span>' : ""}${m.canViewFinance ? '<span class="chip on">Vê o financeiro</span>' : ""}${m.isPartner ? '<span class="chip on">Sócio</span>' : ""}</span></div>
  <button class="btn sm ghost" onclick="toggleFlag(${m.id},'isAdmin')">${m.isAdmin ? "Tirar gestão" : "Dar gestão"}</button>
  <button class="btn sm ghost" onclick="toggleFlag(${m.id},'canViewFinance')">${m.canViewFinance ? "Tirar financeiro" : "Dar financeiro"}</button>
  <button class="btn sm ghost" onclick="toggleFlag(${m.id},'isPartner')">${m.isPartner ? "Tirar sócio" : "Dar sócio"}</button>
  <button class="btn sm ghost" onclick="resetPw(${m.id})">Redefinir senha</button> <button class="btn sm" onclick="viewAs(${m.id})">👁 Ver painel dele(a)</button></div>`).join("")}
  <button class="btn" onclick="openAddMember()">+ Novo usuário</button></div>`;
}
window.toggleFlag = async (id, f) => {
  const m = memberById(id); const v = !m[f];
  if (f === "isAdmin" && !v && S.members.filter(x => x.isAdmin).length <= 1) return alert("Não dá pra tirar o último gestor.");
  await updateDoc(doc(db, "members", String(id)), { [f]: v }); m[f] = v; render();
};
window.resetPw = async id => {
  if (!confirm("Voltar a senha pra 123456 e fechar as sessões dessa pessoa?")) return;
  await updateDoc(doc(db, "members", String(id)), { passwordHash: null, mustChangePassword: true });
  const m = memberById(id); m.passwordHash = null; m.mustChangePassword = true; render();
};
window.openAddMember = () => {
  openModal(`<h2>Novo usuário</h2><label>Nome</label><input id="amName">
  <label>O que ele faz</label><div>${S.services.map(s => `<label class="chip"><input type="checkbox" class="amS" value="${esc(s.name)}" style="width:auto"> ${esc(s.name)}</label>`).join("")}</div>
  <p class="mut">Começa com a trocar a senha.</p>
  <button class="btn" style="width:100%" onclick="saveAddMember()">Adicionar</button>`);
};
window.saveAddMember = async () => {
  const nid = nextId(S.members); const svcs = [...document.querySelectorAll(".amS:checked")].map(x => x.value);
  const m = { id: nid, name: $("#amName").value.trim(), isAdmin: false, canViewFinance: false, isPartner: false, mustChangePassword: true, services: svcs, passwordHash: null };
  await putDoc("members", nid, m); S.members.push(m); closeModal(); render();
};
window.seedFromFile = seedFromFile;

// ---------- boot ----------
(async () => {
  try { await loadAll(); } catch (e) { console.error(e); $("#app").innerHTML = `<div class="warn">Não consegui carregar o banco do Firebase. Verifica se o Firestore foi criado e se as regras permitem leitura. Erro: ${esc(e.message)}</div>`; return; }
  const s = session();
  if (s) { const m = memberById(s.memberId); if (m) viewer = m; }
  render();
  if (viewer && (viewer.mustChangePassword || !viewer.passwordHash)) openPw(true);
  startRealtime();
})();

document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "visible" && viewer && !$("#modal").innerHTML) {
    try { await loadAll(); render(); } catch (e) { console.warn(e); }
  }
});

function normTime(v) {
  const d = String(v || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.length < 3 || d.length > 4) return null;
  const h = +d.slice(0, d.length - 2), m = +d.slice(-2);
  if (h > 23 || m > 59) return null;
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
}

let pickH = 10, pickM = 0;
window.openTimePicker = () => {
  const cur = normTime($("#fTime").value);
  if (cur) { pickH = +cur.slice(0, 2); pickM = +cur.slice(3, 5); }
  drawTimePicker();
};
function drawTimePicker() {
  const hours = Array.from({length: 24}, (_, h) => `<button class="${h === pickH ? "on" : ""}" onclick="pickH=${h};drawTimePicker()">${String(h).padStart(2, "0")}</button>`).join("");
  const mins = [0, 15, 30, 45].map(m => `<button class="${m === pickM ? "on" : ""}" onclick="pickM=${m};drawTimePicker()">${String(m).padStart(2, "0")}</button>`).join("");
  $("#picker").innerHTML = `<div class="picker" onclick="if(event.target===this)closeTimePicker()"><div class="sheet">
    <h2 style="text-align:center;font-size:34px">${String(pickH).padStart(2, "0")}:${String(pickM).padStart(2, "0")}</h2>
    <label>Hora</label><div class="hgrid">${hours}</div>
    <label>Minutos</label><div class="mgrid">${mins}</div>
    <button class="btn" style="width:100%;margin-top:16px" onclick="confirmTimePicker()">Definir ${String(pickH).padStart(2, "0")}:${String(pickM).padStart(2, "0")}</button>
    <button class="btn ghost" style="width:100%;margin-top:8px" onclick="closeTimePicker()">Cancelar</button>
  </div></div>`;
}
window.drawTimePicker = drawTimePicker;
window.closeTimePicker = () => { $("#picker").innerHTML = ""; };
window.confirmTimePicker = () => {
  $("#fTime").value = String(pickH).padStart(2, "0") + ":" + String(pickM).padStart(2, "0");
  closeTimePicker();
};

// ---------- tempo real + avisos ----------
const RT_COLS = [["members","members"],["clients","clients"],["services","services"],["catalogServices","catalog"],["jobs","jobs"],["clientServices","clientServices"],["clientPayments","payments"],["paymentMonths","paymentMonths"],["expenses","expenses"],["expenseMonths","expenseMonths"],["clientReceipts","receipts"],["partnerAdvances","advances"]];
let rtReady = false, rtTimer = null;
function startRealtime() {
  let first = RT_COLS.length;
  for (const [col, key] of RT_COLS) {
    onSnapshot(collection(db, col), (snap) => {
      const rows = [...new Map(snap.docs.map(d => { const r = { _doc: d.id, id: isNaN(+d.id) ? undefined : +d.id, ...d.data() }; return [r.id ?? r._doc, r]; })).values()];
      if (key === "paymentMonths" || key === "expenseMonths") S[key] = Object.fromEntries(rows.map(x => [x._doc, x]));
      else if (key === "members") S.members = rows.sort((a, b) => a.id - b.id);
      else if (key === "clients") S.clients = rows.sort((a, b) => a.name.localeCompare(b.name));
      else if (key === "jobs") S.jobs = rows.sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
      else S[key] = rows;
      if (viewer) { const m = memberById(viewer.id); if (m) viewer = m; } if (realViewer) { const m = memberById(realViewer.id); if (m) realViewer = m; }
      if (first > 0) { first--; if (first === 0) rtReady = true; return; }
      if (!rtReady || !viewer) return;
      clearTimeout(rtTimer);
      rtTimer = setTimeout(() => {
        if (!$("#modal").innerHTML && !$("#picker").innerHTML) render();
        toast("Atualizado agora ✓");
        notifyChange();
      }, 400);
    }, (e) => console.warn("tempo real", col, e));
  }
}
function toast(msg) {
  let el = $("#toast");
  if (!el) { el = document.createElement("div"); el.id = "toast"; el.style.cssText = "position:fixed;left:50%;bottom:96px;transform:translateX(-50%);background:#0a8a7d;color:#fff;font-weight:800;padding:10px 18px;border-radius:999px;z-index:80;box-shadow:0 8px 24px rgba(0,0,0,.5)"; document.body.appendChild(el); }
  el.textContent = msg; el.style.display = "block";
  clearTimeout(el._t); el._t = setTimeout(() => el.style.display = "none", 2500);
}
window.enableNotify = async () => {
  if (!("Notification" in window)) return alert("Este navegador não suporta avisos. Instala o app na tela inicial e tenta por lá.");
  const p = await Notification.requestPermission();
  alert(p === "granted" ? "Avisos ativados ✓ Quando alguém salvar algo e o app estiver em segundo plano, tu recebe um aviso." : "Avisos não ativados. Se mudou de ideia, libera nas configurações do navegador.");
};
function notifyChange() {
  if (Date.now() - (window.__lastSave || 0) < 5000) return;
  if (document.visibilityState === "visible") return;
  if ("Notification" in window && Notification.permission === "granted") {
    try { new Notification("Nativo 360 Gestão", { body: "Alguém atualizou os trabalhos. Abre o app pra ver.", icon: "./icon-192.png" }); } catch (e) {}
  }
}

// ---------- Projetos (serviço único: site, Google...) ----------
const PROJ_STATUS = { nao_comecou: "Não começou", andamento: "Em andamento", aguardando: "Aguardando cliente", revisao: "Em revisão", entregue: "Entregue" };
const PROJ_KIND = ["Site", "Google Meu Negócio", "Tour Virtual", "Cardápio Digital", "Agenda", "CRM", "Gestão do Google", "Outro"];
const daysUntil = ds => Math.round((new Date(ds + "T12:00:00") - new Date(todayStr() + "T12:00:00")) / 86400000);
function deadlineBadge(j) {
  if (j.projStatus === "entregue") return `<span class="pill">✅ Entregue</span>`;
  const d = daysUntil(j.date);
  if (d < 0) return `<span class="pill" style="background:#5a1f1f;color:#ffb3b3">⚠️ Atrasado ${-d}d</span>`;
  if (d === 0) return `<span class="pill" style="background:#5a4a1f;color:#ffe1a3">⏰ Entrega hoje</span>`;
  if (d <= 7) return `<span class="pill" style="background:#5a4a1f;color:#ffe1a3">⏰ Faltam ${d}d</span>`;
  return `<span class="pill">Faltam ${d}d</span>`;
}
function renderProjetos() {
  const list = visibleProjects().sort((a, b) => (a.projStatus === "entregue") - (b.projStatus === "entregue") || a.date.localeCompare(b.date));
  const atras = list.filter(j => j.projStatus !== "entregue" && daysUntil(j.date) < 0).length;
  const semana = list.filter(j => j.projStatus !== "entregue" && daysUntil(j.date) >= 0 && daysUntil(j.date) <= 7).length;
  const andando = list.filter(j => j.projStatus === "andamento" || j.projStatus === "revisao").length;
  const entregues = list.filter(j => j.projStatus === "entregue").length;
  $("#app").innerHTML = `
  <h2>🚀 Projetos — serviço único</h2>
  <p class="mut">Site, Google e outros serviços virtuais, com prazo e andamento. Não é social media.</p>
  <div class="grid" style="margin:12px 0">
    <div class="tile"><div class="n">${atras}</div><div class="mut">Atrasados</div></div>
    <div class="tile"><div class="n">${semana}</div><div class="mut">Vencem em 7 dias</div></div>
    <div class="tile"><div class="n">${andando}</div><div class="mut">Em andamento</div></div>
    <div class="tile"><div class="n">${entregues}</div><div class="mut">Entregues</div></div>
  </div>
  <button class="btn" style="width:100%" onclick="openProject(0)">+ Novo projeto</button>
  ${projectSuggestions()}
  <div style="margin-top:12px">${list.map(j => `
    <div class="card" style="cursor:pointer" onclick="openProject(${j.id})">
      <b>${esc(j.title)}</b> ${deadlineBadge(j)}
      <div class="mut">${esc(j.kind || "")} · ${esc(clientById(j.clientId)?.name || "")} · entrega ${j.date.split("-").reverse().join("/")}</div>
      <div class="mut">${j.memberIds.map(memberName).map(esc).join(", ")} · ${PROJ_STATUS[j.projStatus] || ""}</div>
      <div style="background:#0e1a15;border-radius:999px;height:10px;margin:8px 0"><div style="background:var(--teal);height:10px;border-radius:999px;width:${j.progress || 0}%"></div></div>
      <div class="mut">${j.progress || 0}%${j.nextStep ? " · Próximo passo: " + esc(j.nextStep) : ""}</div>
    </div>`).join("") || '<p class="mut">Nenhum projeto ainda. Toca em “+ Novo projeto”.</p>'}</div>`;
}
window.openProject = (id) => {
  const j = id ? S.jobs.find(x => x.id === id) : { title: "", clientId: S.clients[0]?.id, memberIds: [viewer.id], kind: "Google Meu Negócio", date: todayStr(), projStatus: "nao_comecou", progress: 0, nextStep: "", link: "", notes: "" };
  if (!j) return;
  openModal(`<h2>${id ? "Editar projeto" : "Novo projeto"}</h2>
  <label>Nome do projeto</label><input id="pTitle" value="${esc(j.title)}" placeholder="Ex.: Google da Barbearia X">
  <label>Cliente</label><select id="pClient">${S.clients.map(c => `<option value="${c.id}" ${c.id === j.clientId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
  <label>Tipo de serviço</label><select id="pKind">${PROJ_KIND.map(k => `<option ${k === j.kind ? "selected" : ""}>${k}</option>`).join("")}</select>
  <label>Responsável</label><div>${S.members.map(m => `<label class="chip ${j.memberIds.includes(m.id) ? "on" : ""}"><input type="checkbox" class="pCrew" value="${m.id}" ${j.memberIds.includes(m.id) ? "checked" : ""} style="width:auto"> ${esc(m.name)}</label>`).join("")}</div>
  <label>Data de entrega</label><input type="date" id="pDate" value="${j.date}">
  <label>Andamento</label><select id="pStatus">${Object.entries(PROJ_STATUS).map(([k, v]) => `<option value="${k}" ${k === j.projStatus ? "selected" : ""}>${v}</option>`).join("")}</select>
  <label>Progresso (%)</label><input type="number" inputmode="numeric" id="pProgress" min="0" max="100" value="${j.progress || 0}">
  <label>Próximo passo</label><input id="pNext" value="${esc(j.nextStep || "")}" placeholder="Ex.: pedir fotos pro cliente">
  <label>Link (site, perfil do Google...)</label><input id="pLink" type="url" value="${esc(j.link || "")}" placeholder="Cola o link aqui">
  <label>Observações</label><textarea id="pNotes">${esc(j.notes || "")}</textarea>
  <button class="btn" style="width:100%" onclick="saveProject(${id || 0})">Salvar projeto</button>
  ${id && canDelete() ? `<button class="btn danger" style="width:100%;margin-top:8px" onclick="delJob(${id})">Excluir projeto</button>` : ""}`);
};
window.saveProject = async (id) => {
  const crew = [...document.querySelectorAll(".pCrew:checked")].map(x => +x.value);
  if (!$("#pTitle").value.trim()) return alert("Dá um nome pro projeto.");
  if (!crew.length) return alert("Escolhe pelo menos um responsável.");
  const data = { title: $("#pTitle").value.trim(), clientId: +$("#pClient").value, memberIds: crew, type: "projeto", kind: $("#pKind").value, date: $("#pDate").value, time: "", location: "", projStatus: $("#pStatus").value, progress: Math.max(0, Math.min(100, +$("#pProgress").value || 0)), nextStep: $("#pNext").value.trim(), link: $("#pLink").value.trim(), notes: $("#pNotes").value || null, status: "agendado", scriptUrl: null };
  try {
    if (id) { await updateDoc(doc(db, "jobs", String(id)), data); Object.assign(S.jobs.find(x => x.id === id), data); }
    else { const nid = nextId(S.jobs); await putDoc("jobs", nid, data); upsert(S.jobs, { id: nid, ...data }); }
  } catch (e) { return alert("Não salvou. Verifica tua internet e tenta de novo. Erro: " + (e.code || e.message)); }
  window.__lastSave = Date.now(); closeModal(); render();
};

// ---------- CRM (vendas do Matheus) ----------
const LEAD_STAGE = { novo: "🆕 Novo", contatado: "💬 Contatado", reuniao: "🤝 Reunião", proposta: "📄 Proposta enviada", fechado: "✅ Fechado", perdido: "❌ Perdido" };
function renderCrm() {
  const list = visibleLeads().sort((a, b) => (["fechado","perdido"].includes(a.stage)) - (["fechado","perdido"].includes(b.stage)) || a.date.localeCompare(b.date));
  const abertos = list.filter(j => !["fechado","perdido"].includes(j.stage));
  const atras = abertos.filter(j => daysUntil(j.date) < 0).length;
  const hoje = abertos.filter(j => daysUntil(j.date) === 0).length;
  const pipeline = abertos.reduce((a, j) => a + (j.valueCents || 0), 0);
  $("#app").innerHTML = `
  <h2>🎯 CRM — vendas</h2>
  <p class="mut">Prospectos e o próximo contato de cada um, pra nenhum esfriar.</p>
  <div class="grid" style="margin:12px 0">
    <div class="tile"><div class="n">${abertos.length}</div><div class="mut">Em aberto</div></div>
    <div class="tile"><div class="n">${atras}</div><div class="mut">Retorno atrasado</div></div>
    <div class="tile"><div class="n">${hoje}</div><div class="mut">Retornar hoje</div></div>
    <div class="tile"><div class="n">${BRL(pipeline)}</div><div class="mut">Em negociação</div></div>
  </div>
  <button class="btn" style="width:100%" onclick="openLead(0)">+ Novo prospecto</button>
  <div style="margin-top:12px">${list.map(j => `
    <div class="card">
      <b>${esc(j.title)}</b> <span class="pill">${LEAD_STAGE[j.stage] || ""}</span>
      <div class="mut">${esc(j.contactName || "")}${j.interest ? " · quer " + esc(j.interest) : ""}${j.valueCents ? " · " + BRL(j.valueCents) : ""}</div>
      <div class="mut">Próximo contato: ${j.date.split("-").reverse().join("/")} ${!["fechado","perdido"].includes(j.stage) ? deadlineBadge({ date: j.date, projStatus: "" }) : ""}</div>
      ${j.nextStep ? `<div class="mut">Próximo passo: ${esc(j.nextStep)}</div>` : ""}
      <div style="display:flex;gap:8px;margin-top:10px">
        ${j.phone ? `<a class="btn" style="flex:1;text-align:center;text-decoration:none" href="https://wa.me/55${String(j.phone).replace(/\D/g, "")}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ""}
        ${j.stage === "fechado" && !j.convertedClientId ? `<button class="btn" style="flex:1" onclick="leadToClient(${j.id})">✅ Virar cliente</button>` : ""}
        <button class="btn ghost" style="flex:1" onclick="openLead(${j.id})">Editar</button>
      </div>
    </div>`).join("") || '<p class="mut">Nenhum prospecto ainda. Toca em “+ Novo prospecto”.</p>'}</div>`;
}
window.openLead = (id) => {
  const j = id ? S.jobs.find(x => x.id === id) : { title: "", contactName: "", phone: "", interest: "", valueCents: 0, stage: "novo", date: todayStr(), nextStep: "", notes: "", memberIds: [viewer.id] };
  if (!j) return;
  openModal(`<h2>${id ? "Editar prospecto" : "Novo prospecto"}</h2>
  <label>Empresa</label><input id="lTitle" value="${esc(j.title)}" placeholder="Nome da empresa">
  <label>Contato</label><input id="lContact" value="${esc(j.contactName || "")}" placeholder="Nome da pessoa">
  <label>WhatsApp (com DDD)</label><input id="lPhone" inputmode="tel" value="${esc(j.phone || "")}" placeholder="98 99999-9999">
  <label>Interesse</label><input id="lInterest" value="${esc(j.interest || "")}" placeholder="Ex.: social media + Google">
  <label>Valor da proposta (R$)</label><input id="lValue" inputmode="decimal" value="${j.valueCents ? (j.valueCents / 100).toFixed(2).replace(".", ",") : ""}" placeholder="0,00">
  <label>Etapa</label><select id="lStage">${Object.entries(LEAD_STAGE).map(([k, v]) => `<option value="${k}" ${k === j.stage ? "selected" : ""}>${v}</option>`).join("")}</select>
  <label>Próximo contato</label><input type="date" id="lDate" value="${j.date}">
  <label>Próximo passo</label><input id="lNext" value="${esc(j.nextStep || "")}" placeholder="Ex.: mandar proposta">
  <label>Responsável</label><div>${S.members.map(m => `<label class="chip ${j.memberIds.includes(m.id) ? "on" : ""}"><input type="checkbox" class="lCrew" value="${m.id}" ${j.memberIds.includes(m.id) ? "checked" : ""} style="width:auto"> ${esc(m.name)}</label>`).join("")}</div>
  <label>Observações</label><textarea id="lNotes">${esc(j.notes || "")}</textarea>
  <button class="btn" style="width:100%" onclick="saveLead(${id || 0})">Salvar prospecto</button>
  ${id && canDelete() ? `<button class="btn danger" style="width:100%;margin-top:8px" onclick="delJob(${id})">Excluir prospecto</button>` : ""}`);
};
window.saveLead = async (id) => {
  const crew = [...document.querySelectorAll(".lCrew:checked")].map(x => +x.value);
  if (!$("#lTitle").value.trim()) return alert("Coloca o nome da empresa.");
  if (!crew.length) return alert("Escolhe pelo menos um responsável.");
  const data = { title: $("#lTitle").value.trim(), contactName: $("#lContact").value.trim(), phone: $("#lPhone").value.trim(), interest: $("#lInterest").value.trim(), valueCents: money($("#lValue").value), stage: $("#lStage").value, date: $("#lDate").value, nextStep: $("#lNext").value.trim(), memberIds: crew, type: "lead", clientId: 0, time: "", location: "", notes: $("#lNotes").value || null, status: "agendado", scriptUrl: null };
  try {
    if (id) { await updateDoc(doc(db, "jobs", String(id)), data); Object.assign(S.jobs.find(x => x.id === id), data); }
    else { const nid = nextId(S.jobs); await putDoc("jobs", nid, data); upsert(S.jobs, { id: nid, ...data }); }
  } catch (e) { return alert("Não salvou. Verifica tua internet e tenta de novo. Erro: " + (e.code || e.message)); }
  window.__lastSave = Date.now(); closeModal(); render();
};

// ---------- interligações ----------
const VIRTUAL_KINDS = { "Google GMN": "Google Meu Negócio", "Sites": "Site", "Tour Virtual": "Tour Virtual", "Cardápio Digital": "Cardápio Digital", "Agenda": "Agenda", "CRM": "CRM", "Gestão do Google": "Gestão do Google" };
function projectSuggestions() {
  if (!isAdmin()) return "";
  const existing = new Set(S.jobs.filter(j => j.type === "projeto").map(j => j.clientId + "|" + j.kind));
  const sug = S.clientServices.filter(cs => {
    const name = S.catalog.find(s => s.id === cs.serviceId)?.name;
    const kind = VIRTUAL_KINDS[name];
    return kind && (!cs.isRecurring || true) && !existing.has(cs.clientId + "|" + kind);
  });
  if (!sug.length) return "";
  return `<div class="card" style="margin-top:12px"><h3>Do cadastro dos clientes</h3>
  <p class="mut">Serviços virtuais já marcados no cliente e ainda sem projeto. Um toque cria o projeto interligado.</p>
  ${sug.map(cs => { const name = S.catalog.find(s => s.id === cs.serviceId)?.name; return `<div class="row"><span>${esc(clientById(cs.clientId)?.name || "")} · ${esc(name)}${cs.isRecurring ? " · recorrente" : " · única vez"}</span><button class="btn sm" onclick="projectFromService(${cs.id})">+ Projeto</button></div>`; }).join("")}</div>`;
}
window.projectFromService = (csId) => {
  const cs = S.clientServices.find(x => x.id === csId); if (!cs) return;
  const name = S.catalog.find(s => s.id === cs.serviceId)?.name;
  const kind = VIRTUAL_KINDS[name] || "Outro";
  openProject(0);
  $("#pTitle").value = kind + " — " + (clientById(cs.clientId)?.name || "");
  $("#pClient").value = cs.clientId;
  $("#pKind").value = kind;
};
window.openProjectFor = (clientId) => {
  openProject(0);
  $("#pClient").value = clientId;
  $("#pTitle").value = "Projeto — " + (clientById(clientId)?.name || "");
};
window.leadToClient = async (id) => {
  const j = S.jobs.find(x => x.id === id); if (!j) return;
  if (!confirm("Criar o cliente \"" + j.title + "\" a partir deste prospecto fechado?")) return;
  try {
    const nid = nextId(S.clients);
    const client = { id: nid, name: j.title };
    await putDoc("clients", nid, client); upsert(S.clients, client);
    await updateDoc(doc(db, "jobs", String(id)), { convertedClientId: nid });
    j.convertedClientId = nid;
    alert("Cliente criado ✓ Agora marca os serviços dele na aba Clientes — os virtuais aparecem em Projetos pra criar com um toque.");
  } catch (e) { return alert("Não salvou. Erro: " + (e.code || e.message)); }
  window.__lastSave = Date.now(); render();
};

// serviço virtual de única vez no cadastro do cliente nasce como projeto, automaticamente
async function ensureProjectsForClient(cid) {
  for (const cs of S.clientServices.filter(x => x.clientId === cid && !x.isRecurring)) {
    const name = S.catalog.find(s => s.id === cs.serviceId)?.name;
    const kind = VIRTUAL_KINDS[name];
    if (!kind) continue;
    if (S.jobs.some(j => j.type === "projeto" && j.clientId === cid && j.kind === kind)) continue;
    const workers = S.payments.filter(p => p.clientId === cid).map(p => p.memberId);
    const m = cs.month || month;
    const [y, mo] = m.split("-").map(Number);
    const deadline = new Date(y, mo, 0).toISOString().slice(0, 10);
    const nid = nextId(S.jobs);
    const proj = { id: nid, title: kind + " — " + (clientById(cid)?.name || ""), clientId: cid, memberIds: workers.length ? workers : [viewer.id], type: "projeto", kind, date: deadline, time: "", location: "", projStatus: "nao_comecou", progress: 0, nextStep: "Confirmar prazo e responsável", link: "", notes: "Criado automaticamente do cadastro do cliente (serviço de única vez).", status: "agendado", scriptUrl: null };
    await putDoc("jobs", nid, proj); upsert(S.jobs, proj);
  }
}

function upsert(arr, item) { const i = arr.findIndex(x => x.id === item.id); if (i >= 0) arr[i] = item; else arr.push(item); }
