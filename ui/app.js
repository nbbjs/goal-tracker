/* ============================================================
 * 目标打卡 · Nowen Note V3 应用页面脚本（多目标版）
 * 运行在隔离 iframe 中，通过 window.NowenApp 桥接宿主：
 *   - context.get            读取主题 / 平台等上下文
 *   - storage.get/set        插件专属 KV 持久化
 *   - theme.changed / visibility.changed 订阅主题与可见性事件
 * 不发起任何网络请求、不依赖外部资源。
 *
 * 兼容说明：宿主会按白名单清洗 HTML，dialog / form / section 等
 * 标签会被剥离，因此本页面全部使用 div + 原生按钮事件，
 * 不依赖 <dialog>、<form> 或 showModal()。
 *
 * 数据模型（KV key：goal-tracker，version 2）：
 * {
 *   version: 2,
 *   activeId: "当前目标 id",
 *   goals: [{
 *     id, name, startTime, targetTime, durationDays,
 *     checkIns: { "YYYY-MM-DD": { checkedAt, note } },
 *     createdAt, archived
 *   }]
 * }
 * 偏好（KV key：goal-tracker-prefs）：
 * { view, themeColor, weekStart, allowBackfill, confirmBackfill }
 * ============================================================ */
(function () {
  "use strict";

  const app = window.NowenApp || null;
  const KEY_GOAL = "goal-tracker";
  const KEY_PREFS = "goal-tracker-prefs";

  // 偏好默认值
  const DEFAULT_PREFS = {
    view: "calendar",          // calendar 月历 / list 列表
    themeColor: "teal",        // 主题色
    weekStart: "mon",          // 一周开头：mon 周一 / sun 周日
    allowBackfill: true,       // 是否允许补卡
    confirmBackfill: true,     // 补卡前是否弹确认
  };

  // 可选主题色：主色 / 浅底色 / 按钮文字色
  const THEME_COLORS = {
    teal:   { primary: "#0ea5a4", soft: "#e6f7f6", contrast: "#ffffff" },
    blue:   { primary: "#2563eb", soft: "#e8effd", contrast: "#ffffff" },
    violet: { primary: "#7c3aed", soft: "#f0e9fd", contrast: "#ffffff" },
    orange: { primary: "#ea580c", soft: "#fdeee6", contrast: "#ffffff" },
    rose:   { primary: "#e11d48", soft: "#fce8ec", contrast: "#ffffff" },
  };

  // 本地兜底存储：脱离宿主 iframe 单独预览时用内存顶替
  const fallback = {
    data: {},
    async get(key) { return this.data[key]; },
    async set(key, value) { this.data[key] = value; },
  };

  // ---------- 全局状态 ----------
  const state = {
    data: { version: 2, activeId: null, goals: [] },
    prefs: { ...DEFAULT_PREFS },
    editingId: null,      // 正在编辑的目标 id；null 表示新建
  };
  // 月历当前展示的年月
  const cal = { year: new Date().getFullYear(), month: new Date().getMonth() };
  // 当前打卡浮层待处理的日期键与模式
  let pendingKey = null;
  let pendingMode = "checkin"; // checkin 今日打卡 / backfill 补卡 / cancel 取消打卡

  // ---------- DOM 引用（全部判空，缺元素不影响其他按钮） ----------
  const $ = (id) => document.getElementById(id);
  const metaEl = $("goal-meta");
  const statusEl = $("status");
  const elapsedEl = $("elapsed"), elapsedSub = $("elapsed-sub");
  const remainEl = $("remain"), remainSub = $("remain-sub");
  const todayEl = $("today-remain");
  const streakEl = $("streak"), streakSub = $("streak-sub");
  const longestEl = $("longest"), rateEl = $("rate"), monthEl = $("month-count");
  const progressFill = $("progress-fill"), progressText = $("progress-text");
  const checkinBtn = $("btn-checkin");
  const checkinStatus = $("checkin-status");
  const calendarEl = $("calendar"), historyEl = $("history");
  const gridEl = $("cal-grid"), calTitle = $("cal-title"), calWeek = $("cal-week");
  const goalSelect = $("goal-select");
  const btnView = $("btn-view");
  const overlay = $("overlay");
  const confirmOverlay = $("confirm-overlay");
  const confirmTitle = $("confirm-title"), confirmDate = $("confirm-date");
  const fName = $("f-name"), fStart = $("f-start"),
    fDays = $("f-days"), fTarget = $("f-target"), fDuration = $("f-duration"),
    fNote = $("f-note"), fWeekStart = $("f-weekstart"),
    fBackfill = $("f-backfill"), fConfirm = $("f-confirm");
  const delOverlay = $("del-overlay"), delText = $("del-text");
  const backupOverlay = $("backup-overlay"), backupTitle = $("backup-title"),
    backupText = $("backup-text"), backupStatus = $("backup-status"),
    backupCopy = $("backup-copy"), backupYes = $("backup-yes"), backupClose = $("backup-close");

  function setStatus(t) { if (statusEl) statusEl.textContent = t; }

  // ---------- 基础工具 ----------
  const pad = (n) => String(n).padStart(2, "0");

  /** Date -> YYYY-MM-DD（本地时区，打卡日期键） */
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  /** 生成短随机 id */
  function uid() {
    return `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  }

  /** ISO 时间 -> datetime-local 控件所需 YYYY-MM-DDTHH:MM */
  const toLocalInput = (iso) => {
    const d = new Date(iso);
    if (isNaN(d)) return "";
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  /** 毫秒 -> “X天 HH:MM:SS” */
  function fmtDHMS(ms) {
    if (ms <= 0) return "0天 00:00:00";
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${d}天 ${pad(h)}:${pad(m)}:${pad(sec)}`;
  }

  /** 毫秒 -> “HH:MM:SS”（不含天，小时对 24 取模） */
  function fmtHMS(ms) {
    if (ms <= 0) return "00:00:00";
    const s = Math.floor(ms / 1000);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${pad(h)}:${pad(m)}:${pad(sec)}`;
  }

  /** ISO -> 可读日期时间字符串 */
  function fmtDT(iso) {
    const d = new Date(iso);
    return isNaN(d) ? "--" :
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /** 自然日差（end - start），大小月/闰年由 Date 处理 */
  function dayDiff(start, end) {
    const A = new Date(start); A.setHours(0, 0, 0, 0);
    const B = new Date(end); B.setHours(0, 0, 0, 0);
    return Math.round((B.getTime() - A.getTime()) / 86400000);
  }

  /** 给 ISO 时间加 n 天，返回 ISO */
  function addDaysISO(iso, n) {
    const d = new Date(iso);
    d.setDate(d.getDate() + n);
    return d.toISOString();
  }

  // ---------- 存储读写 ----------
  async function storageGet(key) {
    if (app && typeof app.call === "function") return await app.call("storage.get", { key });
    return await fallback.get(key);
  }
  async function storageSet(key, value) {
    if (app && typeof app.call === "function") await app.call("storage.set", { key, value });
    else await fallback.set(key, value);
  }

  /**
   * 清理越界打卡记录：
   *  - 晚于今天（未来日）一律剔除；
   *  - 早于目标开始日（目标尚未开始）的记录一并剔除。
   */
  function sanitizeCheckIns(checkIns, startKey) {
    const todayKey = ymd(new Date());
    const out = {};
    for (const [key, val] of Object.entries(checkIns || {})) {
      if (key > todayKey) continue;            // 未来日
      if (startKey && key < startKey) continue; // 开始日之前
      // 规整记录结构，缺字段补齐
      out[key] = {
        checkedAt: (val && val.checkedAt) || new Date().toISOString(),
        note: (val && typeof val.note === "string") ? val.note : "",
      };
    }
    return out;
  }

  /** 规整单个目标对象，补齐缺失字段 */
  function normalizeGoal(raw) {
    if (!raw || typeof raw !== "object") return null;
    const startTime = raw.startTime || new Date().toISOString();
    const startKey = ymd(new Date(startTime));
    const goal = {
      id: raw.id || uid(),
      name: (raw.name || "未命名目标").toString(),
      startTime: new Date(startTime).toISOString(),
      targetTime: new Date(raw.targetTime || addDaysISO(startTime, 30)).toISOString(),
      durationDays: Number.isFinite(Number(raw.durationDays)) ? Number(raw.durationDays) : 30,
      checkIns: sanitizeCheckIns(raw.checkIns, startKey),
      createdAt: raw.createdAt || new Date().toISOString(),
      archived: !!raw.archived,
    };
    return goal;
  }

  /** 读取并兼容旧版单目标数据（顶层 startTime/checkIns） */
  function migrate(raw) {
    if (!raw || typeof raw !== "object") return { version: 2, activeId: null, goals: [] };
    // 新版结构：含 goals 数组
    if (Array.isArray(raw.goals)) {
      const goals = raw.goals.map(normalizeGoal).filter(Boolean);
      const activeId = goals.some((g) => g.id === raw.activeId) ? raw.activeId : (goals[0]?.id || null);
      return { version: 2, activeId, goals };
    }
    // 旧版单目标：迁移为仅含一项的数组
    if (raw.startTime || raw.checkIns) {
      const g = normalizeGoal(raw);
      return { version: 2, activeId: g.id, goals: [g] };
    }
    return { version: 2, activeId: null, goals: [] };
  }

  async function load() {
    try {
      const raw = await storageGet(KEY_GOAL);
      const parsed = raw && typeof raw === "object" ? raw
        : (typeof raw === "string" && raw ? JSON.parse(raw) : null);
      state.data = migrate(parsed);
    } catch (e) {
      state.data = { version: 2, activeId: null, goals: [] };
      setStatus(`读取数据失败：${e.code || e.message}`);
    }
    try {
      const pref = await storageGet(KEY_PREFS);
      const parsed = pref && typeof pref === "object" ? pref
        : (typeof pref === "string" && pref ? JSON.parse(pref) : {});
      state.prefs = { ...DEFAULT_PREFS, ...parsed };
    } catch (_) { state.prefs = { ...DEFAULT_PREFS }; }
    render();
  }

  async function persistData() { await storageSet(KEY_GOAL, state.data); }
  async function persistPrefs() { await storageSet(KEY_PREFS, state.prefs); }

  /** 当前激活目标 */
  function activeGoal() {
    const { activeId, goals } = state.data;
    return goals.find((g) => g.id === activeId) || goals[0] || null;
  }

  // ---------- 阶段：pending 未开始 / active 进行中 / done 已结束 ----------
  function phaseOf(goal, now) {
    const start = new Date(goal.startTime).getTime();
    const target = new Date(goal.targetTime).getTime();
    if (now < start) return "pending";
    if (now > target) return "done";
    return "active";
  }

  /** 当前连续打卡天数：今天未打不断签，从昨天往前数 */
  function calcStreak(checkIns) {
    const today = new Date();
    const cursor = new Date(today);
    if (!checkIns[ymd(cursor)]) cursor.setDate(cursor.getDate() - 1);
    let streak = 0;
    while (checkIns[ymd(cursor)]) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  /** 历史最长连续打卡天数：按自然日连续段求最长 */
  function calcLongest(checkIns) {
    const keys = Object.keys(checkIns).sort();
    if (!keys.length) return 0;
    let longest = 1, run = 1;
    for (let i = 1; i < keys.length; i++) {
      const prev = new Date(keys[i - 1]);
      const cur = new Date(keys[i]);
      const diff = Math.round((cur.getTime() - prev.getTime()) / 86400000);
      if (diff === 1) { run++; } else { run = 1; }
      longest = Math.max(longest, run);
    }
    return longest;
  }

  /** 本月打卡数量 */
  function calcMonthCount(checkIns) {
    const now = new Date();
    const prefix = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    return Object.keys(checkIns).filter((k) => k.startsWith(prefix)).length;
  }

  // ---------- 主题色 ----------
  function applyThemeColor() {
    const c = THEME_COLORS[state.prefs.themeColor] || THEME_COLORS.teal;
    const root = document.documentElement;
    root.style.setProperty("--primary", c.primary);
    root.style.setProperty("--primary-soft", c.soft);
    root.style.setProperty("--primary-contrast", c.contrast);
    document.querySelectorAll(".swatch").forEach((b) => {
      const sc = THEME_COLORS[b.dataset.color];
      if (sc) b.style.background = sc.primary;
      b.classList.toggle("active", b.dataset.color === state.prefs.themeColor);
    });
  }

  // ---------- 主渲染 ----------
  function render() {
    const g = activeGoal();
    const goals = state.data.goals;

    // 顶部目标下拉：回填选项
    if (goalSelect) {
      goalSelect.innerHTML = "";
      goals.forEach((goal) => {
        const opt = document.createElement("option");
        opt.value = goal.id;
        opt.textContent = goal.name || "未命名目标";
        goalSelect.appendChild(opt);
      });
      goalSelect.value = g ? g.id : "";
    }

    if (!g) {
      if (metaEl) metaEl.textContent = "点击「新建目标」开始";
      if (elapsedEl) elapsedEl.textContent = "--";
      if (remainEl) remainEl.textContent = "--";
      if (todayEl) todayEl.textContent = "--";
      if (streakEl) streakEl.textContent = "0";
      if (streakSub) streakSub.textContent = "0";
      if (longestEl) longestEl.textContent = "0";
      if (rateEl) rateEl.textContent = "0%";
      if (monthEl) monthEl.textContent = "0";
      if (progressFill) progressFill.style.width = "0%";
      if (progressText) progressText.textContent = "0%";
      if (checkinBtn) { checkinBtn.disabled = true; checkinBtn.classList.remove("done"); }
      if (checkinStatus) checkinStatus.textContent = "";
      renderView();
      return;
    }

    if (metaEl) metaEl.textContent = `开始 ${fmtDT(g.startTime)} · 目标 ${fmtDT(g.targetTime)}`;
    if (checkinBtn) checkinBtn.disabled = false;

    const todayKey = ymd(new Date());
    const done = !!g.checkIns[todayKey];
    if (checkinBtn) {
      checkinBtn.classList.toggle("done", done);
      checkinBtn.textContent = done ? "今日已打卡（点击取消）" : "今日打卡";
    }

    // 统计指标
    const total = Object.keys(g.checkIns).length;
    const streak = calcStreak(g.checkIns);
    const longest = calcLongest(g.checkIns);
    const monthCount = calcMonthCount(g.checkIns);
    const periodDays = Math.max(1, dayDiff(g.startTime, g.targetTime));
    const rate = Math.min(100, Math.round((total / periodDays) * 100));

    if (streakEl) streakEl.textContent = String(total);
    if (streakSub) streakSub.textContent = String(streak);
    if (longestEl) longestEl.textContent = String(longest);
    if (rateEl) rateEl.textContent = `${rate}%`;
    if (monthEl) monthEl.textContent = String(monthCount);
    if (checkinStatus) checkinStatus.textContent = "";

    renderView();
    tick();
  }

  /** 按偏好切换月历 / 列表视图 */
  function renderView() {
    const isCal = state.prefs.view === "calendar";
    if (calendarEl) calendarEl.classList.toggle("hidden", !isCal);
    if (historyEl) historyEl.classList.toggle("hidden", isCal);
    if (btnView) btnView.textContent = isCal ? "列表视图" : "月历视图";
    if (isCal) renderCalendar(); else renderHistory();
  }

  // ---------- 每秒刷新计时 ----------
  function tick() {
    const g = activeGoal();
    if (!g) return;
    const now = Date.now();
    const start = new Date(g.startTime).getTime();
    const target = new Date(g.targetTime).getTime();
    const phase = phaseOf(g, now);

    // 正计时：未开始为 0；进行中累计；到达目标后锁定总时长停表
    if (phase === "pending") {
      if (elapsedEl) elapsedEl.textContent = "0天 00:00:00";
      if (elapsedSub) elapsedSub.textContent = "未开始";
    } else if (phase === "done") {
      if (elapsedEl) elapsedEl.textContent = fmtDHMS(target - start);
      if (elapsedSub) elapsedSub.textContent = "已完成 · 已停表";
    } else {
      if (elapsedEl) elapsedEl.textContent = fmtDHMS(now - start);
      if (elapsedSub) elapsedSub.textContent = "已坚持";
    }

    // 倒计时：自然日（大小月由 Date 处理）+ 当日剩余时分秒
    if (phase === "pending") {
      if (remainEl) remainEl.textContent = "未开始";
      if (remainSub) remainSub.textContent = `开始于 ${fmtDT(g.startTime)}`;
    } else if (phase === "done") {
      if (remainEl) remainEl.textContent = "已结束";
      if (remainSub) remainSub.textContent = "目标已完成";
    } else {
      const remainMs = target - now;
      const days = Math.max(0, dayDiff(now, g.targetTime));
      if (remainEl) remainEl.textContent = `${days} 天`;
      if (remainSub) remainSub.textContent = `${fmtHMS(remainMs)} 后结束`;
    }

    // 今日打卡倒计时：到当日 23:59:59
    const end = new Date();
    end.setHours(23, 59, 59, 999);
    if (todayEl) todayEl.textContent = fmtHMS(end.getTime() - now);

    // 周期进度条：时间进度（未开始 0，已结束 100%）
    let progress = 0;
    if (phase === "done") progress = 100;
    else if (phase === "active") {
      progress = Math.min(100, Math.max(0, Math.round(((now - start) / (target - start)) * 100)));
    }
    if (progressFill) progressFill.style.width = `${progress}%`;
    if (progressText) progressText.textContent = `${progress}%`;
  }

  // ---------- 月历 ----------
  function renderCalendar() {
    if (!gridEl) return;
    const g = activeGoal();
    const checkIns = g?.checkIns || {};
    const todayKey = ymd(new Date());
    // 目标开始日：早于该日期的格子属于「目标尚未开始」，不可补卡、不显示标记
    const startKey = g ? ymd(new Date(g.startTime)) : null;
    const sunFirst = state.prefs.weekStart === "sun";
    const allowBackfill = state.prefs.allowBackfill !== false;

    if (calTitle) calTitle.textContent = `${cal.year}年${cal.month + 1}月`;

    // 周表头：按所选周首日排列
    if (calWeek) {
      const heads = sunFirst ? ["日", "一", "二", "三", "四", "五", "六"] : ["一", "二", "三", "四", "五", "六", "日"];
      calWeek.innerHTML = heads.map((h) => `<span>${h}</span>`).join("");
    }

    gridEl.innerHTML = "";
    const first = new Date(cal.year, cal.month, 1);
    // 偏移：周一首日 (getDay()+6)%7；周日首日 getDay()
    const offset = sunFirst ? first.getDay() : (first.getDay() + 6) % 7;
    const daysInMonth = new Date(cal.year, cal.month + 1, 0).getDate();

    const cells = [];
    for (let i = 0; i < offset; i++) {
      const d = new Date(cal.year, cal.month, i - offset + 1);
      cells.push({ date: d, muted: true });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ date: new Date(cal.year, cal.month, d), muted: false });
    }
    while (cells.length % 7 !== 0) {
      const last = cells[cells.length - 1].date;
      cells.push({ date: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1), muted: true });
    }

    cells.forEach(({ date, muted }) => {
      const key = ymd(date);
      const future = key > todayKey;
      const beforeStart = !!startKey && key < startKey;
      const record = checkIns[key];
      // 标记仅在 [开始日, 今天] 区间内显示
      const ok = !muted && !future && !beforeStart && !!record;
      const isPast = key < todayKey;
      // 补卡 = 过去日的打卡；当日打卡为普通标记
      const backfill = ok && isPast;
      const hasNote = !!(record && record.note);

      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "cal-cell" + (muted ? " muted" : "") + (future ? " future" : "") +
        (beforeStart ? " before-start" : "") + (ok ? " ok" : "") +
        (backfill ? " backfill" : "") + (key === todayKey ? " today" : "") +
        (hasNote ? " note" : "");
      if (muted || future || beforeStart || (isPast && !allowBackfill)) cell.disabled = true;
      cell.setAttribute("data-date", key);

      const num = document.createElement("span");
      num.textContent = date.getDate();
      const mark = document.createElement("span");
      mark.className = "check-mark";
      mark.textContent = ok ? (backfill ? "↺" : "✓") : "";
      cell.append(num, mark);
      // 仅在有备注时才渲染小圆点；无备注不显示占位点
      if (hasNote) {
        const dot = document.createElement("span");
        dot.className = "dot has-note";
        cell.append(dot);
      }

      // 可操作区间：开始日 ~ 今天；过去日需允许补卡
      const clickable = !muted && !future && !beforeStart && (!isPast || allowBackfill);
      if (clickable) {
        cell.addEventListener("click", () => askConfirm(key));
      }
      gridEl.appendChild(cell);
    });
  }

  // ---------- 列表视图（整个周期内的全部日期，倒序可滚动） ----------
  function renderHistory() {
    if (!historyEl) return;
    const g = activeGoal();
    const checkIns = g?.checkIns || {};
    const todayKey = ymd(new Date());
    const days = [];
    if (g) {
      // 从目标开始日到目标结束日，逐天列出全部自然日
      const start = new Date(g.startTime); start.setHours(0, 0, 0, 0);
      const target = new Date(g.targetTime); target.setHours(0, 0, 0, 0);
      const cur = new Date(start);
      while (cur <= target) {
        days.push(new Date(cur));
        cur.setDate(cur.getDate() + 1);
      }
    }
    // 时间正序：开始日 → 结束日；打开时定位到今天，上滑看历史、下滑看未来
    days.sort((a, b) => a.getTime() - b.getTime());
    historyEl.innerHTML = "";
    let todayLi = null;
    days.forEach((date) => {
      const key = ymd(date);
      const record = checkIns[key];
      const ok = !!record;
      const future = key > todayKey;
      const backfill = ok && key < todayKey;
      const note = record ? record.note : "";
      const li = document.createElement("li");
      if (future) li.classList.add("future");
      const main = document.createElement("div");
      main.className = "row-main";
      const day = document.createElement("span");
      day.className = "day";
      day.textContent = key;
      main.appendChild(day);
      if (note) {
        const noteEl = document.createElement("span");
        noteEl.className = "note-text";
        noteEl.textContent = note;
        main.appendChild(noteEl);
      }
      const mark = document.createElement("span");
      mark.className = "mark " + (ok ? "ok" : "no") + (backfill ? " backfill" : "");
      mark.textContent = ok ? (backfill ? "↺ 补卡" : "✓ 已打卡") : "— 未打卡";
      li.append(main, mark);
      historyEl.appendChild(li);
      if (key === todayKey) todayLi = li;
    });
    // 定位今天：让今天处于可视区偏上位置，上方是历史、下方是未来
    if (todayLi) {
      const offset = Math.min(120, Math.max(0, historyEl.clientHeight / 3));
      historyEl.scrollTop = todayLi.offsetTop - offset;
    }
  }

  // ---------- 打卡 / 补卡 / 取消 浮层 ----------
  function askConfirm(key) {
    const g = activeGoal();
    if (!g) return;
    pendingKey = key;
    const record = g.checkIns[key];
    const todayKey = ymd(new Date());

    if (!record) {
      // 新打卡 / 补卡
      pendingMode = key < todayKey ? "backfill" : "checkin";
      if (confirmTitle) confirmTitle.textContent = pendingMode === "backfill" ? "补打卡" : "今日打卡";
      if (confirmDate) confirmDate.textContent = key;
      if (fNote) fNote.value = "";
    } else {
      // 已打卡 -> 查看备注 / 取消打卡
      pendingMode = "cancel";
      if (confirmTitle) confirmTitle.textContent = "取消打卡";
      if (confirmDate) confirmDate.textContent = key;
      if (fNote) fNote.value = record.note || "";
    }
    if (confirmOverlay) confirmOverlay.classList.remove("hidden");
  }

  function closeConfirm() {
    pendingKey = null;
    pendingMode = "checkin";
    if (confirmOverlay) confirmOverlay.classList.add("hidden");
  }

  /** 确认落账：新打卡/补卡写入记录，取消模式删除记录 */
  async function commitCheckIn(key, mode) {
    const g = activeGoal();
    if (!g || !key) return;
    const note = (fNote ? fNote.value.trim() : "");

    if (mode === "cancel") {
      delete g.checkIns[key];
    } else {
      const prev = g.checkIns[key];
      g.checkIns[key] = {
        checkedAt: (prev && prev.checkedAt) || new Date().toISOString(),
        note,
      };
    }

    try { await persistData(); render(); }
    catch (e) { setStatus(`保存失败：${e.code || e.message}`); }
  }

  // ---------- 目标编辑浮层 ----------
  function openOverlay() { if (overlay) overlay.classList.remove("hidden"); }
  function closeOverlay() { if (overlay) overlay.classList.add("hidden"); }

  /** 开始时间 + 持续天数 -> 目标时间 */
  function syncTargetFromDays() {
    if (!fStart.value || !fDays.value) return;
    const days = parseInt(fDays.value, 10);
    if (!Number.isFinite(days) || days < 1) return;
    fTarget.value = toLocalInput(addDaysISO(new Date(fStart.value).toISOString(), days));
  }

  /** 目标时间反推持续天数 */
  function syncDaysFromTarget() {
    if (!fStart.value || !fTarget.value) return;
    const d = dayDiff(fStart.value, fTarget.value);
    fDays.value = Math.max(1, d);
  }

  function updateDurationHint() {
    if (!fDuration) return;
    if (fStart.value && fTarget.value) {
      fDuration.textContent = `共 ${Math.max(0, dayDiff(fStart.value, fTarget.value))} 天`;
    } else fDuration.textContent = "";
  }

  /** 回填偏好开关到编辑浮层 */
  function syncPrefsToForm() {
    if (fWeekStart) fWeekStart.value = state.prefs.weekStart;
    if (fBackfill) fBackfill.checked = state.prefs.allowBackfill !== false;
    if (fConfirm) fConfirm.checked = state.prefs.confirmBackfill !== false;
  }

  async function saveGoal() {
    const name = (fName.value || "").trim();
    const start = fStart.value;
    const days = parseInt(fDays.value, 10);
    const target = fTarget.value;

    if (!name || !start || !target || !Number.isFinite(days) || days < 1) {
      if (fDuration) fDuration.textContent = "请填写完整名称、开始时间与持续天数";
      return;
    }
    if (new Date(start).getTime() >= new Date(target).getTime()) {
      if (fDuration) fDuration.textContent = "目标时间必须晚于开始时间";
      return;
    }

    // 先保存偏好（周首日 / 补卡开关 / 确认开关）
    state.prefs.weekStart = fWeekStart.value === "sun" ? "sun" : "mon";
    state.prefs.allowBackfill = fBackfill.checked;
    state.prefs.confirmBackfill = fConfirm.checked;

    const startKey = ymd(new Date(start));
    const payload = {
      name,
      startTime: new Date(start).toISOString(),
      targetTime: new Date(target).toISOString(),
      durationDays: days,
    };

    if (state.editingId) {
      // 更新已有目标：沿用其历史打卡记录并按新边界清洗
      const target = state.data.goals.find((x) => x.id === state.editingId);
      if (target) {
        Object.assign(target, payload);
        target.checkIns = sanitizeCheckIns(target.checkIns, startKey);
      }
    } else {
      // 新建目标
      const g = normalizeGoal({ ...payload, checkIns: {}, createdAt: new Date().toISOString() });
      state.data.goals.push(g);
      state.data.activeId = g.id;
    }

    try {
      await persistData();
      await persistPrefs();
      render();
      closeOverlay();
    } catch (err) {
      setStatus(`保存失败：${err.code || err.message}`);
    }
  }

  // ---------- 删除目标 ----------
  function askDelete() {
    const g = activeGoal();
    if (!g) { setStatus("当前没有可删除的目标"); return; }
    if (delText) delText.textContent = `确认删除目标「${g.name}」及其全部打卡记录？此操作不可恢复。`;
    if (delOverlay) delOverlay.classList.remove("hidden");
  }
  function closeDelete() { if (delOverlay) delOverlay.classList.add("hidden"); }

  async function confirmDelete() {
    const g = activeGoal();
    if (!g) return;
    state.data.goals = state.data.goals.filter((x) => x.id !== g.id);
    state.data.activeId = state.data.goals[0]?.id || null;
    closeDelete();
    try { await persistData(); render(); }
    catch (e) { setStatus(`删除失败：${e.code || e.message}`); }
  }

  // ---------- 备份：导出展示 / 复制，导入粘贴 ----------
  // 说明：V3 应用页运行在 sandbox="allow-scripts" 的隔离 iframe，未授予
  // allow-downloads，<a download> 触发的本地文件下载会被浏览器拦截；
  // Bridge 也未提供落盘 / 剪贴板 RPC。因此备份改为弹窗内展示 JSON：
  // 导出时复制文本（clipboard 优先，失败退化为手动选中），导入时粘贴文本解析。

  // 组装备份负载（目标数据 + 界面偏好）
  function buildPayload() {
    return {
      app: "nbbjs.goal-tracker",
      version: 2,
      exportedAt: new Date().toISOString(),
      data: state.data,
      prefs: state.prefs,
    };
  }

  // 打开「导出备份」：文本只读、展示完整 JSON，提供复制按钮
  function openExport() {
    if (!backupOverlay) return;
    const payload = JSON.stringify(buildPayload(), null, 2);
    if (backupTitle) backupTitle.textContent = "导出备份";
    if (backupText) {
      backupText.value = payload;
      backupText.readOnly = true;
    }
    if (backupStatus) backupStatus.textContent = "备份内容如下，可复制保存；换设备后用「导入备份」粘贴恢复。";
    if (backupCopy) backupCopy.classList.remove("hidden");
    if (backupYes) backupYes.classList.add("hidden");
    backupOverlay.classList.remove("hidden");
  }

  // 打开「导入备份」：文本可编辑、清空待粘贴，提供导入按钮
  function openImport() {
    if (!backupOverlay) return;
    if (backupTitle) backupTitle.textContent = "导入备份";
    if (backupText) {
      backupText.value = "";
      backupText.readOnly = false;
      backupText.placeholder = "粘贴之前导出的备份 JSON";
    }
    if (backupStatus) backupStatus.textContent = "粘贴备份 JSON 后点「导入」，现有目标与记录将被覆盖。";
    if (backupCopy) backupCopy.classList.add("hidden");
    if (backupYes) backupYes.classList.remove("hidden");
    backupOverlay.classList.remove("hidden");
  }

  // 复制备份文本：优先 Clipboard API；不可用时退化为选中文本，由用户手动复制
  async function copyBackup() {
    if (!backupText) return;
    const text = backupText.value;
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (_) { copied = false; }
    if (!copied) {
      // 兜底：选中输入框文本，提示用户 Ctrl/Cmd+C 或长按复制
      backupText.focus();
      backupText.select();
      backupText.setSelectionRange(0, text.length);
    }
    if (backupStatus) {
      backupStatus.textContent = copied
        ? "已复制到剪贴板。"
        : "未能自动复制：已选中全部文本，请长按或 Ctrl/Cmd+C 复制。";
    }
  }

  // 从粘贴文本解析并写入备份
  async function doImportText() {
    const raw = backupText ? backupText.value.trim() : "";
    if (!raw) { if (backupStatus) backupStatus.textContent = "请先粘贴备份 JSON。"; return; }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      if (backupStatus) backupStatus.textContent = "导入失败：不是有效 JSON，请检查粘贴内容。";
      return;
    }
    // 兼容两种结构：直接 data / 包裹 data
    const rawData = parsed && parsed.data ? parsed.data : parsed;
    if (!rawData || !Array.isArray(rawData.goals)) {
      if (backupStatus) backupStatus.textContent = "导入失败：备份中缺少 goals 数据。";
      return;
    }
    try {
      const migrated = migrate(rawData);
      state.data = migrated;
      if (parsed && parsed.prefs && typeof parsed.prefs === "object") {
        state.prefs = { ...DEFAULT_PREFS, ...parsed.prefs };
      }
      await persistData();
      await persistPrefs();
      applyThemeColor();
      render();
      if (backupStatus) backupStatus.textContent = "导入成功。";
    } catch (e) {
      if (backupStatus) backupStatus.textContent = `导入失败：${e.code || e.message}`;
    }
  }

  // ---------- 事件绑定（逐个判空，互不影响） ----------
  function bind(elm, type, handler) { if (elm) elm.addEventListener(type, handler); }

  // 目标切换下拉
  bind(goalSelect, "change", () => {
    state.data.activeId = goalSelect.value;
    persistData().catch(() => {});
    render();
  });

  // 今日打卡按钮：今日未打卡进浮层；已打卡进取消浮层
  bind(checkinBtn, "click", () => {
    askConfirm(ymd(new Date()));
  });

  // 视图切换
  bind(btnView, "click", async () => {
    state.prefs.view = state.prefs.view === "calendar" ? "list" : "calendar";
    try { await persistPrefs(); } catch (_) {}
    renderView();
  });

  // 主题色选择
  document.querySelectorAll(".swatch").forEach((b) => {
    b.addEventListener("click", async () => {
      state.prefs.themeColor = b.dataset.color;
      applyThemeColor();
      try { await persistPrefs(); } catch (_) {}
    });
  });

  // 新建目标：清空表单
  bind($("btn-new"), "click", () => {
    state.editingId = null;
    if ($("editor-title")) $("editor-title").textContent = "新建目标";
    if (fName) fName.value = "";
    if (fStart) fStart.value = "";
    if (fDays) fDays.value = "";
    if (fTarget) fTarget.value = "";
    syncPrefsToForm();
    updateDurationHint();
    openOverlay();
  });

  // 编辑当前目标：回填
  bind($("btn-edit"), "click", () => {
    const g = activeGoal();
    if (!g) { setStatus("请先新建目标"); return; }
    state.editingId = g.id;
    if ($("editor-title")) $("editor-title").textContent = "编辑目标";
    if (fName) fName.value = g.name || "";
    if (fStart) fStart.value = g ? toLocalInput(g.startTime) : "";
    if (fDays) fDays.value = g.durationDays || "";
    if (fTarget) fTarget.value = g ? toLocalInput(g.targetTime) : "";
    syncPrefsToForm();
    updateDurationHint();
    openOverlay();
  });

  bind($("btn-del"), "click", askDelete);
  bind($("del-no"), "click", closeDelete);
  bind($("del-yes"), "click", confirmDelete);

  bind($("btn-cancel"), "click", closeOverlay);
  bind($("btn-save"), "click", saveGoal);

  // 开始时间 / 天数联动 -> 目标时间；目标时间反推天数
  bind(fStart, "input", () => { syncTargetFromDays(); updateDurationHint(); });
  bind(fDays, "input", () => { syncTargetFromDays(); updateDurationHint(); });
  bind(fTarget, "input", () => { syncDaysFromTarget(); updateDurationHint(); });

  // 快捷预设周期：填天数并联动目标时间
  document.querySelectorAll(".preset").forEach((b) => {
    b.addEventListener("click", () => {
      if (fDays) fDays.value = b.dataset.days;
      syncTargetFromDays();
      updateDurationHint();
    });
  });

  // 月历翻页
  bind($("cal-prev"), "click", () => {
    cal.month--;
    if (cal.month < 0) { cal.month = 11; cal.year--; }
    renderCalendar();
  });
  bind($("cal-next"), "click", () => {
    cal.month++;
    if (cal.month > 11) { cal.month = 0; cal.year++; }
    renderCalendar();
  });

  // 打卡 / 补卡确认浮层
  bind($("confirm-yes"), "click", () => {
    const key = pendingKey, mode = pendingMode;
    closeConfirm();
    commitCheckIn(key, mode);
  });
  bind($("confirm-no"), "click", closeConfirm);

  // 备份：导出展示 / 复制，导入粘贴
  bind($("btn-export"), "click", openExport);
  bind($("btn-import"), "click", openImport);
  bind(backupCopy, "click", copyBackup);
  bind(backupYes, "click", doImportText);
  bind(backupClose, "click", () => { if (backupOverlay) backupOverlay.classList.add("hidden"); });
  bind(backupOverlay, "click", (e) => { if (backupOverlay && e.target === backupOverlay) backupOverlay.classList.add("hidden"); });

  // 点击遮罩空白处关闭
  bind(overlay, "click", (e) => { if (e.target === overlay) closeOverlay(); });
  bind(confirmOverlay, "click", (e) => { if (e.target === confirmOverlay) closeConfirm(); });
  bind(delOverlay, "click", (e) => { if (e.target === delOverlay) closeDelete(); });

  // 兜底：未捕获错误显示到状态栏
  window.addEventListener("error", (e) => setStatus(`脚本错误：${e.message || "未知错误"}`));

  // ---------- 主题 / 可见性 ----------
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme || "light";
  }

  async function init() {
    if (app && typeof app.on === "function") {
      try {
        app.on("theme.changed", ({ theme }) => applyTheme(theme));
        app.on("visibility.changed", ({ visible }) => {
          document.documentElement.dataset.visible = String(visible);
        });
        if (typeof app.call === "function") {
          const ctx = await app.call("context.get");
          applyTheme(ctx?.theme);
        }
      } catch (_) { /* 上下文读取失败不阻断页面 */ }
    }
    await load();
    applyThemeColor();
    setInterval(tick, 1000);
  }

  if (app && app.ready && typeof app.ready.then === "function") {
    app.ready.then(init).catch(init);
  } else {
    init();
  }
})();
