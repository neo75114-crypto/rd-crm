// 資料存取層：取代原本的 FastAPI 後端（Render）。
// app.js 照舊呼叫 api("/companies") 這類路徑，這裡把每一支翻成 Supabase 查詢，
// 回傳格式比照 backend/main.py，畫面程式不用跟著改。
// 資料安全由資料庫的 RLS 規則把關（supabase/migrations/20260928_01_rls_auth.sql），不靠這支檔案。

const sb = supabase.createClient(CRM_CONFIG.SUPABASE_URL, CRM_CONFIG.SUPABASE_PUBLISHABLE_KEY, {
  // 比照舊版「關瀏覽器就登出」：登入狀態只存在這個分頁的 sessionStorage
  auth: { storage: window.sessionStorage, persistSession: true, autoRefreshToken: true },
});

const LOGIN_PAGE = "login.html";
const ATTACHMENT_BUCKET = "interaction-attachments";
const ATTACHMENT_EXTENSIONS = [".pdf", ".ppt", ".pptx", ".doc", ".docx", ".md", ".txt", ".jpg", ".jpeg", ".png", ".gif", ".webp"];
const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
const INLINE_CONTENT_TYPES = /^(image\/|application\/pdf|text\/)/;

// 下拉選單固定值，比照 backend/database.py
const CRM_CONSTANTS = {
  execution_teams: ["M1-T5", "M1-P1", "M1-T3", "M1-P3", "M3-O1", "M3-P2", "M3-S2", "M3-R1", "M0-R9"],
  stages: ["新案洽商", "需求評估", "方案開發", "配方測試", "技術諮詢", "契約輔導", "樣品驗收", "結案", "開發終止"],
  industries: ["醫療器材", "車用零組件", "包裝材料", "綠色材料", "回收與循環經濟", "複合材料", "機械與設備", "電子與光電", "公協會/研究機構"],
  case_themes: ["數位轉型加值", "減廢循環", "低碳轉型", "產業競爭力", "高階躍昇", "環構", "AITI"],
  case_statuses: ["洽談中", "提案中", "在途中", "已簽署"],
};

let ME = null; // { username, display_name, is_admin }

function taipeiNow() {
  return new Date().toLocaleString("sv-SE", { timeZone: "Asia/Taipei" });
}

function unwrap({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

function mustExist(rows, message) {
  if (!rows || !rows.length) throw new Error(message);
}

function round1(x) {
  return Math.round(x * 10) / 10;
}

async function requireMe() {
  if (ME) return ME;
  const { data } = await sb.auth.getSession();
  if (!data.session) {
    window.location.href = LOGIN_PAGE;
    throw new Error("尚未登入");
  }
  const rows = unwrap(await sb.from("profiles").select("username, display_name, is_admin").eq("user_id", data.session.user.id));
  if (!rows.length) throw new Error("這個帳號沒有對應的使用者資料，請聯絡管理員");
  ME = rows[0];
  return ME;
}

// ---------- 各資料表的欄位（POST/PUT 時沒給的欄位一律寫 null，比照後端 Pydantic 預設值） ----------

function companyRow(b) {
  return {
    tax_id: b.tax_id, name: b.name, industry: b.industry ?? null, stage: b.stage ?? null, tags: b.tags ?? null,
    tech_category: b.tech_category ?? null, tech_subcategory: b.tech_subcategory ?? null,
    main_tech: b.main_tech ?? null, execution_team: b.execution_team ?? null,
  };
}

function contactRow(b) {
  return {
    company_id: b.company_id, name: b.name, title: b.title ?? null, department: b.department ?? null,
    email: b.email ?? null, phone: b.phone ?? null, influence_role: b.influence_role ?? null,
    is_primary: b.is_primary ? 1 : 0, etiquette_notes: b.etiquette_notes ?? null,
  };
}

function interactionRow(b) {
  return {
    company_id: b.company_id, contact_id: b.contact_id ?? null, interaction_date: b.interaction_date,
    channel: b.channel ?? null, reasons: b.reasons ?? null, project: b.project ?? null,
    dept_tags: b.dept_tags ?? null, summary: b.summary ?? null, uploaded_by: b.uploaded_by ?? null,
  };
}

function caseRow(b) {
  const income = b.yearly_income || [];
  return {
    company_id: b.company_id, case_name: b.case_name, service_type: b.service_type ?? null,
    project_theme: b.project_theme ?? null,
    amount: income.length ? income.reduce((s, x) => s + (Number(x.amount) || 0), 0) : (b.amount ?? null),
    department: b.department ?? null, expected_close_date: b.expected_close_date ?? null,
    status: b.status ?? "洽談中", notes: b.notes ?? null,
  };
}

async function saveYearlyIncome(caseId, income) {
  unwrap(await sb.from("case_income").delete().eq("case_id", caseId));
  if (income && income.length) {
    unwrap(await sb.from("case_income").insert(
      income.map(x => ({ case_id: caseId, fiscal_year: x.fiscal_year, amount: Number(x.amount) || 0 }))
    ));
  }
}

// ---------- 通用：新增 / 修改 / 刪除 ----------

async function insertReturningId(table, row) {
  const data = unwrap(await sb.from(table).insert(row).select("id").single());
  return { id: data.id };
}

async function updateById(table, id, row, notFoundMessage) {
  const rows = unwrap(await sb.from(table).update(row).eq("id", id).select("id"));
  mustExist(rows, notFoundMessage);
  return { ok: true };
}

async function deleteById(table, id, notFoundMessage) {
  const rows = unwrap(await sb.from(table).delete().eq("id", id).select("id"));
  mustExist(rows, notFoundMessage);
  return { ok: true };
}

// ---------- 各支 API ----------

async function getMeta() {
  const rows = unwrap(await sb.from("settings").select("value").eq("key", "tech_taxonomy"));
  const taxonomy = rows.length ? JSON.parse(rows[0].value) : [];
  return {
    ...CRM_CONSTANTS,
    tech_categories: taxonomy.map(t => t.main),
    tech_subcategories: Object.fromEntries(taxonomy.map(t => [t.main, t.subs])),
  };
}

async function saveTechTaxonomy(body) {
  if (!(await requireMe()).is_admin) throw new Error("只有管理員可以修改技術分類");
  const cleaned = [];
  for (const item of body.taxonomy || []) {
    const main = (item.main || "").trim();
    if (!main) continue;
    cleaned.push({ main, subs: (item.subs || []).map(s => (s || "").trim()).filter(Boolean) });
  }
  if (!cleaned.length) throw new Error("至少要保留一個技術大類");
  const rows = unwrap(await sb.from("settings")
    .update({ value: JSON.stringify(cleaned) }).eq("key", "tech_taxonomy").select("key"));
  mustExist(rows, "儲存失敗：沒有權限或找不到設定資料");
  return { ok: true };
}

// 統編查詢：直接呼叫財政部稅籍登記 API（有開放跨網站呼叫）。
// 經濟部 GCIS 沒開放，網頁端無法直接呼叫，所以少了「公司狀態」欄位（2026-09-28 Nick 選定此做法）。
async function fetchTaxIdFromFia(taxId) {
  taxId = (taxId || "").trim();
  if (!/^\d{8}$/.test(taxId)) return { ok: false, message: "統編需為 8 碼數字" };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await fetch(`https://eip.fia.gov.tw/OAI/api/businessRegistration/${taxId}`, { signal: ctl.signal });
    if (res.status === 404) return { ok: false, message: "查無資料，請自行輸入" };
    if (!res.ok) return { ok: false, message: `財政部網站回應異常（HTTP ${res.status}），請稍後再試或自行輸入` };
    const data = await res.json();
    if (data && data.businessNm) {
      return { ok: true, name: data.businessNm, address: data.businessAddress, status: null, source: "財政部稅籍登記" };
    }
    return { ok: false, message: "查無資料，請自行輸入" };
  } catch (e) {
    console.warn("[fetchTaxIdFromFia] 財政部查詢失敗", e);
    return {
      ok: false,
      message: e.name === "AbortError"
        ? "財政部網站 10 秒沒有回應，請稍後再試或自行輸入"
        : `連不到財政部網站（${e.message}），請自行輸入`,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function listContacts(companyId) {
  if (companyId) {
    return unwrap(await sb.from("contacts").select("*").eq("company_id", companyId)
      .order("is_primary", { ascending: false }).order("id"));
  }
  const rows = unwrap(await sb.from("contacts").select("*, companies(name)").order("id", { ascending: false }));
  return rows.map(({ companies, ...r }) => ({ ...r, company_name: companies?.name ?? null }));
}

async function listInteractions() {
  const rows = unwrap(await sb.from("interactions").select("*, companies(name), contacts(name)")
    .order("interaction_date", { ascending: false }).order("id", { ascending: false }));
  return rows.map(({ companies, contacts, ...r }) => ({
    ...r, company_name: companies?.name ?? null, contact_name: contacts?.name ?? null,
  }));
}

async function listCases() {
  const rows = unwrap(await sb.from("cases").select("*, companies(name), case_income(fiscal_year, amount)")
    .order("updated_at", { ascending: false }));
  return rows.map(({ companies, case_income, ...r }) => ({
    ...r,
    company_name: companies?.name ?? null,
    yearly_income: (case_income || []).slice().sort((a, b) => String(a.fiscal_year).localeCompare(String(b.fiscal_year))),
  }));
}

async function deleteAttachment(id) {
  const rows = unwrap(await sb.from("interaction_attachments").select("storage_path").eq("id", id));
  mustExist(rows, "找不到該附件");
  // 就算雲端儲存那邊刪除失敗，還是把資料庫紀錄清掉，避免卡住不能刪（比照舊版）
  await sb.storage.from(ATTACHMENT_BUCKET).remove([rows[0].storage_path]);
  unwrap(await sb.from("interaction_attachments").delete().eq("id", id));
  return { ok: true };
}

// 儀表板：比照 backend/main.py 的 get_dashboard 計算
async function getDashboard() {
  const [companies, interactions, cases, income] = await Promise.all([
    sb.from("companies").select("*").then(unwrap),
    sb.from("interactions").select("interaction_date").then(unwrap),
    sb.from("cases").select("*").then(unwrap),
    sb.from("case_income").select("case_id, fiscal_year, amount").then(unwrap),
  ]);

  const thisYear = String(new Date().getFullYear());
  const interactionsThisYear = interactions.filter(i => (i.interaction_date || "").startsWith(thisYear)).length;

  const activeCases = cases.filter(c => c.status !== "已簽署");
  const signedCases = cases.filter(c => c.status === "已簽署");
  const signedIds = new Set(signedCases.map(c => c.id));
  const sum = list => list.reduce((s, c) => s + (c.amount || 0), 0);

  const signedByYear = {};
  const casesWithIncome = new Set();
  for (const r of income.filter(r => signedIds.has(r.case_id))) {
    signedByYear[r.fiscal_year] = (signedByYear[r.fiscal_year] || 0) + r.amount;
    casesWithIncome.add(r.case_id);
  }
  for (const c of signedCases) {
    if (!casesWithIncome.has(c.id) && (c.amount || 0)) {
      signedByYear["未拆分年度"] = (signedByYear["未拆分年度"] || 0) + c.amount;
    }
  }
  const signedAmountByYear = Object.entries(signedByYear)
    .sort(([a], [b]) => (a === "未拆分年度") - (b === "未拆分年度") || (a < b ? -1 : a > b ? 1 : 0))
    .map(([y, a]) => ({ fiscal_year: y, amount: round1(a) }));

  const funnel = Object.fromEntries(CRM_CONSTANTS.stages.map(s => [s, 0]));
  for (const c of companies) if (c.stage in funnel) funnel[c.stage] += 1;

  const industries = [];
  const techs = [];
  const cells = {};
  for (const c of companies) {
    const industry = c.industry || "未分類";
    if (!industries.includes(industry)) industries.push(industry);
    cells[industry] = cells[industry] || {};
    for (const t of (c.tech_category || "").split(",").map(x => x.trim()).filter(Boolean)) {
      if (!techs.includes(t)) techs.push(t);
      cells[industry][t] = (cells[industry][t] || 0) + 1;
    }
  }
  for (const ind of industries) for (const t of techs) cells[ind][t] = cells[ind][t] || 0;

  const themeSales = {};
  for (const c of cases) {
    const theme = c.project_theme || "未分類";
    themeSales[theme] = (themeSales[theme] || 0) + (c.amount || 0);
  }

  return {
    stat_cards: {
      total_companies: companies.length,
      interactions_this_year: interactionsThisYear,
      active_cases: activeCases.length,
      open_amount: round1(sum(activeCases)),
      signed_amount: round1(sum(signedCases)),
      signed_amount_by_year: signedAmountByYear,
    },
    funnel: CRM_CONSTANTS.stages.map(s => ({ stage: s, count: funnel[s] })),
    heatmap: { industries, techs, cells },
    theme_sales: Object.entries(themeSales).sort((a, b) => b[1] - a[1]).map(([t, a]) => ({ theme: t, amount: round1(a) })),
  };
}

// ---------- 路由表：路徑 → 處理函式 ----------

const ROUTES = [
  ["GET", /^\/me$/, async () => requireMe()],
  ["GET", /^\/audit-log$/, async () =>
    unwrap(await sb.from("audit_log").select("*").order("id", { ascending: false }).limit(200))],
  ["GET", /^\/meta$/, async () => getMeta()],
  ["PUT", /^\/settings\/tech-taxonomy$/, async (m, body) => saveTechTaxonomy(body)],
  ["GET", /^\/lookup-tax-id\/([^/]+)$/, async m => fetchTaxIdFromFia(decodeURIComponent(m[1]))],

  ["GET", /^\/companies$/, async () =>
    unwrap(await sb.from("companies").select("*").order("updated_at", { ascending: false }))],
  ["POST", /^\/companies$/, async (m, b) => insertReturningId("companies", companyRow(b))],
  ["PUT", /^\/companies\/(\d+)$/, async (m, b) =>
    updateById("companies", +m[1], { ...companyRow(b), updated_at: taipeiNow() }, "找不到該企業")],
  ["DELETE", /^\/companies\/(\d+)$/, async m => deleteById("companies", +m[1], "找不到該企業")],

  ["GET", /^\/contacts$/, async (m, b, query) => listContacts(Number(query.get("company_id")) || null)],
  ["POST", /^\/contacts$/, async (m, b) => insertReturningId("contacts", contactRow(b))],
  ["PUT", /^\/contacts\/(\d+)$/, async (m, b) => updateById("contacts", +m[1], contactRow(b), "找不到該聯絡人")],
  ["DELETE", /^\/contacts\/(\d+)$/, async m => deleteById("contacts", +m[1], "找不到該聯絡人")],

  ["GET", /^\/interactions$/, async () => listInteractions()],
  ["POST", /^\/interactions$/, async (m, b) => insertReturningId("interactions", interactionRow(b))],
  ["PUT", /^\/interactions\/(\d+)$/, async (m, b) =>
    updateById("interactions", +m[1], interactionRow(b), "找不到該互動紀錄")],
  ["DELETE", /^\/interactions\/(\d+)$/, async m => deleteById("interactions", +m[1], "找不到該互動紀錄")],
  ["GET", /^\/interactions\/(\d+)\/attachments$/, async m =>
    unwrap(await sb.from("interaction_attachments")
      .select("id, file_name, file_size, content_type, uploaded_by, created_at")
      .eq("interaction_id", +m[1]).order("id", { ascending: false }))],
  ["DELETE", /^\/attachments\/(\d+)$/, async m => deleteAttachment(+m[1])],

  ["GET", /^\/cases$/, async () => listCases()],
  ["POST", /^\/cases$/, async (m, b) => {
    const created = await insertReturningId("cases", caseRow(b));
    await saveYearlyIncome(created.id, b.yearly_income);
    return created;
  }],
  ["PUT", /^\/cases\/(\d+)$/, async (m, b) => {
    const result = await updateById("cases", +m[1], { ...caseRow(b), updated_at: taipeiNow() }, "找不到該案件");
    await saveYearlyIncome(+m[1], b.yearly_income);
    return result;
  }],
  ["DELETE", /^\/cases\/(\d+)$/, async m => deleteById("cases", +m[1], "找不到該案件")],

  ["GET", /^\/dashboard$/, async () => getDashboard()],
];

async function api(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const [pathname, queryString] = path.split("?");
  const body = options.body ? JSON.parse(options.body) : null;
  for (const [routeMethod, pattern, handler] of ROUTES) {
    const m = routeMethod === method && pathname.match(pattern);
    if (m) {
      if (pathname !== "/me") await requireMe();
      return handler(m, body, new URLSearchParams(queryString || ""));
    }
  }
  throw new Error(`前端沒有對應的資料操作：${method} ${path}`);
}

// ---------- 附件：上傳 / 開啟 ----------

async function uploadAttachments(interactionId, files) {
  const me = await requireMe();
  for (const f of files) {
    const ext = f.name.includes(".") ? "." + f.name.split(".").pop().toLowerCase() : "";
    if (!ATTACHMENT_EXTENSIONS.includes(ext)) throw new Error(`不支援的檔案類型：${f.name}`);
    if (f.size > ATTACHMENT_MAX_BYTES) throw new Error(`檔案超過 10MB：${f.name}`);
  }
  const exists = unwrap(await sb.from("interactions").select("id").eq("id", interactionId));
  mustExist(exists, "找不到該互動紀錄");

  const created = [];
  for (const f of files) {
    const ext = "." + f.name.split(".").pop().toLowerCase();
    const storagePath = `${interactionId}/${crypto.randomUUID().replace(/-/g, "")}${ext}`;
    const { error } = await sb.storage.from(ATTACHMENT_BUCKET)
      .upload(storagePath, f, { contentType: f.type || undefined });
    if (error) throw new Error(`上傳到雲端儲存失敗：${error.message}`);
    const row = unwrap(await sb.from("interaction_attachments").insert({
      interaction_id: interactionId, file_name: f.name, storage_path: storagePath,
      file_size: f.size, content_type: f.type || null, uploaded_by: me.username,
    }).select("id").single());
    created.push({ id: row.id, file_name: f.name });
  }
  return { attachments: created };
}

// 用 5 分鐘有效的簽名網址開啟附件：圖片/PDF/文字直接在新分頁顯示，其他格式照原檔名下載
async function openAttachment(attachmentId) {
  const win = window.open("", "_blank"); // 先開分頁，避免等查詢回來後被瀏覽器當成彈出視窗擋掉
  try {
    const rows = unwrap(await sb.from("interaction_attachments")
      .select("file_name, storage_path, content_type").eq("id", attachmentId));
    mustExist(rows, "找不到該附件");
    const a = rows[0];
    const inline = INLINE_CONTENT_TYPES.test(a.content_type || "");
    const { data, error } = await sb.storage.from(ATTACHMENT_BUCKET)
      .createSignedUrl(a.storage_path, 300, inline ? undefined : { download: a.file_name });
    if (error) throw new Error(error.message);
    win.location.href = data.signedUrl;
  } catch (e) {
    win.close();
    alert("開啟附件失敗：" + e.message);
  }
}

async function signOutAndGoToLogin() {
  await sb.auth.signOut();
  window.location.href = LOGIN_PAGE;
}
