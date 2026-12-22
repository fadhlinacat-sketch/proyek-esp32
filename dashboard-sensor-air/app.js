(function () {
  "use strict";

  const STORAGE_KEY = "aquamonitor_esp32_cfg_v2";
  const THEME_KEY = "aquamonitor_esp32_theme";
  const MAX_HISTORY = 1200;
  const MAX_LOGS = 120;

  const DEFAULT_API_BASE =
    window.location.protocol === "http:" || window.location.protocol === "https:"
      ? window.location.origin
      : "http://localhost:3000";

  const DEFAULT_CONFIG = {
    mode: "api", // api | mqtt
    apiBase: DEFAULT_API_BASE,
    baud: 115200,
    host: "localhost",
    port: 9001,
    path: "",
    topic: "praktikum/iot/air",
    username: "",
    password: "",
    adcDry: 0,
    adcWet: 4095,
    thrLow: 15,
    thrMid: 50,
    thrHigh: 80,
    soundEnabled: false,
    autoConnect: true
  };

  const state = {
    config: loadConfig(),
    mqttClient: null,
    sseSource: null,
    serialState: { connected: false, connecting: false, port: null, error: null },
    connStatus: "disconnected", // disconnected | connecting | connected | error | sim
    simActive: false,
    simTimer: null,
    simPhase: 0,
    simAuto: true,
    simManualPct: 42,
    reconnectTimer: null,
    chartPaused: false,
    chartWindowSec: 60,
    logFilter: "all",
    alertDismissed: false,
    lastAlarmBeepAt: 0,
    alertCount: 0,
    totalReadings: 0,
    prevPercent: null,
    currentStatus: "MENUNGGU",
    history: [], // { ts, adc, pct, volt, status, source }
    logs: [],    // newest first
    hoverPoint: null,
    dualHoverPoint: null,
    currentAdc: null,
    currentVolt: null,
    statusCounts: {
      KERING: 0,
      RENDAH: 0,
      SEDANG: 0,
      BAHAYA: 0
    },
    stats: {
      minAdc: Infinity,
      maxAdc: -Infinity,
      sumAdc: 0,
      minPct: Infinity,
      maxPct: -Infinity,
      sumPct: 0,
      count: 0
    }
  };

  // DOM References
  const el = {
    connPill: document.getElementById("connPill"),
    connText: document.getElementById("connText"),
    btnSimToggle: document.getElementById("btnSimToggle"),
    btnSimLabel: document.getElementById("btnSimLabel"),
    btnSettings: document.getElementById("btnSettings"),
    btnExport: document.getElementById("btnExport"),
    btnTheme: document.getElementById("btnTheme"),
    themeIconSun: document.getElementById("themeIconSun"),
    themeIconMoon: document.getElementById("themeIconMoon"),

    alertBanner: document.getElementById("alertBanner"),
    alertTitle: document.getElementById("alertTitle"),
    alertDesc: document.getElementById("alertDesc"),
    btnDismissAlert: document.getElementById("btnDismissAlert"),

    apiBar: document.getElementById("apiBar"),
    apiBarHint: document.getElementById("apiBarHint"),
    usbPortSelect: document.getElementById("usbPortSelect"),
    btnRefreshPorts: document.getElementById("btnRefreshPorts"),
    btnUsbConnect: document.getElementById("btnUsbConnect"),

    simBar: document.getElementById("simBar"),
    simAutoCheck: document.getElementById("simAutoCheck"),
    simManualSlider: document.getElementById("simManualSlider"),
    simManualVal: document.getElementById("simManualVal"),

    calRangeText: document.getElementById("calRangeText"),
    tankStatusBadge: document.getElementById("tankStatusBadge"),
    tankVessel: document.getElementById("tankVessel"),
    tankDangerLine: document.getElementById("tankDangerLine"),
    tankDangerLabel: document.getElementById("tankDangerLabel"),
    tankMediumLine: document.getElementById("tankMediumLine"),
    tankLiquid: document.getElementById("tankLiquid"),
    heroPercent: document.getElementById("heroPercent"),
    heroAdc: document.getElementById("heroAdc"),

    kpiAdc: document.getElementById("kpiAdc"),
    kpiAdcBar: document.getElementById("kpiAdcBar"),
    kpiPercent: document.getElementById("kpiPercent"),
    kpiPctBar: document.getElementById("kpiPctBar"),
    kpiDelta: document.getElementById("kpiDelta"),
    kpiCalHint: document.getElementById("kpiCalHint"),
    kpiVoltage: document.getElementById("kpiVoltage"),
    kpiVoltBar: document.getElementById("kpiVoltBar"),
    kpiAlertCount: document.getElementById("kpiAlertCount"),
    kpiStatusBadge: document.getElementById("kpiStatusBadge"),
    kpiStatusDesc: document.getElementById("kpiStatusDesc"),

    telePrimaryLbl: document.getElementById("telePrimaryLbl"),
    teleSecondaryLbl: document.getElementById("teleSecondaryLbl"),
    teleBroker: document.getElementById("teleBroker"),
    teleTopic: document.getElementById("teleTopic"),
    teleCount: document.getElementById("teleCount"),
    teleLastTime: document.getElementById("teleLastTime"),

    levelChart: document.getElementById("levelChart"),
    chartTooltip: document.getElementById("chartTooltip"),
    chartEmpty: document.getElementById("chartEmpty"),
    btnPauseChart: document.getElementById("btnPauseChart"),
    btnClearChart: document.getElementById("btnClearChart"),

    statMinPct: document.getElementById("statMinPct"),
    statMinAdc: document.getElementById("statMinAdc"),
    statMaxPct: document.getElementById("statMaxPct"),
    statMaxAdc: document.getElementById("statMaxAdc"),
    statAvgPct: document.getElementById("statAvgPct"),
    statAvgAdc: document.getElementById("statAvgAdc"),
    statLowMid: document.getElementById("statLowMid"),
    statDanger: document.getElementById("statDanger"),
    statSource: document.getElementById("statSource"),

    gaugeVoltChip: document.getElementById("gaugeVoltChip"),
    adcGaugeChart: document.getElementById("adcGaugeChart"),
    dualChart: document.getElementById("dualChart"),
    dualTooltip: document.getElementById("dualTooltip"),
    dualEmpty: document.getElementById("dualEmpty"),
    barTotalChip: document.getElementById("barTotalChip"),
    statusBarChart: document.getElementById("statusBarChart"),
    barEmpty: document.getElementById("barEmpty"),
    statusDonutChart: document.getElementById("statusDonutChart"),
    pctDry: document.getElementById("pctDry"),
    pctLow: document.getElementById("pctLow"),
    pctMid: document.getElementById("pctMid"),
    pctHigh: document.getElementById("pctHigh"),

    btnQuickApi: document.getElementById("btnQuickApi"),
    btnQuickMqtt: document.getElementById("btnQuickMqtt"),

    logBody: document.getElementById("logBody"),
    btnClearLog: document.getElementById("btnClearLog"),
    btnCopyTopic: document.getElementById("btnCopyTopic"),
    lastRawPayload: document.getElementById("lastRawPayload"),

    settingsModal: document.getElementById("settingsModal"),
    settingsForm: document.getElementById("settingsForm"),
    btnCloseModal: document.getElementById("btnCloseModal"),
    btnCancelModal: document.getElementById("btnCancelModal"),
    btnDisconnect: document.getElementById("btnDisconnect"),
    btnResetCfg: document.getElementById("btnResetCfg"),
    cfgMode: document.getElementById("cfgMode"),
    apiFields: document.getElementById("apiFields"),
    mqttFields: document.getElementById("mqttFields"),
    cfgApiBase: document.getElementById("cfgApiBase"),
    cfgBaud: document.getElementById("cfgBaud"),
    cfgHost: document.getElementById("cfgHost"),
    cfgPort: document.getElementById("cfgPort"),
    cfgPath: document.getElementById("cfgPath"),
    cfgTopic: document.getElementById("cfgTopic"),
    cfgUser: document.getElementById("cfgUser"),
    cfgPass: document.getElementById("cfgPass"),
    cfgAdcDry: document.getElementById("cfgAdcDry"),
    cfgAdcWet: document.getElementById("cfgAdcWet"),
    cfgThrLow: document.getElementById("cfgThrLow"),
    cfgThrMid: document.getElementById("cfgThrMid"),
    cfgThrHigh: document.getElementById("cfgThrHigh"),
    cfgSound: document.getElementById("cfgSound"),
    cfgAutoConnect: document.getElementById("cfgAutoConnect"),
    cfgError: document.getElementById("cfgError"),
    toast: document.getElementById("toast")
  };

  let toastTimer = null;
  let audioCtx = null;

  function loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_CONFIG };
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_CONFIG, ...parsed };
    } catch (_) {
      return { ...DEFAULT_CONFIG };
    }
  }

  function saveConfig() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.config));
  }

  function buildWsUrl(cfg) {
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const cleanHost = (cfg.host || "localhost").trim().replace(/^wss?:\/\//i, "").replace(/\/+$/, "");
    let cleanPath = (cfg.path || "").trim();
    if (cleanPath && !cleanPath.startsWith("/")) {
      cleanPath = "/" + cleanPath;
    }
    return `${protocol}://${cleanHost}:${cfg.port}${cleanPath}`;
  }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2800);
  }

  function setConnectionUi(status, label) {
    state.connStatus = status;
    el.connPill.className = "conn-pill status-" + status;
    el.connText.textContent = label;
    if (status === "connected") {
      if (state.config.mode === "api") {
        el.statSource.textContent = state.serialState.connected
          ? `USB ${state.serialState.port} (API)`
          : "API Live";
      } else {
        el.statSource.textContent = "MQTT Live";
      }
    } else if (status === "sim") {
      el.statSource.textContent = "Simulasi Dummy";
    } else if (status === "connecting") {
      el.statSource.textContent = "Menghubungkan...";
    } else {
      el.statSource.textContent = "Terputus";
    }
  }

  function getApiBase() {
    return (state.config.apiBase || DEFAULT_API_BASE).trim().replace(/\/+$/, "");
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_KEY, theme);
    const isLight = theme === "light";
    el.themeIconSun.classList.toggle("hidden", isLight);
    el.themeIconMoon.classList.toggle("hidden", !isLight);
    drawAllCharts();
  }

  function syncConfigDisplay() {
    const c = state.config;
    const isApi = c.mode === "api";
    el.apiBar.classList.toggle("hidden", !isApi || state.simActive);
    if (isApi) {
      el.telePrimaryLbl.textContent = "Endpoint API";
      el.teleSecondaryLbl.textContent = "Port / Sumber";
      el.teleBroker.textContent = `${getApiBase()}/api/sensor`;
      el.teleTopic.textContent = state.serialState.connected
        ? `USB ${state.serialState.port}`
        : "API / USB Serial";
      el.btnCopyTopic.textContent = "Salin API URL";
    } else {
      el.telePrimaryLbl.textContent = "Broker";
      el.teleSecondaryLbl.textContent = "Topic MQTT";
      el.teleBroker.textContent = buildWsUrl(c);
      el.teleTopic.textContent = c.topic;
      el.btnCopyTopic.textContent = "Salin Topic";
    }
    el.calRangeText.textContent = `${c.adcDry}–${c.adcWet}`;
    el.kpiCalHint.textContent = `Kalibrasi: ${c.adcDry} (0%) → ${c.adcWet} (100%)`;
    el.tankDangerLine.style.bottom = `${clamp(c.thrHigh, 5, 98)}%`;
    el.tankDangerLabel.textContent = `Bahaya ${c.thrHigh}%`;
    el.tankMediumLine.style.bottom = `${clamp(c.thrMid, 2, 95)}%`;
    el.statLowMid.textContent = `${c.thrLow}% / ${c.thrMid}%`;
    el.statDanger.textContent = `${c.thrHigh}%`;
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function computePercent(adc) {
    const { adcDry, adcWet } = state.config;
    const span = adcWet - adcDry;
    if (span <= 0) return 0;
    return clamp(Math.round(((adc - adcDry) / span) * 1000) / 10, 0, 100);
  }

  function classifyStatus(pct) {
    const { thrLow, thrMid, thrHigh } = state.config;
    if (pct >= thrHigh) return "BAHAYA";
    if (pct >= thrMid) return "SEDANG";
    if (pct >= thrLow) return "RENDAH";
    return "KERING";
  }

  function statusMeta(status) {
    const s = String(status || "").toUpperCase();
    if (s.includes("BAHAYA") || s.includes("TINGGI") || s.includes("PENUH") || s.includes("BANJIR")) {
      return {
        label: "BAHAYA",
        badgeClass: "badge-high",
        tankClass: "level-high",
        desc: "Ketinggian air melewati ambang batas bahaya!",
        isAlert: true
      };
    }
    if (s.includes("SEDANG") || s.includes("WASPADA")) {
      return {
        label: "SEDANG",
        badgeClass: "badge-mid",
        tankClass: "level-mid",
        desc: "Permukaan air terpantau normal-menengah.",
        isAlert: false
      };
    }
    if (s.includes("RENDAH") || s.includes("BASAH") || s.includes("NORMAL")) {
      return {
        label: "RENDAH",
        badgeClass: "badge-low",
        tankClass: "level-low",
        desc: "Sensor mendeteksi sedikit air pada permukaan.",
        isAlert: false
      };
    }
    return {
      label: "KERING",
      badgeClass: "badge-dry",
      tankClass: "level-dry",
      desc: "Tidak ada air terdeteksi (sensor kering).",
      isAlert: false
    };
  }

  function formatTime(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString("id-ID", { hour12: false });
  }

  function playAlarmBeep() {
    if (!state.config.soundEnabled) return;
    const now = Date.now();
    if (now - state.lastAlarmBeepAt < 3500) return;
    state.lastAlarmBeepAt = now;

    try {
      if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, audioCtx.currentTime);
      gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.36);
    } catch (_) {
      // Browser may block autoplay audio before interaction
    }
  }

  function parsePayload(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return null;

    // Plain numeric payload
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const adc = clamp(Math.round(Number(trimmed)), 0, 4095);
      const pct = computePercent(adc);
      return {
        adc,
        pct,
        volt: Math.round((adc / 4095) * 3.3 * 100) / 100,
        status: classifyStatus(pct)
      };
    }

    // JSON payload
    try {
      const obj = JSON.parse(trimmed);
      if (typeof obj !== "object" || obj === null) return null;

      const rawAdc =
        obj.nilai_air ?? obj.water_level ?? obj.water ?? obj.adc ?? obj.value ?? obj.raw;
      if (rawAdc === undefined || Number.isNaN(Number(rawAdc))) return null;

      const adc = clamp(Math.round(Number(rawAdc)), 0, 4095);
      const pct =
        obj.persen !== undefined && !Number.isNaN(Number(obj.persen))
          ? clamp(Math.round(Number(obj.persen) * 10) / 10, 0, 100)
          : computePercent(adc);
      const volt =
        obj.tegangan !== undefined && !Number.isNaN(Number(obj.tegangan))
          ? Math.round(Number(obj.tegangan) * 100) / 100
          : Math.round((adc / 4095) * 3.3 * 100) / 100;
      const status = obj.status ? String(obj.status) : classifyStatus(pct);

      return { adc, pct, volt, status };
    } catch (_) {
      return null;
    }
  }

  function ingestReading(reading, source, rawString) {
    const ts = Date.now();
    const meta = statusMeta(reading.status);
    const point = {
      ts,
      adc: reading.adc,
      pct: reading.pct,
      volt: reading.volt,
      status: meta.label,
      isAlert: meta.isAlert,
      source
    };

    state.totalReadings += 1;
    el.lastRawPayload.textContent = rawString || JSON.stringify(reading);

    // Update KPI delta before replacing prevPercent
    if (state.prevPercent !== null) {
      const diff = Math.round((point.pct - state.prevPercent) * 10) / 10;
      el.kpiDelta.classList.remove("up", "down");
      if (diff > 0.2) {
        el.kpiDelta.textContent = `+${diff.toFixed(1)}%`;
        el.kpiDelta.classList.add("up");
      } else if (diff < -0.2) {
        el.kpiDelta.textContent = `${diff.toFixed(1)}%`;
        el.kpiDelta.classList.add("down");
      } else {
        el.kpiDelta.textContent = "Stabil";
      }
    }
    state.prevPercent = point.pct;

    // Alert state transitions
    const prevWasAlert = statusMeta(state.currentStatus).isAlert;
    state.currentStatus = meta.label;

    if (meta.isAlert) {
      if (!prevWasAlert) {
        state.alertCount += 1;
        state.alertDismissed = false;
      }
      if (!state.alertDismissed) {
        el.alertBanner.classList.remove("hidden");
        el.alertTitle.textContent = `Peringatan: Level Air ${point.pct.toFixed(1)}% (BAHAYA)`;
        el.alertDesc.textContent = `Nilai ADC ${point.adc} melewati batas bahaya ${state.config.thrHigh}%. Segera periksa sensor/wadah air.`;
      }
      playAlarmBeep();
    } else {
      el.alertBanner.classList.add("hidden");
      state.alertDismissed = false;
    }

    // Update Tank & KPIs
    const pctRounded = Math.round(point.pct);
    el.tankLiquid.style.height = `${point.pct}%`;
    el.tankVessel.className = "tank-vessel " + meta.tankClass;
    el.heroPercent.textContent = pctRounded;
    el.heroAdc.textContent = point.adc;

    el.tankStatusBadge.textContent = meta.label;
    el.tankStatusBadge.className = "status-badge " + meta.badgeClass;

    el.kpiAdc.textContent = point.adc;
    el.kpiAdcBar.style.width = `${clamp((point.adc / 4095) * 100, 0, 100)}%`;

    el.kpiPercent.textContent = point.pct.toFixed(1);
    el.kpiPctBar.style.width = `${point.pct}%`;

    el.kpiVoltage.textContent = point.volt.toFixed(2);
    el.kpiVoltBar.style.width = `${clamp((point.volt / 3.3) * 100, 0, 100)}%`;

    el.kpiStatusBadge.textContent = meta.label;
    el.kpiStatusBadge.className = "status-badge badge-lg " + meta.badgeClass;
    el.kpiStatusDesc.textContent = meta.desc;
    el.kpiAlertCount.textContent = `${state.alertCount} alert`;

    el.teleCount.textContent = String(state.totalReadings);
    el.teleLastTime.textContent = formatTime(ts);

    // Update stats
    state.currentAdc = point.adc;
    state.currentVolt = point.volt;
    if (state.statusCounts[point.status] !== undefined) {
      state.statusCounts[point.status] += 1;
    }

    const st = state.stats;
    st.count += 1;
    st.minAdc = Math.min(st.minAdc, point.adc);
    st.maxAdc = Math.max(st.maxAdc, point.adc);
    st.sumAdc += point.adc;
    st.minPct = Math.min(st.minPct, point.pct);
    st.maxPct = Math.max(st.maxPct, point.pct);
    st.sumPct += point.pct;

    el.statMinPct.textContent = st.minPct.toFixed(1);
    el.statMinAdc.textContent = st.minAdc;
    el.statMaxPct.textContent = st.maxPct.toFixed(1);
    el.statMaxAdc.textContent = st.maxAdc;
    el.statAvgPct.textContent = (st.sumPct / st.count).toFixed(1);
    el.statAvgAdc.textContent = Math.round(st.sumAdc / st.count);

    el.gaugeVoltChip.textContent = `${point.volt.toFixed(2)} V`;
    el.barTotalChip.textContent = `${st.count} data`;

    // History buffer
    if (!state.chartPaused) {
      state.history.push(point);
      if (state.history.length > MAX_HISTORY) {
        state.history.shift();
      }
      drawAllCharts();
    } else {
      drawAdcGauge();
      drawStatusBarChart();
      drawStatusDonutChart();
    }

    // Log table
    state.logs.unshift(point);
    if (state.logs.length > MAX_LOGS) {
      state.logs.pop();
    }
    renderLogs();
  }

  function renderLogs() {
    const filtered =
      state.logFilter === "alert"
        ? state.logs.filter((row) => row.isAlert)
        : state.logs;

    if (filtered.length === 0) {
      el.logBody.innerHTML =
        `<tr class="empty-row"><td colspan="6">${
          state.logFilter === "alert"
            ? "Belum ada peringatan bahaya tercatat."
            : "Belum ada riwayat pembacaan."
        }</td></tr>`;
      return;
    }

    const html = filtered
      .slice(0, 60)
      .map((row) => {
        const meta = statusMeta(row.status);
        const srcCls =
          row.source === "MQTT" ? "mqtt" : row.source === "SIMULASI" ? "sim" : "api";
        return `
          <tr>
            <td class="mono">${formatTime(row.ts)}</td>
            <td class="mono">${row.adc}</td>
            <td class="mono">${row.pct.toFixed(1)}%</td>
            <td class="mono">${row.volt.toFixed(2)} V</td>
            <td><span class="status-badge ${meta.badgeClass}">${meta.label}</span></td>
            <td><span class="src-pill ${srcCls}">${row.source}</span></td>
          </tr>
        `;
      })
      .join("");

    el.logBody.innerHTML = html;
  }

  // ================= REALTIME CANVAS CHART =================
  function getVisibleHistory() {
    if (state.chartWindowSec === 0 || state.history.length === 0) {
      return state.history;
    }
    const cutoff = state.history[state.history.length - 1].ts - state.chartWindowSec * 1000;
    return state.history.filter((p) => p.ts >= cutoff);
  }

  function drawChart() {
    const canvas = el.levelChart;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const data = getVisibleHistory();
    el.chartEmpty.classList.toggle("hidden", data.length > 0);

    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    const gridColor = isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(148, 163, 184, 0.12)";
    const labelColor = isLight ? "#64748b" : "#8093af";
    const lineColor = isLight ? "#0284c7" : "#38bdf8";

    const pad = { top: 14, right: 16, bottom: 28, left: 42 };
    const plotW = rect.width - pad.left - pad.right;
    const plotH = rect.height - pad.top - pad.bottom;

    // Horizontal grid & Y labels
    ctx.font = '11px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let pct = 0; pct <= 100; pct += 25) {
      const y = pad.top + plotH - (pct / 100) * plotH;
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();

      ctx.fillStyle = labelColor;
      ctx.fillText(`${pct}%`, pad.left - 8, y);
    }

    // Danger threshold dashed line
    const dangerY = pad.top + plotH - (clamp(state.config.thrHigh, 0, 100) / 100) * plotH;
    ctx.save();
    ctx.strokeStyle = "rgba(239, 68, 68, 0.72)";
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(pad.left, dangerY);
    ctx.lineTo(pad.left + plotW, dangerY);
    ctx.stroke();
    ctx.restore();

    if (data.length === 0) return;

    const minTs = data[0].ts;
    const maxTs = data.length > 1 ? data[data.length - 1].ts : minTs + 1000;
    const timeSpan = Math.max(1000, maxTs - minTs);

    const getX = (p) =>
      data.length === 1
        ? pad.left + plotW / 2
        : pad.left + ((p.ts - minTs) / timeSpan) * plotW;
    const getY = (p) => pad.top + plotH - (clamp(p.pct, 0, 100) / 100) * plotH;

    // X-axis time labels
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = labelColor;
    const tickCount = Math.min(5, Math.max(2, Math.floor(plotW / 120)));
    for (let i = 0; i < tickCount; i++) {
      const ratio = i / (tickCount - 1);
      const t = minTs + ratio * timeSpan;
      const x = pad.left + ratio * plotW;
      ctx.fillText(formatTime(t), x, pad.top + plotH + 8);
    }

    // Area gradient
    const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
    grad.addColorStop(0, isLight ? "rgba(2, 132, 199, 0.28)" : "rgba(56, 189, 248, 0.3)");
    grad.addColorStop(1, "rgba(56, 189, 248, 0.0)");

    if (data.length > 1) {
      ctx.beginPath();
      ctx.moveTo(getX(data[0]), pad.top + plotH);
      data.forEach((p) => ctx.lineTo(getX(p), getY(p)));
      ctx.lineTo(getX(data[data.length - 1]), pad.top + plotH);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Main line
      ctx.beginPath();
      data.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(getX(p), getY(p));
        else ctx.lineTo(getX(p), getY(p));
      });
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 2.4;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke();
    }

    // Latest point dot
    const last = data[data.length - 1];
    ctx.beginPath();
    ctx.arc(getX(last), getY(last), 4.5, 0, Math.PI * 2);
    ctx.fillStyle = last.isAlert ? "#ef4444" : lineColor;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = isLight ? "#fff" : "#0f182a";
    ctx.stroke();

    // Hover crosshair
    if (state.hoverPoint) {
      const hp = state.hoverPoint;
      const hx = getX(hp);
      const hy = getY(hp);
      ctx.save();
      ctx.strokeStyle = isLight ? "rgba(15,23,42,0.22)" : "rgba(226,232,240,0.28)";
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = hp.isAlert ? "#ef4444" : lineColor;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
  }

  function handleChartPointer(event) {
    const data = getVisibleHistory();
    if (data.length === 0) return;

    const rect = el.levelChart.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const padLeft = 42;
    const plotW = rect.width - padLeft - 16;
    const minTs = data[0].ts;
    const maxTs = data.length > 1 ? data[data.length - 1].ts : minTs + 1000;
    const ratio = clamp((mx - padLeft) / plotW, 0, 1);
    const targetTs = minTs + ratio * (maxTs - minTs);

    let closest = data[0];
    let bestDist = Infinity;
    for (const p of data) {
      const d = Math.abs(p.ts - targetTs);
      if (d < bestDist) {
        bestDist = d;
        closest = p;
      }
    }

    state.hoverPoint = closest;
    el.chartTooltip.classList.remove("hidden");
    el.chartTooltip.innerHTML = `
      <div><strong>${formatTime(closest.ts)}</strong> &bull; ${closest.status}</div>
      <div class="mono">Level: ${closest.pct.toFixed(1)}% &bull; ADC: ${closest.adc}</div>
      <div class="mono">Tegangan: ${closest.volt.toFixed(2)} V &bull; ${closest.source}</div>
    `;

    const tipX = Math.min(rect.width - 195, Math.max(8, mx + 12));
    el.chartTooltip.style.left = `${tipX}px`;
    el.chartTooltip.style.top = "12px";
    drawChart();
  }

  // ================= EXTRA DIAGRAMS =================
  function prepareCanvas(canvas) {
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return null;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    return { ctx, w: rect.width, h: rect.height };
  }

  function themeColors() {
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    return {
      isLight,
      grid: isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(148, 163, 184, 0.13)",
      label: isLight ? "#64748b" : "#8093af",
      text: isLight ? "#0f172a" : "#e8eef8",
      track: isLight ? "rgba(15, 23, 42, 0.1)" : "rgba(148, 163, 184, 0.16)",
      dry: "#94a3b8",
      low: "#38bdf8",
      mid: "#10b981",
      high: "#ef4444",
      volt: "#a78bfa"
    };
  }

  function drawAdcGauge() {
    const c = prepareCanvas(el.adcGaugeChart);
    if (!c) return;
    const { ctx, w, h } = c;
    const col = themeColors();

    const cx = w / 2;
    const cy = h * 0.78;
    const radius = Math.min(w * 0.39, h * 0.62);
    const startAngle = Math.PI;
    const endAngle = Math.PI * 2;
    const arcSpan = Math.PI;

    // Background colored zone band
    const zoneStops = [
      { to: state.config.thrLow / 100, color: col.dry },
      { to: state.config.thrMid / 100, color: col.low },
      { to: state.config.thrHigh / 100, color: col.mid },
      { to: 1, color: col.high }
    ];

    let prev = 0;
    ctx.lineCap = "butt";
    for (const z of zoneStops) {
      const a0 = startAngle + prev * arcSpan;
      const a1 = startAngle + Math.min(1, z.to) * arcSpan;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, a0, a1);
      ctx.strokeStyle = z.color;
      ctx.globalAlpha = 0.24;
      ctx.lineWidth = 20;
      ctx.stroke();
      prev = z.to;
    }
    ctx.globalAlpha = 1;

    // Active value arc
    const adcVal = state.currentAdc;
    const ratio = adcVal === null ? 0 : clamp(adcVal / 4095, 0, 1);
    const meta = statusMeta(state.currentStatus);
    const activeColor =
      meta.label === "BAHAYA" ? col.high :
      meta.label === "SEDANG" ? col.mid :
      meta.label === "RENDAH" ? col.low : col.dry;

    if (adcVal !== null) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, startAngle, startAngle + ratio * arcSpan);
      ctx.strokeStyle = activeColor;
      ctx.lineWidth = 14;
      ctx.lineCap = "round";
      ctx.stroke();
    }

    // Needle
    const needleAngle = startAngle + ratio * arcSpan;
    const nx = cx + Math.cos(needleAngle) * (radius - 6);
    const ny = cy + Math.sin(needleAngle) * (radius - 6);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(nx, ny);
    ctx.strokeStyle = col.text;
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.fillStyle = activeColor;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = col.isLight ? "#fff" : "#0f182a";
    ctx.stroke();

    // Scale labels
    ctx.font = '11px "Cascadia Code", Consolas, monospace';
    ctx.fillStyle = col.label;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText("0", cx - radius, cy + 12);
    ctx.fillText("2048", cx, cy - radius - 26);
    ctx.fillText("4095", cx + radius, cy + 12);

    // Center readout
    ctx.textBaseline = "middle";
    ctx.fillStyle = col.text;
    ctx.font = '700 28px "Cascadia Code", Consolas, monospace';
    ctx.fillText(adcVal === null ? "--" : String(adcVal), cx, cy - radius * 0.34);

    ctx.fillStyle = col.label;
    ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(adcVal === null ? "Menunggu data" : `ADC (${(ratio * 100).toFixed(0)}% skala penuh)`, cx, cy - radius * 0.14);
  }

  function drawDualChart() {
    const c = prepareCanvas(el.dualChart);
    if (!c) return;
    const { ctx, w, h } = c;
    const col = themeColors();

    const data = getVisibleHistory();
    el.dualEmpty.classList.toggle("hidden", data.length > 0);

    const pad = { top: 14, right: 38, bottom: 26, left: 42 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    ctx.font = '10.5px "Segoe UI", system-ui, sans-serif';
    for (let i = 0; i <= 4; i++) {
      const ratio = i / 4;
      const y = pad.top + plotH - ratio * plotH;
      ctx.strokeStyle = col.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();

      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = col.label;
      ctx.fillText(String(Math.round(ratio * 4095)), pad.left - 6, y);

      ctx.textAlign = "left";
      ctx.fillStyle = col.volt;
      ctx.fillText(`${(ratio * 3.3).toFixed(1)}V`, pad.left + plotW + 6, y);
    }

    if (data.length === 0) return;

    const minTs = data[0].ts;
    const maxTs = data.length > 1 ? data[data.length - 1].ts : minTs + 1000;
    const span = Math.max(1000, maxTs - minTs);
    const getX = (p) =>
      data.length === 1 ? pad.left + plotW / 2 : pad.left + ((p.ts - minTs) / span) * plotW;
    const getYAdc = (p) => pad.top + plotH - clamp(p.adc / 4095, 0, 1) * plotH;
    const getYVolt = (p) => pad.top + plotH - clamp(p.volt / 3.3, 0, 1) * plotH;

    // X ticks
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = col.label;
    ctx.fillText(formatTime(minTs), pad.left + 16, pad.top + plotH + 8);
    ctx.fillText(formatTime(maxTs), pad.left + plotW - 16, pad.top + plotH + 8);

    if (data.length > 1) {
      // ADC series
      ctx.beginPath();
      data.forEach((p, idx) => (idx === 0 ? ctx.moveTo(getX(p), getYAdc(p)) : ctx.lineTo(getX(p), getYAdc(p))));
      ctx.strokeStyle = col.low;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Voltage series (dashed subtle offset for clear readability)
      ctx.save();
      ctx.beginPath();
      data.forEach((p, idx) => (idx === 0 ? ctx.moveTo(getX(p), getYVolt(p)) : ctx.lineTo(getX(p), getYVolt(p))));
      ctx.strokeStyle = col.volt;
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.9;
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(getX(data[0]), getYAdc(data[0]), 4, 0, Math.PI * 2);
      ctx.fillStyle = col.low;
      ctx.fill();
    }

    if (state.dualHoverPoint) {
      const hp = state.dualHoverPoint;
      const hx = getX(hp);
      ctx.save();
      ctx.strokeStyle = col.label;
      ctx.globalAlpha = 0.35;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(hx, getYAdc(hp), 4.5, 0, Math.PI * 2);
      ctx.fillStyle = col.low;
      ctx.fill();
    }
  }

  function handleDualPointer(event) {
    const data = getVisibleHistory();
    if (data.length === 0) return;

    const rect = el.dualChart.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const padLeft = 42;
    const plotW = rect.width - padLeft - 38;
    const minTs = data[0].ts;
    const maxTs = data.length > 1 ? data[data.length - 1].ts : minTs + 1000;
    const ratio = clamp((mx - padLeft) / plotW, 0, 1);
    const targetTs = minTs + ratio * (maxTs - minTs);

    let closest = data[0];
    let bestDist = Infinity;
    for (const p of data) {
      const d = Math.abs(p.ts - targetTs);
      if (d < bestDist) {
        bestDist = d;
        closest = p;
      }
    }

    state.dualHoverPoint = closest;
    el.dualTooltip.classList.remove("hidden");
    el.dualTooltip.innerHTML = `
      <div><strong>${formatTime(closest.ts)}</strong></div>
      <div class="mono">ADC: ${closest.adc}</div>
      <div class="mono">Tegangan: ${closest.volt.toFixed(2)} V</div>
    `;
    const tipX = Math.min(rect.width - 150, Math.max(8, mx + 12));
    el.dualTooltip.style.left = `${tipX}px`;
    el.dualTooltip.style.top = "10px";
    drawDualChart();
  }

  function drawStatusBarChart() {
    const c = prepareCanvas(el.statusBarChart);
    if (!c) return;
    const { ctx, w, h } = c;
    const col = themeColors();

    const items = [
      { key: "KERING", label: "Kering", value: state.statusCounts.KERING, color: col.dry },
      { key: "RENDAH", label: "Rendah", value: state.statusCounts.RENDAH, color: col.low },
      { key: "SEDANG", label: "Sedang", value: state.statusCounts.SEDANG, color: col.mid },
      { key: "BAHAYA", label: "Bahaya", value: state.statusCounts.BAHAYA, color: col.high }
    ];

    const total = items.reduce((acc, it) => acc + it.value, 0);
    el.barEmpty.classList.toggle("hidden", total > 0);
    if (total === 0) return;

    const maxVal = Math.max(1, ...items.map((it) => it.value));
    const pad = { top: 24, right: 16, bottom: 30, left: 36 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    // Grid lines
    ctx.font = '10.5px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let i = 0; i <= 2; i++) {
      const y = pad.top + plotH - (i / 2) * plotH;
      ctx.strokeStyle = col.grid;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillStyle = col.label;
      ctx.fillText(String(Math.round((i / 2) * maxVal)), pad.left - 7, y);
    }

    const slotW = plotW / items.length;
    const barW = Math.min(58, slotW * 0.56);

    items.forEach((it, idx) => {
      const barH = (it.value / maxVal) * plotH;
      const x = pad.left + idx * slotW + (slotW - barW) / 2;
      const y = pad.top + plotH - barH;

      // Track bar
      ctx.fillStyle = col.track;
      roundRect(ctx, x, pad.top, barW, plotH, 8);
      ctx.fill();

      // Value bar
      if (barH > 0) {
        ctx.fillStyle = it.color;
        roundRect(ctx, x, y, barW, Math.max(4, barH), 8);
        ctx.fill();
      }

      // Count above bar
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillStyle = col.text;
      ctx.font = '700 11.5px "Cascadia Code", Consolas, monospace';
      ctx.fillText(String(it.value), x + barW / 2, Math.max(14, y - 4));

      // Label below axis
      ctx.textBaseline = "top";
      ctx.fillStyle = col.label;
      ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(it.label, x + barW / 2, pad.top + plotH + 9);
    });
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function drawStatusDonutChart() {
    const c = prepareCanvas(el.statusDonutChart);
    if (!c) return;
    const { ctx, w, h } = c;
    const col = themeColors();

    const cx = w / 2;
    const cy = h / 2;
    const radius = Math.min(w, h) * 0.39;
    const lineW = 24;

    const counts = state.statusCounts;
    const total = counts.KERING + counts.RENDAH + counts.SEDANG + counts.BAHAYA;

    const pct = (n) => (total === 0 ? 0 : Math.round((n / total) * 100));
    el.pctDry.textContent = `${pct(counts.KERING)}%`;
    el.pctLow.textContent = `${pct(counts.RENDAH)}%`;
    el.pctMid.textContent = `${pct(counts.SEDANG)}%`;
    el.pctHigh.textContent = `${pct(counts.BAHAYA)}%`;

    if (total === 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = col.track;
      ctx.lineWidth = lineW;
      ctx.stroke();
    } else {
      const slices = [
        { val: counts.KERING, color: col.dry },
        { val: counts.RENDAH, color: col.low },
        { val: counts.SEDANG, color: col.mid },
        { val: counts.BAHAYA, color: col.high }
      ];
      let angle = -Math.PI / 2;
      for (const s of slices) {
        if (s.val <= 0) continue;
        const sweep = (s.val / total) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, angle, angle + sweep);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = lineW;
        ctx.lineCap = "butt";
        ctx.stroke();
        angle += sweep;
      }
    }

    // Center text
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = col.text;
    ctx.font = '800 24px "Cascadia Code", Consolas, monospace';
    ctx.fillText(String(total), cx, cy - 8);

    ctx.fillStyle = col.label;
    ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
    ctx.fillText("Total Data", cx, cy + 14);
  }

  function drawAllCharts() {
    drawChart();
    drawAdcGauge();
    drawDualChart();
    drawStatusBarChart();
    drawStatusDonutChart();
  }

  // ================= API & USB SERIAL CONNECTION =================
  function disconnectApi() {
    if (state.sseSource) {
      state.sseSource.close();
      state.sseSource = null;
    }
  }

  function updateSerialBar(serial) {
    state.serialState = serial || { connected: false, connecting: false, port: null, error: null };
    if (state.config.mode !== "api") return;

    if (state.serialState.connected) {
      el.btnUsbConnect.textContent = "Putus USB";
      el.btnUsbConnect.classList.remove("btn-primary");
      el.btnUsbConnect.classList.add("btn-danger-ghost");
      el.apiBarHint.innerHTML = `Terhubung ke <strong>${state.serialState.port}</strong> (${state.serialState.baud || state.config.baud} baud) — membaca data sensor langsung tanpa WiFi.`;
      setConnectionUi("connected", `USB ${state.serialState.port} • API`);
    } else if (state.serialState.connecting) {
      el.btnUsbConnect.textContent = "Membuka...";
      el.apiBarHint.textContent = `Membuka koneksi USB ke ${state.serialState.port}...`;
      setConnectionUi("connecting", "Membuka USB...");
    } else {
      el.btnUsbConnect.textContent = "Hubungkan USB";
      el.btnUsbConnect.classList.add("btn-primary");
      el.btnUsbConnect.classList.remove("btn-danger-ghost");
      if (state.serialState.error) {
        el.apiBarHint.innerHTML = `<span class="danger-text">${state.serialState.error}</span>`;
        setConnectionUi("error", "Port USB Sibuk/Error");
      } else {
        el.apiBarHint.innerHTML = `Tutup Serial Monitor Arduino IDE lalu klik <strong>Hubungkan USB</strong> (atau kirim data via <span class="mono">POST /api/sensor</span>).`;
        if (state.sseSource && state.sseSource.readyState === EventSource.OPEN) {
          setConnectionUi("connected", "API Siap");
        }
      }
    }
    syncConfigDisplay();
  }

  async function refreshSerialPorts() {
    try {
      const res = await fetch(`${getApiBase()}/api/ports`);
      const json = await res.json();
      const ports = json.ports || [];
      const currentVal = el.usbPortSelect.value;

      if (ports.length === 0) {
        el.usbPortSelect.innerHTML = `<option value="">Tidak ada port COM terdeteksi</option>`;
        return;
      }

      el.usbPortSelect.innerHTML = ports
        .map((p) => `<option value="${p.port}">${p.label || p.port}</option>`)
        .join("");

      const preferred =
        (json.serial && json.serial.port) ||
        currentVal ||
        (ports.find((p) => /ch340|cp210|usb|serial|esp/i.test(p.label || "")) || ports[0]).port;
      el.usbPortSelect.value = preferred;

      if (json.serial) updateSerialBar(json.serial);
    } catch (_) {
      el.usbPortSelect.innerHTML = `<option value="">Server API belum berjalan</option>`;
    }
  }

  async function syncServerCalibration() {
    try {
      await fetch(`${getApiBase()}/api/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adcDry: state.config.adcDry,
          adcWet: state.config.adcWet,
          thrLow: state.config.thrLow,
          thrMid: state.config.thrMid,
          thrHigh: state.config.thrHigh
        })
      });
    } catch (_) {
      // ignore when server not reachable
    }
  }

  async function toggleUsbSerial() {
    if (state.serialState.connected) {
      try {
        const res = await fetch(`${getApiBase()}/api/serial/disconnect`, { method: "POST" });
        const json = await res.json();
        updateSerialBar(json.serial);
        showToast("Koneksi USB diputus.");
      } catch (_) {
        showToast("Gagal memutus USB (cek server.js).");
      }
      return;
    }

    const port = el.usbPortSelect.value;
    if (!port) {
      showToast("Pilih port COM terlebih dahulu (klik Refresh).");
      return;
    }

    try {
      const res = await fetch(`${getApiBase()}/api/serial/connect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          port,
          baud: state.config.baud || 115200,
          adcDry: state.config.adcDry,
          adcWet: state.config.adcWet,
          thrLow: state.config.thrLow,
          thrMid: state.config.thrMid,
          thrHigh: state.config.thrHigh
        })
      });
      const json = await res.json();
      if (!json.ok) {
        showToast(json.error || "Gagal membuka port USB.");
        return;
      }
      updateSerialBar(json.state);
      showToast(`Menghubungkan ke ${port}...`);
    } catch (_) {
      showToast("Server API tidak terjangkau. Jalankan start-dashboard.bat.");
    }
  }

  async function connectApi() {
    stopSimulation(true);
    disconnectMqtt();
    disconnectApi();

    syncConfigDisplay();
    setConnectionUi("connecting", "Menghubungkan API...");

    const base = getApiBase();
    try {
      const histRes = await fetch(`${base}/api/history`);
      if (histRes.ok) {
        const histJson = await histRes.json();
        if (Array.isArray(histJson.data) && histJson.data.length > 0 && state.totalReadings === 0) {
          for (const item of histJson.data.slice(-60)) {
            ingestReading(
              { adc: item.adc, pct: item.pct, volt: item.volt, status: item.status },
              item.source || "API",
              item.raw || ""
            );
          }
        }
      }
    } catch (_) {
      // handled by EventSource error below
    }

    const es = new EventSource(`${base}/api/stream`);
    state.sseSource = es;

    es.addEventListener("open", () => {
      if (state.serialState.connected) {
        setConnectionUi("connected", `USB ${state.serialState.port} • API`);
      } else {
        setConnectionUi("connected", "API Siap");
      }
    });

    es.addEventListener("serial", (evt) => {
      try {
        updateSerialBar(JSON.parse(evt.data));
      } catch (_) {
        // ignore
      }
    });

    es.addEventListener("reading", (evt) => {
      try {
        const item = JSON.parse(evt.data);
        ingestReading(
          { adc: item.adc, pct: item.pct, volt: item.volt, status: item.status },
          item.source || "API",
          item.raw || evt.data
        );
      } catch (_) {
        // ignore
      }
    });

    es.addEventListener("error", () => {
      if (!state.simActive && state.config.mode === "api") {
        setConnectionUi("error", "API Offline");
      }
    });

    refreshSerialPorts();
    syncServerCalibration();
  }

  function connectActiveMode() {
    if (state.config.mode === "api") {
      connectApi();
    } else {
      disconnectApi();
      connectMqtt();
    }
  }

  // ================= MQTT CONNECTION =================
  function disconnectMqtt() {
    clearTimeout(state.reconnectTimer);
    if (state.mqttClient) {
      state.mqttClient.disconnect();
      state.mqttClient = null;
    }
  }

  function connectMqtt() {
    stopSimulation(true);
    disconnectMqtt();

    const url = buildWsUrl(state.config);
    syncConfigDisplay();
    setConnectionUi("connecting", "Menghubungkan...");

    const client = new MiniMqttWsClient({
      url,
      username: state.config.username,
      password: state.config.password,
      onConnect: () => {
        setConnectionUi("connected", "MQTT Terhubung");
        client.subscribe(state.config.topic);
        showToast(`Terhubung ke ${url} (${state.config.topic})`);
      },
      onMessage: (_topic, payload) => {
        const parsed = parsePayload(payload);
        if (parsed) {
          ingestReading(parsed, "MQTT", payload);
        } else {
          el.lastRawPayload.textContent = "Format tidak dikenali: " + payload;
        }
      },
      onError: (err) => {
        setConnectionUi("error", "Gagal Koneksi");
        showToast(err.message);
      },
      onClose: ({ manual }) => {
        if (manual || state.simActive) return;
        setConnectionUi("disconnected", "Terputus");
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = setTimeout(() => {
          if (!state.simActive && state.config.autoConnect) {
            connectMqtt();
          }
        }, 6000);
      }
    });

    state.mqttClient = client;
    client.connect();
  }

  // ================= SIMULATION MODE =================
  function stepSimulation() {
    let targetPct;
    if (state.simAuto) {
      state.simPhase += 0.28;
      // Smooth wave oscillating between 10% and 92% to test all status zones
      const base = 51 + Math.sin(state.simPhase) * 38;
      const noise = (Math.random() - 0.5) * 4;
      targetPct = clamp(Math.round((base + noise) * 10) / 10, 0, 100);
      el.simManualSlider.value = String(Math.round(targetPct));
      el.simManualVal.textContent = `${Math.round(targetPct)}%`;
    } else {
      const noise = (Math.random() - 0.5) * 1.4;
      targetPct = clamp(Math.round((state.simManualPct + noise) * 10) / 10, 0, 100);
    }

    const { adcDry, adcWet } = state.config;
    const adc = clamp(Math.round(adcDry + (targetPct / 100) * (adcWet - adcDry)), 0, 4095);
    const volt = Math.round((adc / 4095) * 3.3 * 100) / 100;
    const status = classifyStatus(targetPct);
    const payload = JSON.stringify({ nilai_air: adc, persen: targetPct, tegangan: volt, status });

    ingestReading({ adc, pct: targetPct, volt, status }, "SIMULASI", payload);
  }

  function startSimulation() {
    disconnectMqtt();
    disconnectApi();
    state.simActive = true;
    el.btnSimToggle.classList.add("active");
    el.btnSimLabel.textContent = "Hentikan";
    el.simBar.classList.remove("hidden");
    el.apiBar.classList.add("hidden");
    setConnectionUi("sim", "Mode Simulasi");
    stepSimulation();
    clearInterval(state.simTimer);
    state.simTimer = setInterval(stepSimulation, 1000);
    showToast("Mode simulasi aktif.");
  }

  function stopSimulation(silent) {
    if (!state.simActive) return;
    state.simActive = false;
    clearInterval(state.simTimer);
    state.simTimer = null;
    el.btnSimToggle.classList.remove("active");
    el.btnSimLabel.textContent = "Simulasi";
    el.simBar.classList.add("hidden");
    syncConfigDisplay();
    if (!silent) {
      setConnectionUi("disconnected", "Terputus");
      showToast("Mode simulasi dihentikan.");
    }
  }

  // ================= MODAL & ACTIONS =================
  function syncModalModeFields() {
    const isApi = el.cfgMode.value === "api";
    el.apiFields.classList.toggle("hidden", !isApi);
    el.mqttFields.classList.toggle("hidden", isApi);
  }

  function openSettings() {
    const c = state.config;
    el.cfgMode.value = c.mode || "api";
    el.cfgApiBase.value = c.apiBase || DEFAULT_API_BASE;
    el.cfgBaud.value = c.baud || 115200;
    el.cfgHost.value = c.host;
    el.cfgPort.value = c.port;
    el.cfgPath.value = c.path;
    el.cfgTopic.value = c.topic;
    el.cfgUser.value = c.username;
    el.cfgPass.value = c.password;
    el.cfgAdcDry.value = c.adcDry;
    el.cfgAdcWet.value = c.adcWet;
    el.cfgThrLow.value = c.thrLow;
    el.cfgThrMid.value = c.thrMid;
    el.cfgThrHigh.value = c.thrHigh;
    el.cfgSound.checked = Boolean(c.soundEnabled);
    el.cfgAutoConnect.checked = Boolean(c.autoConnect);
    el.cfgError.classList.add("hidden");
    syncModalModeFields();
    el.settingsModal.classList.remove("hidden");
  }

  function closeSettings() {
    el.settingsModal.classList.add("hidden");
  }

  function exportCsv() {
    if (state.logs.length === 0) {
      showToast("Belum ada data log untuk diekspor.");
      return;
    }
    const header = "timestamp,adc,persen,tegangan,status,sumber\n";
    const rows = [...state.logs]
      .reverse()
      .map((r) => `${new Date(r.ts).toISOString()},${r.adc},${r.pct.toFixed(1)},${r.volt.toFixed(2)},${r.status},${r.source}`)
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `log-sensor-air-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("CSV berhasil diunduh.");
  }

  function bindEvents() {
    el.btnSimToggle.addEventListener("click", () => {
      if (state.simActive) stopSimulation(false);
      else startSimulation();
    });

    el.simAutoCheck.addEventListener("change", () => {
      state.simAuto = el.simAutoCheck.checked;
    });

    el.simManualSlider.addEventListener("input", () => {
      state.simManualPct = Number(el.simManualSlider.value);
      el.simManualVal.textContent = `${state.simManualPct}%`;
      if (state.simAuto) {
        state.simAuto = false;
        el.simAutoCheck.checked = false;
      }
      if (state.simActive) stepSimulation();
    });

    el.btnSettings.addEventListener("click", openSettings);
    el.btnCloseModal.addEventListener("click", closeSettings);
    el.btnCancelModal.addEventListener("click", closeSettings);
    el.settingsModal.addEventListener("click", (e) => {
      if (e.target === el.settingsModal) closeSettings();
    });

    el.btnRefreshPorts.addEventListener("click", refreshSerialPorts);
    el.btnUsbConnect.addEventListener("click", toggleUsbSerial);
    el.cfgMode.addEventListener("change", syncModalModeFields);

    el.btnDisconnect.addEventListener("click", () => {
      stopSimulation(true);
      disconnectMqtt();
      disconnectApi();
      setConnectionUi("disconnected", "Terputus");
      closeSettings();
      showToast("Koneksi diputus.");
    });

    el.btnResetCfg.addEventListener("click", () => {
      state.config = { ...DEFAULT_CONFIG };
      saveConfig();
      syncConfigDisplay();
      openSettings();
      showToast("Pengaturan dikembalikan ke default.");
    });

    el.settingsForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const adcDry = Number(el.cfgAdcDry.value);
      const adcWet = Number(el.cfgAdcWet.value);
      const thrLow = Number(el.cfgThrLow.value);
      const thrMid = Number(el.cfgThrMid.value);
      const thrHigh = Number(el.cfgThrHigh.value);

      if (adcWet <= adcDry) {
        el.cfgError.textContent = "ADC Penuh harus lebih besar dari ADC Kering.";
        el.cfgError.classList.remove("hidden");
        return;
      }
      if (!(thrLow < thrMid && thrMid < thrHigh)) {
        el.cfgError.textContent = "Urutan ambang batas harus: Rendah < Sedang < Bahaya.";
        el.cfgError.classList.remove("hidden");
        return;
      }

      state.config = {
        mode: el.cfgMode.value === "mqtt" ? "mqtt" : "api",
        apiBase: el.cfgApiBase.value.trim() || DEFAULT_API_BASE,
        baud: Number(el.cfgBaud.value) || 115200,
        host: el.cfgHost.value.trim() || "localhost",
        port: Number(el.cfgPort.value) || 9001,
        path: el.cfgPath.value.trim(),
        topic: el.cfgTopic.value.trim() || "praktikum/iot/air",
        username: el.cfgUser.value.trim(),
        password: el.cfgPass.value,
        adcDry,
        adcWet,
        thrLow,
        thrMid,
        thrHigh,
        soundEnabled: el.cfgSound.checked,
        autoConnect: el.cfgAutoConnect.checked
      };

      saveConfig();
      syncConfigDisplay();
      drawAllCharts();
      closeSettings();
      connectActiveMode();
    });

    el.btnQuickApi.addEventListener("click", () => {
      state.config.mode = "api";
      saveConfig();
      connectActiveMode();
    });

    el.btnQuickMqtt.addEventListener("click", () => {
      state.config.mode = "mqtt";
      saveConfig();
      connectActiveMode();
    });

    el.btnExport.addEventListener("click", exportCsv);

    el.btnTheme.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "dark";
      applyTheme(current === "dark" ? "light" : "dark");
    });

    el.btnDismissAlert.addEventListener("click", () => {
      state.alertDismissed = true;
      el.alertBanner.classList.add("hidden");
    });

    document.querySelectorAll("[data-window]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-window]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.chartWindowSec = Number(btn.dataset.window);
        drawChart();
        drawDualChart();
      });
    });

    el.btnPauseChart.addEventListener("click", () => {
      state.chartPaused = !state.chartPaused;
      el.btnPauseChart.textContent = state.chartPaused ? "Lanjut" : "Jeda";
    });

    el.btnClearChart.addEventListener("click", () => {
      state.history = [];
      state.hoverPoint = null;
      state.dualHoverPoint = null;
      state.statusCounts = { KERING: 0, RENDAH: 0, SEDANG: 0, BAHAYA: 0 };
      state.stats = {
        minAdc: Infinity,
        maxAdc: -Infinity,
        sumAdc: 0,
        minPct: Infinity,
        maxPct: -Infinity,
        sumPct: 0,
        count: 0
      };
      el.statMinPct.textContent = "--";
      el.statMinAdc.textContent = "--";
      el.statMaxPct.textContent = "--";
      el.statMaxAdc.textContent = "--";
      el.statAvgPct.textContent = "--";
      el.statAvgAdc.textContent = "--";
      el.barTotalChip.textContent = "0 data";
      el.chartTooltip.classList.add("hidden");
      el.dualTooltip.classList.add("hidden");
      drawAllCharts();
    });

    document.querySelectorAll("[data-log-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-log-filter]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.logFilter = btn.dataset.logFilter;
        renderLogs();
      });
    });

    el.btnClearLog.addEventListener("click", () => {
      state.logs = [];
      state.alertCount = 0;
      el.kpiAlertCount.textContent = "0 alert";
      renderLogs();
    });

    el.btnCopyTopic.addEventListener("click", async () => {
      const text = state.config.mode === "api" ? `${getApiBase()}/api/sensor` : state.config.topic;
      const label = state.config.mode === "api" ? "API URL" : "Topic";
      try {
        await navigator.clipboard.writeText(text);
        showToast(`${label} disalin: ${text}`);
      } catch (_) {
        showToast(`${label}: ${text}`);
      }
    });

    el.levelChart.addEventListener("mousemove", handleChartPointer);
    el.levelChart.addEventListener("mouseleave", () => {
      state.hoverPoint = null;
      el.chartTooltip.classList.add("hidden");
      drawChart();
    });

    el.dualChart.addEventListener("mousemove", handleDualPointer);
    el.dualChart.addEventListener("mouseleave", () => {
      state.dualHoverPoint = null;
      el.dualTooltip.classList.add("hidden");
      drawDualChart();
    });

    window.addEventListener("resize", drawAllCharts);
  }

  // ================= INIT =================
  const savedTheme = localStorage.getItem(THEME_KEY) || "dark";
  applyTheme(savedTheme);
  syncConfigDisplay();
  bindEvents();
  drawAllCharts();

  if (state.config.autoConnect) {
    connectActiveMode();
  } else {
    setConnectionUi("disconnected", "Terputus");
    if (state.config.mode === "api") refreshSerialPorts();
  }
})();
