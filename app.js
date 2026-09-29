let META = { execution_teams: [], stages: [], industries: [], tech_categories: [], case_themes: [], case_statuses: [] };
let CACHE = { companies: [], contacts: [], interactions: [], cases: [] };
let CASE_FILTERS = { serviceType: "", theme: "" };
let COMPANY_FILTERS = { team: "" };
let INTERACTION_FILTERS = { uploader: "" };
let CURRENT_VIEW = "dashboard";
let SEARCH_QUERY = "";
let CURRENT_DETAIL_COMPANY = null;
let DETAIL_TAB = "contacts";

const VIEW_TITLES = {
  dashboard: "統計儀表板",
  companies: "企業資料管理",
  contacts: "聯絡人管理",
  interactions: "互動紀錄",
  cases: "服務案件管理",
  "audit-log": "操作紀錄",
};

document.querySelectorAll(".nav-item").forEach(btn => {
  btn.addEventListener("click", () => switchView(btn.dataset.view));
});

function switchView(view) {
  document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === `view-${view}`));
  document.getElementById("view-title").textContent = VIEW_TITLES[view] || "";
  CURRENT_VIEW = view;
  if (view === "dashboard") loadDashboard();
  if (view === "audit-log") loadAuditLog();
  applySearch();
}

async function loadAuditLog() {
  const rows = await api("/audit-log");
  document.getElementById("audit-log-body").innerHTML = rows.map(r => `
    <tr>
      <td>${esc(r.ts)}</td>
      <td>${esc(r.username)}</td>
      <td>${esc(r.action)}</td>
      <td>${esc(r.entity_type)}</td>
      <td>${esc(r.description || "")}</td>
    </tr>`).join("") || `<tr><td colspan="5" class="hint">尚無操作紀錄</td></tr>`;
}

async function loadCurrentUser() {
  try {
    const me = await api("/me");
    document.getElementById("current-user-name").textContent = `目前登入：${me.display_name}`;
  } catch (e) {
    window.location.href = LOGIN_PAGE;
  }
}

async function logout() {
  await signOutAndGoToLogin();
}

// ---------- 改密碼（先用目前密碼驗身分，再換新密碼） ----------

const PASSWORD_MIN_LENGTH = 8;

function openPasswordForm() {
  openModal("改密碼", `
    <div class="form-row"><label>目前密碼 *</label><input id="f-pw-current" type="password" autocomplete="current-password"></div>
    <div class="form-row"><label>新密碼 *（至少 ${PASSWORD_MIN_LENGTH} 個字）</label><input id="f-pw-new" type="password" autocomplete="new-password"></div>
    <div class="form-row"><label>再輸入一次新密碼 *</label><input id="f-pw-confirm" type="password" autocomplete="new-password"></div>
    <p id="pw-error" class="form-error"></p>
    <div class="form-actions">
      <button class="btn-secondary" onclick="closeModal()">取消</button>
      <button id="pw-save-btn" class="btn-primary" onclick="savePasswordChange()">儲存</button>
    </div>
  `);
  document.getElementById("f-pw-current").focus();
}

async function savePasswordChange() {
  const current = document.getElementById("f-pw-current").value;
  const next = document.getElementById("f-pw-new").value;
  const confirmPw = document.getElementById("f-pw-confirm").value;
  const errBox = document.getElementById("pw-error");
  const btn = document.getElementById("pw-save-btn");
  errBox.textContent = "";

  if (!current || !next || !confirmPw) { errBox.textContent = "三個欄位都要填"; return; }
  if (next.length < PASSWORD_MIN_LENGTH) { errBox.textContent = `新密碼至少要 ${PASSWORD_MIN_LENGTH} 個字`; return; }
  if (next !== confirmPw) { errBox.textContent = "兩次輸入的新密碼不一致"; return; }
  if (next === current) { errBox.textContent = "新密碼不能跟目前密碼相同"; return; }

  btn.disabled = true;
  try {
    const me = await requireMe();
    const email = `${me.username}@${CRM_CONFIG.EMAIL_DOMAIN}`;
    const verify = await sb.auth.signInWithPassword({ email, password: current });
    if (verify.error) {
      errBox.textContent = /rate|too many/i.test(verify.error.message)
        ? "嘗試次數過多，請稍後再試"
        : "目前密碼不正確";
      return;
    }
    const { error } = await sb.auth.updateUser({ password: next });
    if (error) {
      errBox.textContent = error.code === "same_password" ? "新密碼不能跟目前密碼相同"
        : error.code === "weak_password" ? "新密碼強度不足，請換一組較長的密碼"
        : "更新失敗：" + error.message;
      return;
    }
    closeModal();
    alert("密碼已更新，下次登入請用新密碼。");
  } catch (e) {
    errBox.textContent = "連線錯誤，請稍後再試";
  } finally {
    btn.disabled = false;
  }
}

function applySearch() {
  const q = SEARCH_QUERY.trim().toLowerCase();
  const bodyIdByView = { companies: "companies-body", contacts: "contacts-body", interactions: "interactions-body" };
  const bodyId = bodyIdByView[CURRENT_VIEW];
  if (bodyId) {
    document.querySelectorAll(`#${bodyId} tr`).forEach(tr => {
      tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? "" : "none";
    });
  } else if (CURRENT_VIEW === "cases") {
    document.querySelectorAll("#cases-kanban .kanban-card").forEach(card => {
      card.style.display = !q || card.textContent.toLowerCase().includes(q) ? "" : "none";
    });
  }
}

// api() 在 data.js（改成直接查 Supabase，不再經過後端）

function esc(v) {
  if (v === null || v === undefined) return "";
  return String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function tagList(str) {
  if (!str) return "";
  return str.split(/[,、]/).filter(Boolean).map(t => `<span class="tag">${esc(t.trim())}</span>`).join("");
}

// ---------- Load & render ----------

async function loadAll() {
  META = await api("/meta");
  await Promise.all([loadCompanies(), loadContacts(), loadInteractions(), loadCases()]);
  await loadDashboard();
}

async function loadDashboard() {
  const d = await api("/dashboard");
  const s = d.stat_cards;
  document.getElementById("stat-cards").innerHTML = `
    <div class="stat-card"><div class="stat-label">客戶總數</div><div class="stat-value">${s.total_companies}</div></div>
    <div class="stat-card"><div class="stat-label">本年度互動</div><div class="stat-value">${s.interactions_this_year}</div></div>
    <div class="stat-card"><div class="stat-label">進行中案件</div><div class="stat-value">${s.active_cases}</div></div>
    <div class="stat-card"><div class="stat-label">商機總額</div><div class="stat-value money">${s.open_amount}</div></div>
    <div class="stat-card"><div class="stat-label">已簽署金額</div><div class="stat-value money">${s.signed_amount}</div>${(s.signed_amount_by_year || []).length ? `<div class="stat-sub">${s.signed_amount_by_year.map(y => `${esc(y.fiscal_year)}${y.fiscal_year === "未拆分年度" ? "" : "年"} ${y.amount}萬`).join(" ・ ")}</div>` : ""}</div>
  `;

  const maxFunnel = Math.max(1, ...d.funnel.map(f => f.count));
  document.getElementById("funnel-chart").innerHTML = d.funnel.map(f => `
    <div class="funnel-row">
      <div class="funnel-label">${esc(f.stage)}</div>
      <div class="funnel-bar-wrap"><div class="funnel-bar" style="width:${Math.max(f.count / maxFunnel * 100, f.count ? 6 : 0)}%">${f.count || ""}</div></div>
    </div>`).join("");

  const h = d.heatmap;
  if (!h.industries.length || !h.techs.length) {
    document.getElementById("heatmap-table").innerHTML = `<p class="hint">尚無足夠資料產生熱區圖</p>`;
  } else {
    document.getElementById("heatmap-table").innerHTML = `
      <table>
        <thead><tr><th></th>${h.techs.map(t => `<th>${esc(t)}</th>`).join("")}</tr></thead>
        <tbody>
          ${h.industries.map(ind => `
            <tr>
              <td>${esc(ind)}</td>
              ${h.techs.map(t => {
                const v = h.cells[ind][t] || 0;
                const alpha = v ? Math.min(0.15 + 0.18 * (v - 1), 0.75) : 0;
                return `<td style="background:rgba(194,59,34,${alpha})">${v || ""}</td>`;
              }).join("")}
            </tr>`).join("")}
        </tbody>
      </table>`;
  }

  const maxTheme = Math.max(1, ...d.theme_sales.map(t => t.amount));
  document.getElementById("theme-chart").innerHTML = d.theme_sales.length
    ? d.theme_sales.map(t => `
      <div class="theme-row">
        <div class="theme-label">${esc(t.theme)}</div>
        <div class="theme-bar-wrap"><div class="theme-bar" style="width:${Math.max(t.amount / maxTheme * 100, 6)}%">${t.amount}</div></div>
      </div>`).join("")
    : `<p class="hint">尚無服務案件資料</p>`;
}

async function loadCompanies() {
  CACHE.companies = await api("/companies");
  populateCompanyFilters();
  renderCompanies();
}

function populateCompanyFilters() {
  const sel = document.getElementById("company-filter-team");
  if (!sel) return;
  sel.innerHTML = `<option value="">全部執行團隊</option>` + META.execution_teams.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join("");
  sel.value = COMPANY_FILTERS.team;
}

document.getElementById("company-filter-team").addEventListener("change", e => {
  COMPANY_FILTERS.team = e.target.value;
  renderCompanies();
});

function renderCompanies() {
  const body = document.getElementById("companies-body");
  const list = CACHE.companies.filter(c => !COMPANY_FILTERS.team || c.execution_team === COMPANY_FILTERS.team);
  if (!list.length) {
    body.innerHTML = `<tr class="empty-row"><td colspan="8">尚無企業資料</td></tr>`;
    applySearch();
    return;
  }
  body.innerHTML = list.map(c => `
    <tr>
      <td><button class="btn-icon-sm" onclick="openCompanyDetail(${c.id})" title="查看詳情">👁</button></td>
      <td><strong>${esc(c.name)}</strong><br><span style="color:var(--muted);font-size:12px">${esc(c.tax_id)}</span></td>
      <td>${esc(c.industry)}</td>
      <td>${esc(c.stage)}</td>
      <td>${tagList(c.tags)}</td>
      <td title="${esc(c.tech_subcategory)}">${esc(c.main_tech)}${c.tech_category ? `<br>${tagList(c.tech_category)}` : ""}</td>
      <td>${esc(c.execution_team)}</td>
      <td>
        <button class="btn-secondary" onclick="openCompanyForm(${c.id})">編輯</button>
        <button class="btn-danger" onclick="removeCompany(${c.id})">刪除</button>
      </td>
    </tr>`).join("");
  applySearch();
}

// ---------- Company detail page ----------

function openCompanyDetail(id) {
  CURRENT_DETAIL_COMPANY = id;
  DETAIL_TAB = "contacts";
  switchView("company-detail");
  renderCompanyDetail();
}

function switchDetailTab(tab) {
  DETAIL_TAB = tab;
  renderCompanyDetail();
}

function renderCompanyDetail() {
  const c = CACHE.companies.find(x => x.id === CURRENT_DETAIL_COMPANY);
  if (!c) { switchView("companies"); return; }
  document.getElementById("view-title").textContent = c.name;

  const contacts = CACHE.contacts.filter(x => x.company_id === c.id);
  const interactions = CACHE.interactions.filter(x => x.company_id === c.id);
  const cases = CACHE.cases.filter(x => x.company_id === c.id);

  const tabCounts = { contacts: contacts.length, interactions: interactions.length, cases: cases.length };
  const tabLabels = { contacts: "聯絡人", interactions: "互動紀錄", cases: "服務案件" };

  let tabBody = "";
  if (DETAIL_TAB === "contacts") {
    tabBody = contacts.length ? `
      <table>
        <thead><tr><th>姓名</th><th>職稱/部門</th><th>Email/電話</th><th>角色影響力</th><th>主要聯絡人</th><th>操作</th></tr></thead>
        <tbody>
          ${contacts.map(ct => `
            <tr>
              <td>${esc(ct.name)}</td>
              <td>${esc(ct.title)}<br><span style="color:var(--muted);font-size:12px">${esc(ct.department)}</span></td>
              <td>${esc(ct.email)}<br><span style="color:var(--muted);font-size:12px">${esc(ct.phone)}</span></td>
              <td>${esc(ct.influence_role)}</td>
              <td>${ct.is_primary ? "★ 主要" : "—"}</td>
              <td><button class="btn-secondary" onclick="openContactForm(${ct.id})">編輯</button> <button class="btn-danger" onclick="removeContact(${ct.id})">刪除</button></td>
            </tr>`).join("")}
        </tbody>
      </table>` : `<p class="hint">尚無聯絡人資料</p>`;
  } else if (DETAIL_TAB === "interactions") {
    tabBody = interactions.length ? `
      <table>
        <thead><tr><th>日期</th><th>管道</th><th>聯絡事由</th><th>計畫</th><th>重點摘要</th><th>上傳人員</th><th>操作</th></tr></thead>
        <tbody>
          ${interactions.map(i => `
            <tr>
              <td>${esc(i.interaction_date)}</td>
              <td>${esc(i.channel)}</td>
              <td>${esc(i.reasons)}</td>
              <td>${esc(i.project)}</td>
              <td>${esc(i.summary)}</td>
              <td>${esc(i.uploaded_by)}</td>
              <td><button class="btn-secondary" onclick="openInteractionForm(${i.id})">編輯</button> <button class="btn-danger" onclick="removeInteraction(${i.id})">刪除</button></td>
            </tr>`).join("")}
        </tbody>
      </table>` : `<p class="hint">尚無互動紀錄</p>`;
  } else if (DETAIL_TAB === "cases") {
    tabBody = cases.length ? `
      <table>
        <thead><tr><th>案件名稱</th><th>服務類型</th><th>計畫</th><th>狀態</th><th>金額</th><th>執行團隊</th><th>預計成交</th><th>操作</th></tr></thead>
        <tbody>
          ${cases.map(cs => `
            <tr>
              <td>${esc(cs.case_name)}</td>
              <td>${tagList(cs.service_type)}</td>
              <td>${esc(cs.project_theme)}</td>
              <td><span class="tag">${esc(cs.status)}</span></td>
              <td title="${(cs.yearly_income || []).map(y => `${y.fiscal_year}年:${y.amount}萬`).join(" / ")}">${cs.amount ? Math.round(cs.amount * 10) / 10 + " 萬" : "—"}${(cs.yearly_income || []).length ? " ⓘ" : ""}</td>
              <td>${esc(cs.department)}</td>
              <td>${esc(cs.expected_close_date)}</td>
              <td><button class="btn-secondary" onclick="openCaseForm(${cs.id})">編輯</button></td>
            </tr>`).join("")}
        </tbody>
      </table>` : `<p class="hint">尚無服務案件</p>`;
  }

  document.getElementById("company-detail-content").innerHTML = `
    <button class="detail-back" onclick="switchView('companies')">← 返回企業列表</button>
    <div class="detail-header">
      <div class="detail-name">${esc(c.name)}</div>
      <div class="detail-line">
        統編 <strong>${esc(c.tax_id)}</strong><span class="sep">|</span>
        產業別 <strong>${esc(c.industry) || "—"}</strong><span class="sep">|</span>
        開發階段 <strong>${esc(c.stage) || "—"}</strong><span class="sep">|</span>
        執行團隊 <strong>${esc(c.execution_team) || "—"}</strong>
      </div>
      <div class="detail-line">類別：${tagList(c.tags) || "—"}</div>
      <div class="detail-line" title="${esc(c.tech_subcategory)}">技術：${tagList(c.tech_category) || "—"}${c.main_tech ? `<span class="sep">|</span>技術方向：${esc(c.main_tech)}` : ""}</div>
      <div class="detail-actions">
        <button class="btn-secondary" onclick="openCompanyForm(${c.id})">✎ 編輯資料</button>
        <button class="btn-primary" onclick="openContactForm(null, ${c.id})">＋ 聯絡人</button>
        <button class="btn-primary" onclick="openInteractionForm(null, ${c.id})">＋ 互動紀錄</button>
        <button class="btn-primary" onclick="openCaseForm(null, ${c.id})">＋ 服務案件</button>
      </div>
    </div>
    <div class="detail-tabs">
      ${["contacts", "interactions", "cases"].map(t => `<button class="detail-tab ${DETAIL_TAB === t ? "active" : ""}" onclick="switchDetailTab('${t}')">${tabLabels[t]}（${tabCounts[t]}）</button>`).join("")}
    </div>
    ${tabBody}
  `;
}

async function loadContacts() {
  CACHE.contacts = await api("/contacts");
  const body = document.getElementById("contacts-body");
  if (!CACHE.contacts.length) {
    body.innerHTML = `<tr class="empty-row"><td colspan="7">尚無聯絡人資料</td></tr>`;
    return;
  }
  body.innerHTML = CACHE.contacts.map(c => `
    <tr>
      <td>${esc(c.name)}</td>
      <td>${esc(c.company_name)}</td>
      <td>${esc(c.title)}<br><span style="color:var(--muted);font-size:12px">${esc(c.department)}</span></td>
      <td>${esc(c.email)}<br><span style="color:var(--muted);font-size:12px">${esc(c.phone)}</span></td>
      <td>${esc(c.influence_role)}</td>
      <td>${c.is_primary ? "★ 主要" : "—"}</td>
      <td>
        <button class="btn-secondary" onclick="openContactForm(${c.id})">編輯</button>
        <button class="btn-danger" onclick="removeContact(${c.id})">刪除</button>
      </td>
    </tr>`).join("");
  applySearch();
}

async function loadInteractions() {
  CACHE.interactions = await api("/interactions");
  populateInteractionFilters();
  renderInteractions();
}

function populateInteractionFilters() {
  const sel = document.getElementById("interaction-filter-uploader");
  if (!sel) return;
  const uploaders = [...new Set(CACHE.interactions.map(i => i.uploaded_by).filter(Boolean))].sort();
  sel.innerHTML = `<option value="">全部上傳人員</option>` + uploaders.map(u => `<option value="${esc(u)}">${esc(u)}</option>`).join("");
  sel.value = INTERACTION_FILTERS.uploader;
}

document.getElementById("interaction-filter-uploader").addEventListener("change", e => {
  INTERACTION_FILTERS.uploader = e.target.value;
  renderInteractions();
});

function renderInteractions() {
  const body = document.getElementById("interactions-body");
  const list = CACHE.interactions.filter(i => !INTERACTION_FILTERS.uploader || i.uploaded_by === INTERACTION_FILTERS.uploader);
  if (!list.length) {
    body.innerHTML = `<tr class="empty-row"><td colspan="9">尚無互動紀錄</td></tr>`;
    applySearch();
    return;
  }
  body.innerHTML = list.map(i => `
    <tr>
      <td>${esc(i.interaction_date)}</td>
      <td>${esc(i.company_name)}<br><span style="color:var(--muted);font-size:12px">${esc(i.contact_name)}</span></td>
      <td>${esc(i.channel)}</td>
      <td>${esc(i.reasons)}</td>
      <td>${esc(i.project)}</td>
      <td>${esc(i.summary)}</td>
      <td>${esc(i.uploaded_by)}</td>
      <td><button class="btn-icon-attach" onclick="openInteractionForm(${i.id})" title="補放附件">📎</button></td>
      <td>
        <button class="btn-secondary" onclick="openInteractionForm(${i.id})">編輯</button>
        <button class="btn-danger" onclick="removeInteraction(${i.id})">刪除</button>
      </td>
    </tr>`).join("");
  applySearch();
}

async function loadCases() {
  CACHE.cases = await api("/cases");
  populateCaseFilters();
  renderKanban();
}

function populateCaseFilters() {
  const svcSel = document.getElementById("case-filter-category");
  const themeSel = document.getElementById("case-filter-theme");
  const serviceTypes = [...new Set(CACHE.cases.flatMap(c => (c.service_type || "").split(/[,、]/).map(t => t.trim()).filter(Boolean)))];
  const themes = [...new Set(CACHE.cases.map(c => c.project_theme).filter(Boolean))];
  svcSel.innerHTML = `<option value="">全部服務類別</option>` + serviceTypes.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join("");
  themeSel.innerHTML = `<option value="">全部計畫</option>` + themes.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join("");
  svcSel.value = CASE_FILTERS.serviceType;
  themeSel.value = CASE_FILTERS.theme;
}

document.getElementById("case-filter-category").addEventListener("change", e => { CASE_FILTERS.serviceType = e.target.value; renderKanban(); });
document.getElementById("case-filter-theme").addEventListener("change", e => { CASE_FILTERS.theme = e.target.value; renderKanban(); });

function renderKanban() {
  const filtered = CACHE.cases.filter(c =>
    (!CASE_FILTERS.serviceType || (c.service_type || "").split(/[,、]/).map(t => t.trim()).includes(CASE_FILTERS.serviceType)) &&
    (!CASE_FILTERS.theme || c.project_theme === CASE_FILTERS.theme)
  );
  const board = document.getElementById("cases-kanban");
  board.innerHTML = META.case_statuses.map(status => {
    const items = filtered.filter(c => c.status === status);
    const total = items.reduce((sum, c) => sum + (c.amount || 0), 0);
    return `
      <div class="kanban-col">
        <div class="kanban-col-header">
          <span>${esc(status)}（${items.length}）</span>
          <span class="kanban-total">${total ? Math.round(total * 10) / 10 + " 萬" : ""}</span>
        </div>
        ${items.map(c => `
          <div class="kanban-card" onclick="openCaseForm(${c.id})">
            <div class="kc-name">${esc(c.case_name)}</div>
            <div class="kc-company">${esc(c.company_name)}</div>
            <div class="kc-tags">
              ${(c.service_type || "").split(/[,、]/).filter(Boolean).map(t => `<span class="kc-tag svc">${esc(t.trim())}</span>`).join("")}
              ${c.project_theme ? `<span class="kc-tag theme">${esc(c.project_theme)}</span>` : ""}
            </div>
            <div class="kc-amount">${c.amount ? Math.round(c.amount * 10) / 10 + " 萬" : "—"} <span class="kc-dept">・${esc(c.department)}</span></div>
            ${(c.yearly_income || []).length ? `<div class="kc-income">${c.yearly_income.map(y => `${esc(y.fiscal_year)}年:${Math.round(y.amount * 10) / 10}萬`).join("／")}</div>` : ""}
            ${status !== "已簽署" && c.expected_close_date ? `<div class="kc-date">預計成交 ${esc(c.expected_close_date)}</div>` : ""}
          </div>`).join("") || `<p class="hint">無案件</p>`}
      </div>`;
  }).join("");
  applySearch();
}

// ---------- Modal helpers ----------

function openModal(title, bodyHtml) {
  document.getElementById("modal-title").textContent = title;
  document.getElementById("modal-body").innerHTML = bodyHtml;
  document.getElementById("modal-overlay").classList.add("active");
}
function closeModal() {
  document.getElementById("modal-overlay").classList.remove("active");
}
document.getElementById("modal-overlay").addEventListener("click", e => {
  if (e.target.id === "modal-overlay") closeModal();
});

function teamOptions(selected) {
  return META.execution_teams.map(t => `<option value="${t}" ${t === selected ? "selected" : ""}>${t}</option>`).join("");
}
function stageOptions(selected) {
  return META.stages.map(s => `<option value="${s}" ${s === selected ? "selected" : ""}>${s}</option>`).join("");
}
function industryOptions(selected) {
  return META.industries.map(i => `<option value="${i}" ${i === selected ? "selected" : ""}>${i}</option>`).join("");
}
function themeOptions(selected) {
  return META.case_themes.map(t => `<option value="${t}" ${t === selected ? "selected" : ""}>${t}</option>`).join("");
}
function companyOptions(selected) {
  return CACHE.companies.map(c => `<option value="${c.id}" ${c.id === selected ? "selected" : ""}>${esc(c.name)}</option>`).join("");
}

// ---------- Companies form ----------

function techGroupHtml(idx, mainCat, selectedTechs, selectedSubtechs) {
  const checked = selectedTechs.includes(mainCat);
  const subs = META.tech_subcategories[mainCat] || [];
  return `
    <div class="tech-group">
      <label><input type="checkbox" class="f-tech" value="${esc(mainCat)}" ${checked ? "checked" : ""} onchange="toggleTechSub(${idx}, this.checked)"> <strong>${esc(mainCat)}</strong></label>
      <div class="tech-subgroup" id="tech-sub-${idx}" style="display:${checked ? "block" : "none"}">
        ${subs.map(s => `<label><input type="checkbox" class="f-subtech" data-parent="${idx}" value="${esc(s)}" ${selectedSubtechs.includes(s) ? "checked" : ""}> ${esc(s)}</label>`).join("")}
      </div>
    </div>`;
}

function toggleTechSub(idx, checked) {
  const el = document.getElementById(`tech-sub-${idx}`);
  el.style.display = checked ? "block" : "none";
  if (!checked) {
    el.querySelectorAll("input").forEach(cb => cb.checked = false);
  }
}

function openCompanyForm(id) {
  const c = id ? CACHE.companies.find(x => x.id === id) : {};
  const selectedTechs = (c.tech_category || "").split(",").map(t => t.trim());
  const selectedSubtechs = (c.tech_subcategory || "").split(",").map(t => t.trim());
  openModal(id ? "編輯企業" : "新增企業", `
    <div class="form-row">
      <label>統一編號 *</label>
      <div style="display:flex; gap:6px;">
        <input id="f-tax_id" value="${esc(c.tax_id)}" style="flex:1" placeholder="8碼數字">
        <button type="button" class="btn-secondary" onclick="lookupTaxId()">查詢公司名稱</button>
      </div>
      <span id="tax-id-lookup-status" class="hint"></span>
    </div>
    <div class="form-row"><label>公司名稱 *</label><input id="f-name" value="${esc(c.name)}"></div>
    <div class="form-row"><label>產業別</label><select id="f-industry"><option value="">未指定</option>${industryOptions(c.industry)}</select></div>
    <div class="form-row"><label>開發階段</label><select id="f-stage"><option value="">未指定</option>${stageOptions(c.stage)}</select></div>
    <div class="form-row"><label>類別標籤（逗號分隔）</label><input id="f-tags" value="${esc(c.tags)}" placeholder="例：RD, F"></div>
    <div class="form-row"><label>主要技術（先選大類，會展開細項複選）</label>
      ${META.tech_categories.map((t, i) => techGroupHtml(i, t, selectedTechs, selectedSubtechs)).join("")}
    </div>
    <div class="form-row"><label>主要技術補充說明</label><input id="f-main_tech" value="${esc(c.main_tech)}" placeholder="例：rPET 食品級"></div>
    <div class="form-row"><label>執行團隊</label><select id="f-execution_team"><option value="">未指定</option>${teamOptions(c.execution_team)}</select></div>
    <div class="form-actions">
      <button class="btn-secondary" onclick="closeModal()">取消</button>
      <button class="btn-primary" onclick="saveCompany(${id ?? "null"})">儲存</button>
    </div>
  `);
}

async function lookupTaxId() {
  const taxIdInput = document.getElementById("f-tax_id");
  const statusEl = document.getElementById("tax-id-lookup-status");
  const taxId = taxIdInput.value.trim();
  if (!/^\d{8}$/.test(taxId)) {
    statusEl.textContent = "統編需為 8 碼數字";
    return;
  }
  statusEl.textContent = "查詢中...";
  try {
    const res = await api(`/lookup-tax-id/${taxId}`);
    if (res.ok) {
      document.getElementById("f-name").value = res.name;
      statusEl.textContent = `已帶入公司名稱（來源：${res.source}）`;
    } else {
      statusEl.textContent = res.message || "查無資料，請自行輸入";
    }
  } catch (e) {
    statusEl.textContent = "查詢失敗：" + e.message;
  }
}

async function saveCompany(id) {
  const techs = [...document.querySelectorAll(".f-tech:checked")].map(el => el.value);
  const subtechs = [...document.querySelectorAll(".f-subtech:checked")].map(el => el.value);
  const payload = {
    tax_id: document.getElementById("f-tax_id").value.trim(),
    name: document.getElementById("f-name").value.trim(),
    industry: document.getElementById("f-industry").value.trim(),
    stage: document.getElementById("f-stage").value,
    tags: document.getElementById("f-tags").value.trim(),
    tech_category: techs.join(","),
    tech_subcategory: subtechs.join(","),
    main_tech: document.getElementById("f-main_tech").value.trim(),
    execution_team: document.getElementById("f-execution_team").value,
  };
  if (!payload.tax_id || !payload.name) { alert("統編與公司名稱為必填"); return; }
  try {
    if (id) await api(`/companies/${id}`, { method: "PUT", body: JSON.stringify(payload) });
    else await api("/companies", { method: "POST", body: JSON.stringify(payload) });
    closeModal();
    await loadCompanies();
    await loadDashboard();
    if (CURRENT_VIEW === "company-detail") renderCompanyDetail();
  } catch (e) { alert(e.message); }
}

async function removeCompany(id) {
  if (!confirm("確定刪除此企業？將一併刪除其聯絡人/互動紀錄/案件。")) return;
  await api(`/companies/${id}`, { method: "DELETE" });
  await loadAll();
}

// ---------- Contacts form ----------

function openContactForm(id, presetCompanyId) {
  const c = id ? CACHE.contacts.find(x => x.id === id) : { company_id: presetCompanyId };
  openModal(id ? "編輯聯絡人" : "新增聯絡人", `
    <div class="form-row"><label>所屬公司 *</label><select id="f-company_id">${companyOptions(c.company_id)}</select></div>
    <div class="form-row"><label>姓名 *</label><input id="f-name" value="${esc(c.name)}"></div>
    <div class="form-row"><label>職稱</label><input id="f-title" value="${esc(c.title)}"></div>
    <div class="form-row"><label>部門</label><input id="f-department" value="${esc(c.department)}"></div>
    <div class="form-row"><label>Email</label><input id="f-email" value="${esc(c.email)}"></div>
    <div class="form-row"><label>電話</label><input id="f-phone" value="${esc(c.phone)}"></div>
    <div class="form-row"><label>角色影響力</label><input id="f-influence_role" value="${esc(c.influence_role)}" placeholder="例：技術決策者/商務採購"></div>
    <div class="form-row"><label><input type="checkbox" id="f-is_primary" ${c.is_primary ? "checked" : ""} style="width:auto"> 主要聯絡人</label></div>
    <div class="form-row"><label>商務禮儀備註</label><textarea id="f-etiquette_notes">${esc(c.etiquette_notes)}</textarea></div>
    <div class="form-actions">
      <button class="btn-secondary" onclick="closeModal()">取消</button>
      <button class="btn-primary" onclick="saveContact(${id ?? "null"})">儲存</button>
    </div>
  `);
}

async function saveContact(id) {
  const payload = {
    company_id: Number(document.getElementById("f-company_id").value),
    name: document.getElementById("f-name").value.trim(),
    title: document.getElementById("f-title").value.trim(),
    department: document.getElementById("f-department").value.trim(),
    email: document.getElementById("f-email").value.trim(),
    phone: document.getElementById("f-phone").value.trim(),
    influence_role: document.getElementById("f-influence_role").value.trim(),
    is_primary: document.getElementById("f-is_primary").checked,
    etiquette_notes: document.getElementById("f-etiquette_notes").value.trim(),
  };
  if (!payload.company_id || !payload.name) { alert("公司與姓名為必填"); return; }
  try {
    if (id) await api(`/contacts/${id}`, { method: "PUT", body: JSON.stringify(payload) });
    else await api("/contacts", { method: "POST", body: JSON.stringify(payload) });
    closeModal();
    await loadContacts();
    if (CURRENT_VIEW === "company-detail") renderCompanyDetail();
  } catch (e) { alert(e.message); }
}

async function removeContact(id) {
  if (!confirm("確定刪除此聯絡人？")) return;
  await api(`/contacts/${id}`, { method: "DELETE" });
  await loadContacts();
  if (CURRENT_VIEW === "company-detail") renderCompanyDetail();
}

// ---------- Interactions form ----------

const ATTACHMENT_ACCEPT = ".pdf,.ppt,.pptx,.doc,.docx,.md,.txt,.jpg,.jpeg,.png,.gif,.webp";
let PENDING_FILES = []; // { file, type, content } — 選好但還沒送出的檔案，先預覽再確認

function attachmentListHtml(list, interactionId) {
  if (!list.length) return `<p class="hint">尚無附件</p>`;
  return `<ul class="attachment-list">` + list.map(a => `
    <li>
      <a href="#" onclick="openAttachment(${a.id}); return false;">${esc(a.file_name)}</a>
      <span class="muted">${a.file_size ? (a.file_size / 1024).toFixed(0) + " KB" : ""}</span>
      <button class="btn-icon-sm" onclick="removeAttachment(${a.id}, ${interactionId})" title="刪除附件">✕</button>
    </li>`).join("") + `</ul>`;
}

async function refreshAttachmentList(interactionId) {
  const list = await api(`/interactions/${interactionId}/attachments`);
  document.getElementById("attachment-list").innerHTML = attachmentListHtml(list, interactionId);
}

async function removeAttachment(attachmentId, interactionId) {
  if (!confirm("確定刪除此附件？")) return;
  await api(`/attachments/${attachmentId}`, { method: "DELETE" });
  await refreshAttachmentList(interactionId);
}

// ---------- 選檔後先預覽內容，確認要留下哪些檔案再送出 ----------

function readFilePreview(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  return new Promise(async resolve => {
    if (["jpg", "jpeg", "png", "gif", "webp"].includes(ext)) {
      resolve({ type: "image", content: URL.createObjectURL(file) });
    } else if (["txt", "md"].includes(ext)) {
      const reader = new FileReader();
      reader.onload = () => resolve({ type: "text", content: reader.result.slice(0, 800) });
      reader.onerror = () => resolve({ type: "generic", content: null });
      reader.readAsText(file);
    } else if (ext === "pdf") {
      // #toolbar=0 讓瀏覽器內建的 PDF 閱讀器不要顯示工具列，小卡片裡才塞得下
      resolve({ type: "pdf", content: URL.createObjectURL(file) + "#toolbar=0&navpanes=0" });
    } else if (ext === "docx") {
      try {
        const buf = await file.arrayBuffer();
        const result = await mammoth.extractRawText({ arrayBuffer: buf });
        resolve({ type: "text", content: (result.value || "").slice(0, 800) || "（讀不到文字內容）" });
      } catch (e) {
        resolve({ type: "generic", content: null });
      }
    } else {
      resolve({ type: "generic", content: null });
    }
  });
}

async function previewSelectedFiles(fileList, interactionId) {
  for (const file of fileList) {
    const preview = await readFilePreview(file);
    PENDING_FILES.push({ file, ...preview });
  }
  renderAttachmentPreview(interactionId);
}

function renderAttachmentPreview(interactionId) {
  const box = document.getElementById("attachment-preview");
  if (!box) return;
  if (!PENDING_FILES.length) { box.innerHTML = ""; return; }
  box.innerHTML = `
    <div class="preview-cards">
      ${PENDING_FILES.map((p, idx) => `
        <div class="preview-card">
          ${p.type === "image" ? `<img src="${p.content}" alt="">` : ""}
          ${p.type === "pdf" ? `<iframe class="preview-pdf" src="${p.content}"></iframe>` : ""}
          ${p.type === "text" ? `<pre class="preview-text">${esc(p.content)}</pre>` : ""}
          ${p.type === "generic" ? `<div class="preview-generic">📄</div>` : ""}
          <div class="preview-name">${esc(p.file.name)}</div>
          <button type="button" onclick="removePendingFile(${idx}, ${interactionId ?? "null"})" title="移除">✕</button>
        </div>
      `).join("")}
    </div>
    <div class="preview-actions">
      ${interactionId
        ? `<button class="btn-primary" type="button" onclick="confirmUploadPending(${interactionId})">確認上傳</button>
           <button class="btn-secondary" type="button" onclick="clearPendingFiles(${interactionId})">取消</button>`
        : `<p class="hint">按下方「儲存」時會跟這筆互動紀錄一起送出</p>`}
    </div>
  `;
}

function removePendingFile(idx, interactionId) {
  PENDING_FILES.splice(idx, 1);
  renderAttachmentPreview(interactionId);
}

function clearPendingFiles(interactionId) {
  PENDING_FILES = [];
  const input = document.getElementById("f-attachment-input");
  if (input) input.value = "";
  renderAttachmentPreview(interactionId);
}

async function confirmUploadPending(interactionId) {
  if (!PENDING_FILES.length) return;
  try {
    await uploadAttachments(interactionId, PENDING_FILES.map(p => p.file));
    clearPendingFiles(interactionId);
    await refreshAttachmentList(interactionId);
  } catch (e) { alert(e.message); }
}

async function openInteractionForm(id, presetCompanyId) {
  const i = id ? CACHE.interactions.find(x => x.id === id) : { company_id: presetCompanyId };
  const today = new Date().toISOString().slice(0, 10);
  const attachments = id ? await api(`/interactions/${id}/attachments`) : [];
  PENDING_FILES = [];
  openModal(id ? "編輯互動紀錄" : "新增互動紀錄", `
    <div class="form-row"><label>公司 *</label><select id="f-company_id">${companyOptions(i.company_id)}</select></div>
    <div class="form-row"><label>日期 *</label><input id="f-interaction_date" type="date" value="${i.interaction_date || today}"></div>
    <div class="form-row"><label>管道</label><input id="f-channel" value="${esc(i.channel)}" placeholder="例：電話/訪廠/會議/展會交流"></div>
    <div class="form-row"><label>聯絡事由</label><input id="f-reasons" value="${esc(i.reasons)}" placeholder="例：技術諮詢, 報價/合約"></div>
    <div class="form-row"><label>計畫</label><input id="f-project" value="${esc(i.project)}"></div>
    <div class="form-row"><label>重點摘要</label><textarea id="f-summary">${esc(i.summary)}</textarea></div>
    <div class="form-row"><label>上傳人員</label><input id="f-uploaded_by" value="${esc(i.uploaded_by)}"></div>
    <div class="form-row">
      <label>附件</label>
      ${id ? `<div id="attachment-list">${attachmentListHtml(attachments, id)}</div>` : ""}
      <input type="file" id="f-attachment-input" multiple accept="${ATTACHMENT_ACCEPT}" onchange="previewSelectedFiles(this.files, ${id ?? "null"})">
      <div id="attachment-preview"></div>
      <p class="hint">圖片／文字／投影片／PDF，單檔 10MB 以內</p>
    </div>
    <div class="form-actions">
      <button class="btn-secondary" onclick="closeModal()">取消</button>
      <button class="btn-primary" onclick="saveInteraction(${id ?? "null"})">儲存</button>
    </div>
  `);
}

async function saveInteraction(id) {
  const payload = {
    company_id: Number(document.getElementById("f-company_id").value),
    interaction_date: document.getElementById("f-interaction_date").value,
    channel: document.getElementById("f-channel").value.trim(),
    reasons: document.getElementById("f-reasons").value.trim(),
    project: document.getElementById("f-project").value.trim(),
    summary: document.getElementById("f-summary").value.trim(),
    uploaded_by: document.getElementById("f-uploaded_by").value.trim(),
  };
  if (!payload.company_id || !payload.interaction_date) { alert("公司與日期為必填"); return; }
  try {
    let targetId = id;
    if (id) await api(`/interactions/${id}`, { method: "PUT", body: JSON.stringify(payload) });
    else targetId = (await api("/interactions", { method: "POST", body: JSON.stringify(payload) })).id;

    if (PENDING_FILES.length) {
      try {
        await uploadAttachments(targetId, PENDING_FILES.map(p => p.file));
      } catch (e) {
        throw new Error(`互動紀錄已儲存，但附件上傳失敗：${e.message}`);
      }
      PENDING_FILES = [];
    }
    closeModal();
    await loadInteractions();
    await loadDashboard();
    if (CURRENT_VIEW === "company-detail") renderCompanyDetail();
  } catch (e) { alert(e.message); }
}

async function removeInteraction(id) {
  if (!confirm("確定刪除此互動紀錄？")) return;
  await api(`/interactions/${id}`, { method: "DELETE" });
  await loadInteractions();
  await loadDashboard();
  if (CURRENT_VIEW === "company-detail") renderCompanyDetail();
}

// ---------- Cases form ----------

let CASE_YEARLY_INCOME = [];

function caseIncomeRowsHtml() {
  return CASE_YEARLY_INCOME.map((item, i) => `
    <div class="income-row">
      <input class="income-year" value="${esc(item.fiscal_year)}" placeholder="年度（例：115）" oninput="CASE_YEARLY_INCOME[${i}].fiscal_year=this.value">
      <input class="income-amount" type="number" step="0.1" value="${item.amount}" placeholder="金額（萬）" oninput="CASE_YEARLY_INCOME[${i}].amount=Number(this.value)||0; updateCaseIncomeTotal();">
      <button class="btn-danger" onclick="removeCaseIncomeRow(${i})">刪除</button>
    </div>`).join("") || `<p class="hint">尚無分年度收入，金額直接手填即可</p>`;
}

function addCaseIncomeRow() {
  CASE_YEARLY_INCOME.push({ fiscal_year: "", amount: 0 });
  document.getElementById("case-income-rows").innerHTML = caseIncomeRowsHtml();
  updateCaseIncomeTotal();
}

function removeCaseIncomeRow(i) {
  CASE_YEARLY_INCOME.splice(i, 1);
  document.getElementById("case-income-rows").innerHTML = caseIncomeRowsHtml();
  updateCaseIncomeTotal();
}

function updateCaseIncomeTotal() {
  const amountInput = document.getElementById("f-amount");
  if (!amountInput) return;
  if (CASE_YEARLY_INCOME.length) {
    const total = CASE_YEARLY_INCOME.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    amountInput.value = Math.round(total * 10) / 10;
    amountInput.disabled = true;
  } else {
    amountInput.disabled = false;
  }
}

function openCaseForm(id, presetCompanyId) {
  const c = id ? CACHE.cases.find(x => x.id === id) : { company_id: presetCompanyId };
  CASE_YEARLY_INCOME = (c.yearly_income || []).map(x => ({ ...x }));
  const statusOpts = META.case_statuses.map(s => `<option value="${s}" ${s === c.status ? "selected" : ""}>${s}</option>`).join("");
  openModal(id ? "編輯服務案件" : "新增服務案件", `
    <div class="form-row"><label>公司 *</label><select id="f-company_id">${companyOptions(c.company_id)}</select></div>
    <div class="form-row"><label>案件名稱 *</label><input id="f-case_name" value="${esc(c.case_name)}"></div>
    <div class="form-row"><label>服務類型（逗號分隔）</label><input id="f-service_type" value="${esc(c.service_type)}" placeholder="例：技術輔導(EIP), 檢測服務(LIMS)"></div>
    <div class="form-row"><label>計畫</label><select id="f-project_theme"><option value="">未指定</option>${themeOptions(c.project_theme)}</select></div>
    <div class="form-row"><label>金額（萬）${CASE_YEARLY_INCOME.length ? "（依下方分年度收入加總，不能手改）" : ""}</label><input id="f-amount" type="number" step="0.1" value="${c.amount ?? ""}"></div>
    <div class="form-row">
      <label>分年度收入（選填，多年期政府計畫用）</label>
      <div id="case-income-rows">${caseIncomeRowsHtml()}</div>
      <button class="btn-secondary" style="margin-top:6px" onclick="addCaseIncomeRow()">＋ 新增年度收入</button>
    </div>
    <div class="form-row"><label>執行團隊</label><select id="f-department"><option value="">未指定</option>${teamOptions(c.department)}</select></div>
    <div class="form-row"><label>預計成交日期</label><input id="f-expected_close_date" type="date" value="${c.expected_close_date || ""}"></div>
    <div class="form-row"><label>狀態</label><select id="f-status">${statusOpts}</select></div>
    <div class="form-row"><label>備註</label><textarea id="f-notes">${esc(c.notes)}</textarea></div>
    <div class="form-actions">
      ${id ? `<button class="btn-danger" onclick="removeCase(${id})">刪除</button>` : ""}
      <button class="btn-secondary" onclick="closeModal()">取消</button>
      <button class="btn-primary" onclick="saveCase(${id ?? "null"})">儲存</button>
    </div>
  `);
  updateCaseIncomeTotal();
}

async function saveCase(id) {
  const validIncome = CASE_YEARLY_INCOME.filter(x => x.fiscal_year && x.fiscal_year.trim());
  const payload = {
    company_id: Number(document.getElementById("f-company_id").value),
    case_name: document.getElementById("f-case_name").value.trim(),
    service_type: document.getElementById("f-service_type").value.trim(),
    project_theme: document.getElementById("f-project_theme").value,
    amount: document.getElementById("f-amount").value ? Number(document.getElementById("f-amount").value) : null,
    department: document.getElementById("f-department").value,
    expected_close_date: document.getElementById("f-expected_close_date").value,
    status: document.getElementById("f-status").value,
    notes: document.getElementById("f-notes").value.trim(),
    yearly_income: validIncome.length ? validIncome : null,
  };
  if (!payload.company_id || !payload.case_name) { alert("公司與案件名稱為必填"); return; }
  try {
    if (id) await api(`/cases/${id}`, { method: "PUT", body: JSON.stringify(payload) });
    else await api("/cases", { method: "POST", body: JSON.stringify(payload) });
    closeModal();
    await loadCases();
    await loadDashboard();
    if (CURRENT_VIEW === "company-detail") renderCompanyDetail();
  } catch (e) { alert(e.message); }
}

async function removeCase(id) {
  if (!confirm("確定刪除此案件？")) return;
  await api(`/cases/${id}`, { method: "DELETE" });
  closeModal();
  await loadCases();
  await loadDashboard();
  if (CURRENT_VIEW === "company-detail") renderCompanyDetail();
}

// ---------- Settings (tech taxonomy editor, admin only) ----------

let SETTINGS_TAXONOMY = [];

async function openSettingsModal() {
  try {
    const me = await api("/me");
    if (!me.is_admin) { alert("設定區只有管理員帳號可以使用"); return; }
    SETTINGS_TAXONOMY = META.tech_categories.map(m => ({ main: m, subs: [...(META.tech_subcategories[m] || [])] }));
    renderSettingsEditor();
  } catch (e) { alert(e.message); }
}

function renderSettingsEditor() {
  openModal("設定區・技術分類管理", `
    <p class="settings-hint">新增/刪除技術大類與細項後按「儲存並套用」才會生效，會立即影響企業資料管理的下拉選單。</p>
    <div id="settings-groups">
      ${SETTINGS_TAXONOMY.map((g, i) => `
        <div class="settings-group">
          <div class="settings-group-header">
            <input value="${esc(g.main)}" oninput="SETTINGS_TAXONOMY[${i}].main=this.value">
            <button class="btn-danger" onclick="removeSettingsMain(${i})">刪除大類</button>
          </div>
          <div class="settings-subs">
            ${g.subs.map((s, j) => `<div class="settings-sub-row"><span>${esc(s)}</span><button onclick="removeSettingsSub(${i},${j})">✕ 刪除</button></div>`).join("") || `<p class="hint">尚無細項</p>`}
          </div>
          <div class="settings-add-sub">
            <input id="new-sub-${i}" placeholder="新增細項名稱">
            <button class="btn-secondary" onclick="addSettingsSub(${i})">＋ 新增細項</button>
          </div>
        </div>`).join("")}
    </div>
    <button class="btn-secondary" onclick="addSettingsMain()">＋ 新增技術大類</button>
    <div class="form-actions">
      <button class="btn-secondary" onclick="closeModal()">取消</button>
      <button class="btn-primary" onclick="saveSettingsTaxonomy()">儲存並套用</button>
    </div>
  `);
}

function addSettingsMain() {
  SETTINGS_TAXONOMY.push({ main: "新技術大類", subs: [] });
  renderSettingsEditor();
}

function removeSettingsMain(i) {
  if (!confirm(`確定刪除「${SETTINGS_TAXONOMY[i].main}」這個大類？已套用在企業資料上的舊標籤不會被清除，只是選單裡不會再出現。`)) return;
  SETTINGS_TAXONOMY.splice(i, 1);
  renderSettingsEditor();
}

function addSettingsSub(i) {
  const input = document.getElementById(`new-sub-${i}`);
  const v = input.value.trim();
  if (!v) return;
  SETTINGS_TAXONOMY[i].subs.push(v);
  renderSettingsEditor();
}

function removeSettingsSub(i, j) {
  SETTINGS_TAXONOMY[i].subs.splice(j, 1);
  renderSettingsEditor();
}

async function saveSettingsTaxonomy() {
  try {
    await api("/settings/tech-taxonomy", {
      method: "PUT",
      body: JSON.stringify({ taxonomy: SETTINGS_TAXONOMY }),
    });
    META = await api("/meta");
    closeModal();
    alert("已儲存，主要技術下拉選單已更新。");
  } catch (e) { alert(e.message); }
}

// ---------- Search (client-side, applies to whichever view is active) ----------

document.getElementById("search-box").addEventListener("input", e => {
  SEARCH_QUERY = e.target.value;
  applySearch();
});

// ---------- 閒置自動登出（30 分鐘無操作就登出，回到登入畫面） ----------

const IDLE_LIMIT_MS = 30 * 60 * 1000;
let idleTimer = null;

function resetIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(signOutAndGoToLogin, IDLE_LIMIT_MS);
}

["mousemove", "keydown", "click", "scroll", "touchstart"].forEach(evt =>
  document.addEventListener(evt, resetIdleTimer, { passive: true })
);
resetIdleTimer();

loadCurrentUser();
loadAll();
