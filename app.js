/* ==========================================
   iMobility — Plataforma de Monitoramento OCPP 1.6 — Application Logic
   ========================================== */

// ===================== AUTOCHECK =====================
async function acLoadFiles() {
  const sel = document.getElementById('ac-file-select');
  try {
    const r = await fetch('/api/v1/autocheck/files');
    const files = await r.json();
    sel.innerHTML = '<option value="">Selecione um arquivo...</option>';
    files.forEach(f => {
      const opt = document.createElement('option');
      opt.value = f.path;
      opt.textContent = `${f.name} (${(f.size / 1024 / 1024).toFixed(1)} MB)`;
      sel.appendChild(opt);
    });
  } catch (e) {
    sel.innerHTML = '<option value="">Erro ao carregar lista</option>';
  }
}

async function acAnalyze() {
  const sel = document.getElementById('ac-file-select');
  const filePath = sel.value;
  if (!filePath) return;

  const btn = document.getElementById('ac-analyze-btn');
  btn.disabled = true; btn.textContent = 'ANALISANDO...';
  document.getElementById('ac-error').style.display = 'none';
  document.getElementById('ac-results').style.display = 'none';
  document.getElementById('ac-empty').style.display = 'none';

  try {
    const r = await fetch(`/api/v1/autocheck/analyze?file=${encodeURIComponent(filePath)}`);
    const data = await r.json();
    if (data.error) throw new Error(data.error);
    acRender(data);
  } catch (e) {
    const errEl = document.getElementById('ac-error');
    errEl.textContent = `Erro: ${e.message}`;
    errEl.style.display = 'block';
    document.getElementById('ac-empty').style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'ANALISAR';
  }
}

function acRender(data) {
  const cards = [
    { label: 'Total Linhas', value: data.total_lines.toLocaleString(), icon: '\uD83D\uDCC4', color: 'var(--neon)' },
    { label: 'Erros', value: data.total_errors, icon: '\u274C', color: 'var(--danger)' },
    { label: 'Transport Error', value: data.transport_errors, icon: '\u26A1', color: 'var(--warning)' },
    { label: 'Dispositivo Não Registrado', value: data.device_not_registered, icon: '\uD83D\uDD11', color: '#ff8800' },
    { label: 'Estações Afetadas', value: data.unique_stations_with_errors, icon: '\uD83C\uDFF0', color: 'var(--neon)' },
    { label: 'Pico', value: `${data.peak_error_hour || '-'} (${data.peak_error_count})`, icon: '\uD83D\uDD25', color: 'var(--danger)' },
  ];
  document.getElementById('ac-summary-cards').innerHTML = cards.map(c => `
    <div class="summary-card glass">
      <div class="card-value" style="color:${c.color}">${c.value}</div>
      <div class="card-label">${c.label}</div>
      <div class="card-icon">${c.icon}</div>
    </div>
  `).join('');

  const anomalies = data.anomalies || [];
  const list = document.getElementById('ac-anomalies-list');
  if (anomalies.length) {
    list.innerHTML = anomalies.map(a => {
      const severityColor = a.severity === 'alta' ? 'var(--danger)' : 'var(--warning)';
      const items = [];
      if (a.station) items.push(`<strong>Estação:</strong> ${escapeHtml(a.station)}`);
      if (a.mac) items.push(`<strong>MAC:</strong> ${escapeHtml(a.mac)}`);
      if (a.count) items.push(`<strong>Ocorrências:</strong> ${a.count}`);
      if (a.detail) items.push(`<span style="color:var(--text-dim)">${escapeHtml(a.detail)}</span>`);
      if (a.recommendation) items.push(`<span style="color:var(--neon)">\u2192 ${escapeHtml(a.recommendation)}</span>`);
      return `<div class="ac-anomaly-card glass" style="border-left:3px solid ${severityColor};margin-bottom:8px;padding:12px 16px">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px">
          <span style="background:${severityColor};color:#000;font-size:10px;font-weight:700;padding:2px 8px;border-radius:4px;text-transform:uppercase">${a.severity}</span>
          <strong style="color:${severityColor}">${escapeHtml(a.type)}</strong>
        </div>
        <div style="font-size:13px;line-height:1.8">${items.join('<br>')}</div>
      </div>`;
    }).join('');
  } else {
    list.innerHTML = '<div style="color:var(--neon);padding:12px">Nenhuma anomalia detectada.</div>';
  }

  const stations = data.stations || [];
  document.querySelector('#ac-stations-table tbody').innerHTML = stations.map(s => `
    <tr>
      <td><strong>${escapeHtml(s.chargeBoxId)}</strong></td>
      <td><span class="status-badge ${s.type === 'Transport error' ? 'status-err' : 'status-warn'}">${escapeHtml(s.type)}</span></td>
      <td style="color:var(--danger);font-weight:700">${s.error_count}</td>
      <td style="font-size:11px;color:var(--text-dim);max-width:400px;overflow:hidden;text-overflow:ellipsis">${escapeHtml(s.last_error)}</td>
    </tr>
  `).join('');

  const clusters = data.clusters || [];
  const clustersSection = document.getElementById('ac-clusters-list');
  if (clusters.length) {
    clustersSection.innerHTML = clusters.map(cl => `
      <div class="glass" style="padding:12px 16px;margin-bottom:8px;border-left:3px solid var(--danger)">
        <div style="display:flex;justify-content:space-between;font-size:13px">
          <span><strong>${cl.start}</strong> - <strong>${cl.end}</strong></span>
          <span style="color:var(--danger)">${cl.count} erros | ${cl.stations_affected} estações</span>
        </div>
        <div style="font-size:11px;color:var(--text-dim);margin-top:4px">${cl.stations.map(escapeHtml).join(', ')}</div>
      </div>
    `).join('');
  } else {
    clustersSection.innerHTML = '<div style="color:var(--text-dim);font-size:13px">Nenhum cluster de erro detectado.</div>';
  }

  setTimeout(() => acDrawHourlyChart(data.hourly || []), 100);
  document.getElementById('ac-results').style.display = 'block';
}

function acDrawHourlyChart(hourly) {
  const canvas = document.getElementById('ac-hourly-chart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.parentElement.clientWidth - 40 || 800;
  const H = 180;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.scale(dpr, dpr);

  const pad = { top: 16, bottom: 28, left: 36, right: 12 };
  const cw = W - pad.left - pad.right;
  const ch = H - pad.top - pad.bottom;
  const values = hourly.map(h => h.count);
  const max = Math.max(...values, 1);

  ctx.clearRect(0, 0, W, H);

  for (let i = 0; i <= 4; i++) {
    const y = pad.top + (ch / 4) * i;
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(W - pad.right, y); ctx.stroke();
  }

  const gap = cw / 24;
  const barW = Math.max(gap * 0.5, 4);
  values.forEach((v, i) => {
    const x = pad.left + i * gap + (gap - barW) / 2;
    const bh = (v / max) * ch;
    const y = pad.top + ch - bh;
    const color = v > 0 ? (v >= 5 ? '#ff3355' : v >= 3 ? '#ffaa00' : '#64A70B') : 'transparent';
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = v > 0 ? 6 : 0;
    ctx.fillRect(x, y, barW, Math.max(bh, 1));
    ctx.shadowBlur = 0;

    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.font = '8px sans-serif';
    ctx.textAlign = 'center';
    if (v > 0) ctx.fillText(v, x + barW / 2, y - 4);
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.fillText(i.toString(), x + barW / 2, pad.top + ch + 14);
  });
}

function acPopulateStationSelect() {
  const sel = document.getElementById('ac-station-select');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">Todas as estações</option>';
  (state.chargepoints || []).forEach(cp => {
    const opt = document.createElement('option');
    opt.value = cp.chargeBoxId;
    opt.textContent = cp.chargeBoxId + (cp.description ? ` (${cp.description})` : '');
    sel.appendChild(opt);
  });
  sel.value = current;
}

function acPopulateAccountSelect() {
  const sel = document.getElementById('ac-account-select');
  if (!sel) return;
  const accounts = new Set();
  (state.chargepoints || []).forEach(cp => {
    const acct = cp.chargePointVendor || cp.tenant || 'Intelbras';
    accounts.add(acct);
  });
  const sorted = ['', ...Array.from(accounts).sort()];
  sel.innerHTML = sorted.map(a => a ? `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`
                                    : `<option value="">Todas as contas</option>`).join('');
}

// ===================== AUTOCHECK MONITOR =====================
let acMonitorState = {
  ws: null,
  connected: false,
  running: false,
  msgCount: 0,
  passCount: 0,
  failCount: 0,
};

function acStartMonitoring() {
  const startBtn = document.getElementById('ac-start-btn');
  const stopBtn = document.getElementById('ac-stop-btn');
  const statusEl = document.getElementById('ac-status');
  const errEl = document.getElementById('ac-error');

  errEl.style.display = 'none';
  if (acMonitorState.running) return;

  acMonitorState.msgCount = 0;
  acMonitorState.passCount = 0;
  acMonitorState.failCount = 0;
  acMonitorState.running = true;

  startBtn.style.display = 'none';
  stopBtn.style.display = 'inline-block';
  statusEl.textContent = 'Conectando...';

  document.getElementById('ac-empty').style.display = 'none';
  document.getElementById('ac-results').style.display = 'block';
  document.querySelector('#ac-msgs-table tbody').innerHTML = '';
  document.getElementById('ac-summary-cards').innerHTML = '';

  try {
    acMonitorState.ws = new WebSocket(wsUrl());
    acMonitorState.ws.onopen = () => {
      acMonitorState.connected = true;
      statusEl.textContent = 'Conectado';
      appLog('AutoCheck: WebSocket conectado', 'info');
      wsSendAuth(acMonitorState.ws);
    };
    acMonitorState.ws.onmessage = (e) => acProcessWSMessage(e.data);
    acMonitorState.ws.onerror = () => {
      statusEl.textContent = 'Erro WS';
      appLog('AutoCheck: WebSocket erro', 'err');
      acStopMonitoring('Erro no WebSocket');
    };
    acMonitorState.ws.onclose = (e) => {
      acMonitorState.connected = false;
      if (acMonitorState.running) acStopMonitoring(`Desconectado (${e.code})`);
    };
  } catch (e) {
    acStopMonitoring(`Falha: ${e.message}`);
  }
  appLog('AutoCheck: Monitoramento iniciado', 'info');
}

function acStopMonitoring(reason) {
  if (acMonitorState.ws) {
    try { acMonitorState.ws.close(); } catch {}
    acMonitorState.ws = null;
  }
  acMonitorState.connected = false;
  acMonitorState.running = false;

  document.getElementById('ac-start-btn').style.display = 'inline-block';
  document.getElementById('ac-stop-btn').style.display = 'none';
  document.getElementById('ac-status').textContent = reason ? `Parado: ${reason}` : 'Parado';
}

function acProcessWSMessage(data) {
  let parsed;
  try { parsed = typeof data === 'string' ? JSON.parse(data) : data; } catch { parsed = null; }
  if (!parsed) return;

  const stationFilter = document.getElementById('ac-station-select').value;
  const accountFilter = document.getElementById('ac-account-select').value;
  const sid = parsed.chargeBoxId || parsed.station || '';

  if (sid && stationFilter && !sid.includes(stationFilter)) return;
  if (sid && accountFilter) {
    const cp = (state.chargepoints || []).find(c => c.chargeBoxId === sid);
    const acct = (cp && (cp.chargePointVendor || cp.tenant || 'Intelbras')) || '';
    if (acct !== accountFilter) return;
  }

  // Update heartbeat timestamp for any event with chargeBoxId
  if (sid) {
    acUpdateStationHeartbeat(sid);
  }

  // Check for connector status update (try multiple field name variations)
  const eventData = parsed.data || parsed.eventData || parsed.info || null;
  const src = eventData && typeof eventData === 'object' ? eventData : parsed;
  const connectorId = src.connectorId || src.connector || src.connector_id || null;
  const status = src.status || src.connectorStatus || src.connector_status || src.event || src.state || null;
  if (sid && connectorId != null && status) {
    acUpdateConnectorStatus(sid, connectorId, status);
  }
  // Also handle status updates without explicit connectorId (single connector stations)
  if (sid && !connectorId && status && /^(Available|Charging|Unavailable|Faulted|Preparing|SuspendedEV|SuspendedEVSE|Finishing|Reserved)$/i.test(status)) {
    acUpdateConnectorStatus(sid, 1, status);
  }

  // Try to validate OCPP message if present
  let msgArray = parsed.message || parsed.ocppMessage || parsed.msg || parsed.payload || null;
  if (typeof msgArray === 'string') { try { msgArray = JSON.parse(msgArray); } catch { msgArray = null; } }
  if (Array.isArray(msgArray) && msgArray.length >= 2) {
    acValidateAndDisplay(msgArray, parsed.direction || 'WS', stationFilter, accountFilter, sid);
  }
}

function acUpdateConnectorStatus(stationId, connectorId, status) {
  const cp = (state.chargepoints || []).find(c => c.chargeBoxId === stationId);
  if (!cp) return;
  if (!cp.connectors) cp.connectors = [];
  let conn = cp.connectors.find(c => String(c.connectorId || c.connector) === String(connectorId));
  if (!conn) {
    conn = { connectorId: parseInt(connectorId) || connectorId, connector: parseInt(connectorId) || connectorId };
    cp.connectors.push(conn);
  }
  conn.lastStatus = conn.lastStatus || {};
  conn.lastStatus.status = status;
  // Re-render stations table
  const searchVal = document.getElementById('station-search')?.value || '';
  renderStationsTable(searchVal);
}

async function acValidateAndDisplay(msgArray, direction, stationFilter, accountFilter, stationId) {

  if (stationFilter && stationId && !stationId.includes(stationFilter)) return;
  if (accountFilter && stationId) {
    const cp = (state.chargepoints || []).find(c => c.chargeBoxId === stationId);
    const acct = (cp && (cp.chargePointVendor || cp.tenant || 'Intelbras')) || '';
    if (acct !== accountFilter) return;
  }

  acMonitorState.msgCount++;
  document.getElementById('ac-msg-count').textContent = acMonitorState.msgCount;

  try {
    const r = await fetch('/api/v1/autocheck/validate-message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: msgArray, station_id: stationId }),
    });
    const result = await r.json();

    const isValid = result.valid === true;
    const isInvalid = result.valid === false;
    const action = result.action || '?';
    const dir = result.direction || direction;
    const errors = result.errors || [];
    const errorText = result.error || errors.join('; ');

    if (isValid) {
      acMonitorState.passCount++;
    } else if (isInvalid) {
      acMonitorState.failCount++;
    }
    // Always update station heartbeat when a Heartbeat message is detected
    if (action === 'Heartbeat' && stationId) {
      acUpdateStationHeartbeat(stationId);
    }
    document.getElementById('ac-pass-count').textContent = acMonitorState.passCount;
    document.getElementById('ac-fail-count').textContent = acMonitorState.failCount;

    acAddMessageToTable({
      num: acMonitorState.msgCount,
      time: new Date().toLocaleTimeString(),
      direction: dir,
      action: action,
      status: isValid ? 'OK' : isInvalid ? 'FALHA' : '?',
      errors: errorText,
      payload: JSON.stringify(msgArray).slice(0, 200),
    });

    acUpdateSummaryCards({ pass: acMonitorState.passCount, fail: acMonitorState.failCount, total: acMonitorState.msgCount });
  } catch (e) {
    acMonitorState.failCount++;
    document.getElementById('ac-fail-count').textContent = acMonitorState.failCount;
    acAddMessageToTable({
      num: acMonitorState.msgCount,
      time: new Date().toLocaleTimeString(),
      direction: direction,
      action: 'Validation Error',
      status: 'ERRO',
      errors: e.message,
      payload: rawText.slice(0, 200),
    });
  }
}

function acAddMessageToTable(msg) {
  const tbody = document.querySelector('#ac-msgs-table tbody');
  const tr = document.createElement('tr');
  const statusColor = msg.status === 'OK' ? 'var(--neon)' : msg.status === 'FALHA' ? 'var(--danger)' : 'var(--warning)';
  tr.innerHTML = `
    <td>${msg.num}</td>
    <td style="font-size:11px;color:var(--text-dim)">${msg.time}</td>
    <td>${msg.direction}</td>
    <td><strong>${escapeHtml(msg.action)}</strong></td>
    <td><span style="color:${statusColor};font-weight:700">${msg.status}</span></td>
    <td style="font-size:11px;color:var(--danger);max-width:300px;overflow:hidden;text-overflow:ellipsis">${escapeHtml(msg.errors)}</td>
    <td style="font-size:10px;color:var(--text-dim);max-width:200px;overflow:hidden;text-overflow:ellipsis">${escapeHtml(msg.payload)}</td>
  `;
  tbody.appendChild(tr);
  tbody.closest('.table-wrap').scrollTop = tbody.closest('.table-wrap').scrollHeight;
}

function acUpdateSummaryCards(stats) {
  const cards = document.getElementById('ac-summary-cards');
  cards.innerHTML = `
    <div class="summary-card glass"><div class="card-value">${stats.total}</div><div class="card-label">Total Mensagens</div></div>
    <div class="summary-card glass"><div class="card-value" style="color:var(--neon)">${stats.pass}</div><div class="card-label">OK</div></div>
    <div class="summary-card glass"><div class="card-value" style="color:var(--danger)">${stats.fail}</div><div class="card-label">Falhas</div></div>
  `;
}

function acUpdateStationHeartbeat(stationId) {
  const cp = (state.chargepoints || []).find(c => c.chargeBoxId === stationId);
  if (!cp) return;
  const now = new Date().toISOString();
  cp.lastHeartbeat = now;
  cp.last_heartbeat = now;
  // Update the row in stations table if visible
  const searchVal = document.getElementById('station-search')?.value || '';
  renderStationsTable(searchVal);
}

// ===================== CONFIG =====================
const CONFIG = {
  BASE_URL: '',
  API_KEY: 'fc961d23-0ebe-41df-b044-72fa60b3d89a',
  PLATFORM: 'API',
  WS_URL: 'wss://cs-test.intelbras-cve-pro.com.br/user/',
};

function wsUrl() {
  return CONFIG.WS_URL;
}

function wsSendAuth(ws) {
  if (!state.token) return;
  try {
    ws.send(JSON.stringify({
      type: 'auth',
      token: state.token,
      tenant_uuid: state.tenant_uuid,
      tenant_pk: state.tenant_pk,
    }));
    appLog('AutoCheck: auth enviado', 'info');
  } catch (e) {
    appLog(`AutoCheck: erro ao enviar auth: ${e.message}`, 'err');
  }
}

// ===================== STATE =====================
let state = {
  token: null,
  tenant_uuid: null,
  tenant_pk: null,
  user_email: null,
  chargepoints: [],
  transactions: [],
  chargeData: null,
  ws: null,
  wsConnected: false,
  logTimer: null,
  rawLogs: '',
  ctCommands: [],
  ctCategories: {},
  monWS: null,
  monWSConnected: false,
  monLogs: '',
  monMsgCount: 0,
};

// ===================== DOM REFS =====================
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// ===================== API CLIENT =====================
async function apiLogin(email, password) {
  const url = `/login-proxy`;
  const body = { email, password };

  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (r.status === 200) {
    const data = await r.json();
    return { token: data.token, tenant_uuid: data.user.tenant_uuid, tenant_pk: data.user.tenant_pk };
  }
  const err = await r.json().catch(() => ({ error: 'Falha no login' }));
  throw new Error(err.error || 'Falha no login');
}

function buildHeaders() {
  return {
    'Content-Type': 'application/json',
    'Accept': '*/*',
  };
}

async function apiGet(path) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const r = await fetch(`${CONFIG.BASE_URL}${path}`, { headers: buildHeaders(), signal: controller.signal });
    if (r.status === 401) { showLogin(); throw new Error('Sessão expirada'); }
    const ct = r.headers.get('content-type') || '';
    if (ct.includes('application/json')) return r.json();
    return r.text();
  } finally {
    clearTimeout(timeout);
  }
}

// ===================== LOG API (endpoint especial) =====================
async function apiGetLogs(tenant) {
  const url = `/api/v1/log?tenant=${encodeURIComponent(tenant)}`;
  const r = await fetch(url, { headers: { 'Accept': '*/*' } });
  if (r.status === 401) { showLogin(); throw new Error('Sessão expirada'); }
  const ct = r.headers.get('content-type') || '';
  if (ct.includes('application/json')) return r.json();
  return r.text();
}

async function apiGetLocalLogs() {
  const r = await fetch('/api/v1/local/logs', { headers: { 'Accept': '*/*' } });
  return r.text();
}

async function apiDownloadLogs(tenant, dateFrom, dateTo) {
  let url = `/api/v1/log/download?tenant=${encodeURIComponent(tenant)}`;
  if (dateFrom) url += `&dateFrom=${encodeURIComponent(dateFrom)}`;
  if (dateTo) url += `&dateTo=${encodeURIComponent(dateTo)}`;
  const r = await fetch(url, { headers: { 'Accept': '*/*' } });
  if (r.status === 200) return r.blob();
  throw new Error(`Download failed: ${r.status}`);
}

// ===================== UTILITY =====================
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function formatDate(d) {
  if (!d) return '-';
  const dt = new Date(d);
  return dt.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function appLog(msg, level = 'info') {
  const box = document.getElementById('log-box');
  if (!box) return;
  if (box.querySelector('.log-placeholder')) box.innerHTML = '';
  const entry = document.createElement('div');
  entry.className = 'log-entry';
  entry.innerHTML = `<span class="ts">[${new Date().toLocaleTimeString()}]</span><span class="${level}">${msg}</span>`;
  box.appendChild(entry);
  box.scrollTop = box.scrollHeight;
}

// ===================== CHART ENGINE =====================
function drawBarChart(canvasId, labels, values, color = '#64A70B') {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = Math.max(rect.width - 40, 100);
  const H = 200;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.scale(dpr, dpr);

  const pad = { top: 20, bottom: 36, left: 44, right: 16 };
  const cw = W - pad.left - pad.right;
  const ch = H - pad.top - pad.bottom;
  const max = Math.max(...values, 1);

  ctx.clearRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = pad.top + (ch / 4) * i;
    ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(W - pad.right, y); ctx.stroke();
  }

  const gap = cw / values.length;
  const barW = Math.min(gap * 0.55, 36);
  const offset = (gap - barW) / 2;

  values.forEach((v, i) => {
    const x = pad.left + i * gap + offset;
    const bh = (v / max) * ch;
    const y = pad.top + ch - bh;

    const grad = ctx.createLinearGradient(x, y, x + barW, y);
    grad.addColorStop(0, color);
    grad.addColorStop(1, color + '40');
    ctx.fillStyle = grad;

    ctx.shadowColor = color;
    ctx.shadowBlur = 6;
    ctx.fillRect(x, y, barW, Math.max(bh, 1));
    ctx.shadowBlur = 0;

    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.font = '9px sans-serif';
    ctx.textAlign = 'center';
    const label = labels[i] ? (labels[i].length > 10 ? labels[i].slice(0, 10) + '..' : labels[i]) : '';
    ctx.fillText(label, x + barW / 2, pad.top + ch + 14);

    ctx.fillStyle = '#64A70B';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText(v.toFixed(1), x + barW / 2, y - 5);
  });
}

function drawDoughnut(canvasId, labels, values, colors = ['#64A70B', '#ffaa00', '#ff3355', '#555']) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = Math.max(rect.width - 40, 100);
  const H = 200;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.scale(dpr, dpr);

  const cx = W / 2;
  const cy = H / 2 - 10;
  const radius = Math.min(W, H) * 0.33;
  const inner = radius * 0.55;
  const total = values.reduce((a, b) => a + b, 0) || 1;

  ctx.clearRect(0, 0, W, H);

  let start = -Math.PI / 2;
  values.forEach((v, i) => {
    if (v === 0) { start += 0; return; }
    const angle = (v / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, start, start + angle);
    ctx.arc(cx, cy, inner, start + angle, start, true);
    ctx.closePath();
    ctx.fillStyle = colors[i % colors.length];
    ctx.shadowColor = colors[i];
    ctx.shadowBlur = 4;
    ctx.fill();
    ctx.shadowBlur = 0;
    start += angle;
  });

  ctx.fillStyle = '#64A70B';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(total, cx, cy - 6);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.font = '10px sans-serif';
  ctx.fillText('total', cx, cy + 14);

  let ly = H - 16;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const step = Math.max(80, (W - 20) / Math.max(labels.length, 1));
  labels.forEach((l, i) => {
    const lx = i * step + 10;
    ctx.fillStyle = colors[i % colors.length];
    ctx.fillRect(lx, ly - 3, 8, 8);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '9px sans-serif';
    ctx.fillText(`${l} ${values[i]}`, lx + 12, ly);
  });
}

// ===================== RENDER =====================
function renderSummaryCards() {
  const container = document.getElementById('summary-cards');
  const cp = state.chargepoints;
  const total = cp.length;
  const active = cp.filter(c => c.active).length;
  const totalConnectors = cp.reduce((s, c) => s + (c.connectors ? c.connectors.length : 0), 0);
  const availableConnectors = cp.reduce((s, c) => s + (c.connectors ? c.connectors.filter(cn => cn.lastStatus?.status === 'Available').length : 0), 0);
  const totalConsumption = cp.reduce((s, c) => s + (c.monthConsumption || 0), 0);
  const revenue = cp.reduce((s, c) => s + ((c.moneyPerKilowattIncome || 0) * (c.monthConsumption || 0) / 1000), 0);

  container.innerHTML = [
    { label: 'Estações', value: total, icon: '\u26A1' },
    { label: 'Ativas', value: active, icon: '\u2714' },
    { label: 'Conectores', value: totalConnectors, icon: '\uD83D\uDD17' },
    { label: 'Disponíveis', value: availableConnectors, icon: '\u2705' },
    { label: 'Consumo kWh', value: totalConsumption.toFixed(0), icon: '\uD83D\uDCCA' },
    { label: 'Receita R$', value: revenue.toFixed(2), icon: '\uD83D\uDCB0' },
  ].map(c => `
    <div class="summary-card glass">
      <div class="card-value">${c.value}</div>
      <div class="card-label">${c.label}</div>
      <div class="card-icon">${c.icon}</div>
    </div>
  `).join('');
}

function renderCharts() {
  const cp = state.chargepoints;
  if (!cp.length) return;

  const names = cp.map(c => c.description || c.chargeBoxId);
  const consumptions = cp.map(c => c.monthConsumption || 0);
  drawBarChart('chart-consumption', names, consumptions, '#64A70B');

  let avail = 0, unavail = 0, charging = 0, other = 0;
  cp.forEach(c => {
    (c.connectors || []).forEach(cn => {
      const s = cn.lastStatus?.status;
      if (s === 'Available') avail++;
      else if (s === 'Charging') charging++;
      else if (s === 'Unavailable') unavail++;
      else other++;
    });
  });
  drawDoughnut('chart-connectors', ['Available', 'Charging', 'Unavailable', 'Other'], [avail, charging, unavail, other]);

  drawBarChart('chart-revenue', names, cp.map(c => (c.moneyPerKilowattIncome || 0) * (c.monthConsumption || 0) / 1000), '#ffaa00');
  drawBarChart('chart-usage', names, cp.map(c => c.usage || 0), '#64A70B');
}

function renderStationsTable(filter = '') {
  const tbody = document.querySelector('#stations-table tbody');
  const cp = state.chargepoints;
  const q = filter.toLowerCase();
  const filtered = cp.filter(c => !q || c.chargeBoxId.toLowerCase().includes(q) || (c.description || '').toLowerCase().includes(q));

  tbody.innerHTML = filtered.map(c => {
    const transactionCount = c.transactions?.length || c.usage || 0;
    const consumption = c.monthConsumption || 0;
    const lastHb = c.lastHeartbeat || c.last_heartbeat || '';
    const hbFormatted = lastHb ? formatDate(lastHb) : '-';
    const connectors = c.connectors || [];
    const connLabels = { 'Available': 'disponível', 'Charging': 'ocupada', 'Unavailable': 'indisponível', 'Faulted': 'falha', 'Preparing': 'preparando', 'SuspendedEV': 'suspenso EV', 'SuspendedEVSE': 'suspenso EVSE', 'Finishing': 'finalizando', 'Reserved': 'reservada' };
    const connText = connectors.length ? connectors.map(cn => {
      const st = cn.lastStatus?.status || 'Unknown';
      return connLabels[st] || st;
    }).join(', ') : 'Nenhum conector';
    return `
    <tr>
      <td><strong>${escapeHtml(c.description || c.chargeBoxId)}</strong></td>
      <td>${escapeHtml(c.chargeBoxId)}</td>
      <td>${c.address?.state || '-'}</td>
      <td>${c.address?.city || '-'}</td>
      <td><span class="recarga-icon">&#9889;</span> ${transactionCount}</td>
      <td><span class="recarga-icon">&#9889;</span> ${consumption.toFixed(2)}</td>
      <td style="font-size:11px;color:var(--text-dim)">${hbFormatted}</td>
      <td style="font-size:12px">${connText}</td>
      <td><button class="btn-neon small" onclick="alert('Editar ${escapeHtml(c.chargeBoxId)}')" title="Editar">...</button></td>
    </tr>
  `}).join('');
}

function renderTransactionsTable() {
  const tbody = document.querySelector('#transactions-table tbody');
  const tx = state.transactions;
  tbody.innerHTML = tx.map(t => `
    <tr>
      <td>${t.id}</td>
      <td>${t.station_name || '-'}</td>
      <td>${t.connector_name || t.connector || '-'}</td>
      <td>${t.energy != null ? (t.energy / 1000).toFixed(4) : '-'}</td>
      <td>${t.duration != null ? (t.duration / 60).toFixed(1) : '-'}</td>
      <td>${formatDate(t.start_date)}</td>
      <td>${formatDate(t.end_date)}</td>
    </tr>
  `).join('');
}

function renderLogs(text) {
  const viewer = document.getElementById('log-viewer');
  state.rawLogs = text || '';
  if (!text || !text.trim()) {
    viewer.innerHTML = '<div class="log-placeholder">Nenhum log encontrado.</div>';
    return;
  }

  const stationFilter = document.getElementById('log-station-filter')?.value || '';
  const searchFilter = document.getElementById('log-search')?.value?.toLowerCase() || '';

  let lines = text.split('\n').filter(l => l.trim());

  if (stationFilter) {
    lines = lines.filter(l => l.includes(stationFilter));
  }
  if (searchFilter) {
    lines = lines.filter(l => l.toLowerCase().includes(searchFilter));
  }

  viewer.innerHTML = lines.map(line => {
    let cls = 'lvl-default';
    if (line.includes('[ERROR]')) cls = 'lvl-ERROR';
    else if (line.includes('[WARN]')) cls = 'lvl-WARN';
    else if (line.includes('[INFO]')) cls = 'lvl-INFO';
    return `<div class="log-line"><span class="${cls}">${escapeHtml(line)}</span></div>`;
  }).join('');
  viewer.scrollTop = 0;
  document.getElementById('log-count').textContent = `${lines.length} linhas`;
}

function populateStationFilter() {
  const sel = document.getElementById('log-station-filter');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">Todas as estações</option>';
  (state.chargepoints || []).forEach(cp => {
    const label = cp.chargeBoxId + (cp.description ? ` (${cp.description})` : '');
    sel.innerHTML += `<option value="${escapeHtml(cp.chargeBoxId)}">${escapeHtml(label)}</option>`;
  });
  sel.value = current;
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ===================== DATA LOADING =====================
function showError(msg) {
  const el = document.getElementById('dash-error');
  if (el) { el.textContent = msg; el.style.display = 'block'; }
  console.error(msg);
}

async function loadAllData() {
  showLoading(true);
  const errEl = document.getElementById('dash-error');
  if (errEl) errEl.style.display = 'none';

  try {
    appLog('Carregando chargepoints...');
    const data = await apiGet('/api/v1/chargepoints');
    console.log('chargepoints response:', data);
    state.chargepoints = data.chargePointList || [];
    renderSummaryCards();
    renderCharts();
    renderStationsTable();
    populateStationFilter();
    monPopulateStationFilter();
    monPopulateTenantSelect();
    ocPopulateStationSelect();
    ctPopulateStationSelect();
    acPopulateStationSelect();
    acPopulateAccountSelect();
    appLog(`${state.chargepoints.length} chargepoints carregados`);
  } catch (e) {
    console.error('Erro chargepoints:', e);
    showError(`Erro ao carregar estações: ${e.message}`);
    appLog(`Erro chargepoints: ${e.message}`, 'err');
  }

  try {
    appLog('Carregando transações...');
    const data = await apiGet('/api/v1/me/transactions');
    console.log('transactions response:', data);
    state.transactions = data.results || [];
    renderTransactionsTable();
    appLog(`${state.transactions.length} transações carregadas`);
  } catch (e) {
    console.error('Erro transactions:', e);
    showError(`Erro ao carregar transações: ${e.message}`);
    appLog(`Erro transactions: ${e.message}`, 'err');
  }

  try {
    state.chargeData = await apiGet('/api/v1/me/charge_data');
    console.log('charge_data response:', state.chargeData);
  } catch (e) { console.error('charge_data error:', e); }

  showLoading(false);
}

async function loadLogs(source, tenant) {
  const viewer = document.getElementById('log-viewer');
  viewer.innerHTML = '<div class="log-placeholder">Carregando logs...</div>';
  try {
    let text;
    if (source === 'local') {
      text = await apiGetLocalLogs();
    } else {
      text = await apiGetLogs(tenant);
    }
    renderLogs(text);
  } catch (e) {
    viewer.innerHTML = `<div class="log-placeholder" style="color:var(--danger)">Erro: ${escapeHtml(e.message)}</div>`;
  }
}

function applyLogFilters() {
  renderLogs(state.rawLogs);
}

// ===================== MONITOR TAB =====================
function monConnectWebSocket() {
  if (state.monWSConnected) { appLog('Monitor WS já conectado', 'warn'); return; }
  appLog('Monitor: Conectando WebSocket...');
  const btn = document.getElementById('mon-connect-btn');
  const status = document.getElementById('mon-ws-status');
  const disconnectBtn = document.getElementById('mon-disconnect-btn');
  const refreshBtn = document.getElementById('mon-refresh-btn');
  btn.disabled = true; btn.textContent = 'CONECTANDO...';

  try {
    state.monWS = new WebSocket(wsUrl());
    state.monWS.onopen = () => {
      state.monWSConnected = true;
      state.monMsgCount = 0;
      appLog('Monitor WS conectado!', 'info');
      status.className = 'ws-status online';
      status.textContent = 'Conectado';
      btn.style.display = 'none';
      disconnectBtn.style.display = 'inline-block';
      disconnectBtn.disabled = false;
      refreshBtn.style.display = 'inline-block';
      wsSendAuth(state.monWS);
    };
    state.monWS.onmessage = (e) => {
      state.monMsgCount++;
      document.getElementById('mon-msg-count').textContent = `${state.monMsgCount} mensagens`;
      try {
        const data = JSON.parse(e.data);
        state.monLogs += JSON.stringify(data) + '\n';
        monProcessLine(data);
      } catch {
        state.monLogs += e.data + '\n';
      }
    };
    state.monWS.onerror = () => {
      appLog('Monitor WS erro', 'err');
      state.monWSConnected = false;
      status.className = 'ws-status offline';
      status.textContent = 'Erro';
      btn.disabled = false; btn.textContent = 'RECONECTAR';
      btn.style.display = 'inline-block';
      disconnectBtn.style.display = 'none';
    };
    state.monWS.onclose = (e) => {
      state.monWSConnected = false;
      appLog(`Monitor WS desconectado (${e.code})`, 'warn');
      status.className = 'ws-status offline';
      status.textContent = 'Desconectado';
      btn.disabled = false; btn.textContent = 'CONECTAR WEBSOCKET';
      btn.style.display = 'inline-block';
      disconnectBtn.style.display = 'none';
    };
  } catch (e) {
    appLog(`Monitor WS falhou: ${e.message}`, 'err');
    btn.disabled = false; btn.textContent = 'CONECTAR WEBSOCKET';
  }
}

function monDisconnectWebSocket() {
  if (state.monWS) {
    state.monWS.close();
    state.monWS = null;
  }
  state.monWSConnected = false;
  document.getElementById('mon-connect-btn').style.display = 'inline-block';
  document.getElementById('mon-connect-btn').disabled = false;
  document.getElementById('mon-connect-btn').textContent = 'CONECTAR WEBSOCKET';
  document.getElementById('mon-disconnect-btn').style.display = 'none';
  document.getElementById('mon-refresh-btn').style.display = 'none';
  document.getElementById('mon-ws-status').className = 'ws-status offline';
  document.getElementById('mon-ws-status').textContent = 'Desconectado';
}

async function monRefresh() {
  const tenant = document.getElementById('mon-tenant-select').value;
  const errEl = document.getElementById('mon-error');
  errEl.style.display = 'none';
  document.getElementById('mon-empty').style.display = 'none';

  try {
    const text = await apiGetLogs(tenant || 'Intelbras');
    monProcessLogData(text, tenant);
  } catch (e) {
    errEl.textContent = `Erro ao carregar logs: ${e.message}`;
    errEl.style.display = 'block';
  }
}

function monProcessLogData(text, tenantFilter) {
  if (!text || !text.trim()) {
    document.getElementById('mon-empty').style.display = 'block';
    document.getElementById('mon-empty').textContent = 'Nenhum log encontrado para o tenant selecionado.';
    return;
  }

  state.monLogs = text;
  let lines = text.split('\n').filter(l => l.trim());

  // Filter lines by tenant account if selected
  if (tenantFilter) {
    const acctStations = new Set();
    (state.chargepoints || []).forEach(cp => {
      if ((cp.chargePointVendor || cp.tenant || 'Intelbras') === tenantFilter) {
        acctStations.add(cp.chargeBoxId);
      }
    });
    if (acctStations.size > 0) {
      lines = lines.filter(l => {
        for (const sid of acctStations) {
          if (l.includes(sid)) return true;
        }
        return false;
      });
    }
  }

  // Count errors by type and by station
  const errorCount = { total: 0, transport: 0, deviceNotReg: 0, auth: 0, timeout: 0, other: 0 };
  const stationErrors = {};
  const hourlyCount = {};
  const typeCount = {};
  const anomalies = [];

  const errorPatterns = [
    { key: 'transport', regex: /transport|conexão|connection|refused|reset/i },
    { key: 'deviceNotReg', regex: /device not registered|not registered/i },
    { key: 'auth', regex: /auth|unauthorized|invalid.*token|login.*fail/i },
    { key: 'timeout', regex: /timeout|timed.?out/i },
  ];

  lines.forEach((line, idx) => {
    // Extract station ID from line
    const stationMatch = line.match(/\[([^\]]+)\]/);
    const station = stationMatch ? stationMatch[1] : 'unknown';
    const isError = /error|fail|erro|falha|exception|500|502|503|404/i.test(line);

    if (isError) {
      errorCount.total++;
      let cat = 'other';
      for (const p of errorPatterns) {
        if (p.regex.test(line)) { cat = p.key; break; }
      }
      errorCount[cat]++;

      if (!stationErrors[station]) stationErrors[station] = { total: 0, transport: 0, deviceNotReg: 0, auth: 0, timeout: 0, other: 0, lastError: '', lastTime: '' };
      stationErrors[station].total++;
      stationErrors[station][cat]++;
      stationErrors[station].lastError = line.slice(0, 120);
      stationErrors[station].lastTime = new Date().toLocaleTimeString();

      // Hourly distribution
      const hour = new Date().getHours().toString().padStart(2, '0');
      hourlyCount[hour] = (hourlyCount[hour] || 0) + 1;

      // Type distribution
      typeCount[cat] = (typeCount[cat] || 0) + 1;
    }

    // Detect anomalies: repeated same error within short interval
    if (isError && idx > 0 && idx < lines.length - 1) {
      const prevLine = lines[idx - 1];
      if (prevLine && prevLine.includes(station) && /error|fail|erro|falha/i.test(prevLine)) {
        if (!anomalies.find(a => a.station === station && a.type === 'repeat')) {
          anomalies.push({ station, type: 'repeat', desc: 'Erro repetido consecutivo', time: new Date().toLocaleTimeString() });
        }
      }
    }
  });

  // If no errors at all, check for any non-ok status lines
  if (errorCount.total === 0) {
    lines.forEach(line => {
      if (/warn|warning|attention/i.test(line)) {
        errorCount.other++;
      }
    });
  }

  monUpdateUI({ errorCount, stationErrors, hourlyCount, typeCount, anomalies, totalLines: lines.length });
}

function monProcessLine(data) {
  const text = typeof data === 'string' ? data : JSON.stringify(data);
  if (/error|fail|erro|falha|500|502|503|404/i.test(text)) {
    const station = data.chargeBoxId || data.station || 'unknown';
    const errType = /transport|conexão|connection/i.test(text) ? 'transport' :
                    /device not registered/i.test(text) ? 'deviceNotReg' :
                    /timeout/i.test(text) ? 'timeout' : 'other';
    monUpdateCardsFromLine(station, errType);
  }
  monUpdateLogViewer(text);
}

function monUpdateCardsFromLine(station, errType) {
  // Update existing stats incrementally
  const cards = document.getElementById('mon-summary-cards');
  if (!cards) return;
  const existing = cards.querySelectorAll('.summary-card');
  if (existing.length >= 4) {
    const totalCard = existing[0].querySelector('.card-value');
    const typeCardIdx = errType === 'transport' ? 1 : errType === 'deviceNotReg' ? 2 : 3;
    if (typeCardIdx < existing.length) {
      const val = existing[typeCardIdx].querySelector('.card-value');
      const current = parseInt(val.textContent.replace(/[^0-9]/g, '')) || 0;
      val.textContent = current + 1;
    }
    const total = parseInt(totalCard.textContent.replace(/[^0-9]/g, '')) || 0;
    totalCard.textContent = total + 1;
  }
}

function monUpdateUI({ errorCount, stationErrors, hourlyCount, typeCount, anomalies, totalLines }) {
  monUpdateSummaryCards(errorCount);
  monUpdateCharts(hourlyCount, typeCount);
  monUpdateStationsTable(stationErrors);
  monUpdateAnomalies(anomalies);
  monUpdateLogViewer(state.monLogs);
  document.getElementById('mon-msg-count').textContent = `${totalLines || 0} linhas processadas`;
}

function monUpdateSummaryCards(errorCount) {
  const container = document.getElementById('mon-summary-cards');
  container.innerHTML = [
    { label: 'Total Erros', value: errorCount.total, color: '#ff3355' },
    { label: 'Transporte', value: errorCount.transport, color: '#ffaa00' },
    { label: 'Device Not Reg', value: errorCount.deviceNotReg, color: '#ff6600' },
    { label: 'Timeout', value: errorCount.timeout, color: '#ff8800' },
    { label: 'Auth', value: errorCount.auth, color: '#cc4488' },
    { label: 'Outros', value: errorCount.other, color: '#888' },
  ].map(c => `
    <div class="summary-card glass" style="border-top:3px solid ${c.color}">
      <div class="card-value" style="color:${c.color}">${c.value}</div>
      <div class="card-label">${c.label}</div>
    </div>
  `).join('');
}

function monUpdateCharts(hourlyCount, typeCount) {
  // Hourly chart
  const hours = Object.keys(hourlyCount).sort();
  const hourLabels = hours.map(h => `${h}:00`);
  const hourValues = hours.map(h => hourlyCount[h]);
  if (hourValues.length > 0) {
    drawBarChart('mon-hourly-chart', hourLabels, hourValues, '#ff3355');
  }

  // Type doughnut
  const typeLabels = Object.keys(typeCount);
  const typeValues = typeLabels.map(k => typeCount[k]);
  const typeColors = { transport: '#ffaa00', deviceNotReg: '#ff6600', auth: '#cc4488', timeout: '#ff8800', other: '#888' };
  const colors = typeLabels.map(k => typeColors[k] || '#888');
  if (typeValues.length > 0) {
    drawDoughnut('mon-type-chart', typeLabels, typeValues, colors);
  }
}

function monUpdateStationsTable(stationErrors) {
  const tbody = document.querySelector('#mon-stations-table tbody');
  const stations = Object.entries(stationErrors)
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 50);

  tbody.innerHTML = stations.map(([name, stats]) => `
    <tr>
      <td><strong>${escapeHtml(name)}</strong></td>
      <td>${stats.transport > 0 ? `<span class="status-badge status-err">Transport ${stats.transport}</span>` : '-'}</td>
      <td>${stats.total}</td>
      <td>${stats.transport}</td>
      <td>${stats.deviceNotReg}</td>
      <td style="font-size:11px;color:var(--text-dim);max-width:200px;overflow:hidden;text-overflow:ellipsis">${escapeHtml(stats.lastError.slice(0, 80))}</td>
    </tr>
  `).join('');

  document.getElementById('mon-stations-section').style.display = stations.length ? 'block' : 'none';
}

function monUpdateAnomalies(anomalies) {
  const container = document.getElementById('mon-anomalies-list');
  if (!anomalies || anomalies.length === 0) {
    container.innerHTML = '<p style="color:var(--text-dim);font-style:italic">Nenhuma anomalia detectada.</p>';
    return;
  }
  container.innerHTML = anomalies.map(a => `
    <div class="anomaly-item glass" style="padding:8px 14px;margin-bottom:6px;border-left:3px solid var(--warning);display:flex;gap:12px;align-items:center">
      <span style="color:var(--warning);font-size:18px">&#9888;</span>
      <span><strong>${escapeHtml(a.station)}</strong></span>
      <span style="color:var(--text-dim);font-size:12px">${escapeHtml(a.desc)}</span>
      <span style="color:var(--text-dim);font-size:11px;margin-left:auto">${a.time}</span>
    </div>
  `).join('');
}

function monUpdateLogViewer(text) {
  const viewer = document.getElementById('mon-log-content');
  const placeholder = document.getElementById('mon-log-placeholder');
  const stationFilter = document.getElementById('mon-log-station-filter')?.value || '';
  const searchFilter = document.getElementById('mon-log-search')?.value?.toLowerCase() || '';

  if (!text || !text.trim()) {
    viewer.innerHTML = '';
    if (placeholder) placeholder.style.display = 'block';
    return;
  }
  if (placeholder) placeholder.style.display = 'none';

  let lines = text.split('\n').filter(l => l.trim());
  if (stationFilter) lines = lines.filter(l => l.includes(stationFilter));
  if (searchFilter) lines = lines.filter(l => l.toLowerCase().includes(searchFilter));

  viewer.innerHTML = lines.slice(-500).map(line => {
    let cls = 'lvl-default';
    if (/error|fail|erro|falha|500|502|503|404/i.test(line)) cls = 'lvl-ERROR';
    else if (/warn|warning/i.test(line)) cls = 'lvl-WARN';
    else if (/info|success|ok|conectado/i.test(line)) cls = 'lvl-INFO';
    return `<div class="log-line"><span class="${cls}">${escapeHtml(line)}</span></div>`;
  }).join('');
  viewer.scrollTop = viewer.scrollHeight;
  document.getElementById('mon-log-count').textContent = `${lines.length} linhas`;
}

function monApplyLogFilters() {
  monUpdateLogViewer(state.monLogs);
}

function monPopulateStationFilter() {
  const sel = document.getElementById('mon-log-station-filter');
  if (!sel) return;
  sel.innerHTML = '<option value="">Todas as estações</option>';
  (state.chargepoints || []).forEach(cp => {
    sel.innerHTML += `<option value="${escapeHtml(cp.chargeBoxId)}">${escapeHtml(cp.chargeBoxId)}</option>`;
  });
}

function monPopulateTenantSelect() {
  const sel = document.getElementById('mon-tenant-select');
  if (!sel) return;
  const accounts = new Set();
  (state.chargepoints || []).forEach(cp => {
    const acct = cp.chargePointVendor || cp.tenant || 'Intelbras';
    accounts.add(acct);
  });
  const sorted = ['', ...Array.from(accounts).sort()];
  sel.innerHTML = sorted.map(a => a ? `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`
                                    : `<option value="">Todas as contas</option>`).join('');
  if (sorted.length === 2) sel.value = sorted[1] || '';
}

// ===================== COMMAND TESTER =====================
async function ctLoadCommands() {
  const sel = document.getElementById('ct-station-select');
  const stationId = sel.value;
  if (!stationId) {
    document.getElementById('ct-error').textContent = 'Selecione uma estação primeiro.';
    document.getElementById('ct-error').style.display = 'block';
    return;
  }

  const btn = document.getElementById('ct-load-btn');
  const status = document.getElementById('ct-status');
  const errEl = document.getElementById('ct-error');
  errEl.style.display = 'none';
  btn.disabled = true;
  btn.textContent = 'CARREGANDO...';
  status.textContent = 'Carregando comandos...';

  try {
    const r = await fetch('/api/v1/ocppcheck/commands');
    const data = await r.json();
    if (data.error) throw new Error(data.error);

    state.ctCommands = data.commands || [];
    state.ctCategories = data.categories || {};
    document.getElementById('ct-command-count').textContent = state.ctCommands.length;
    ctRenderCommands();
    document.getElementById('ct-commands-area').style.display = 'block';
    document.getElementById('ct-empty').style.display = 'none';
    document.getElementById('ct-result-panel').style.display = 'none';
    status.textContent = `${state.ctCommands.length} comandos carregados`;
  } catch (e) {
    errEl.textContent = `Erro: ${e.message}`;
    errEl.style.display = 'block';
    status.textContent = 'Erro ao carregar';
  } finally {
    btn.disabled = false;
    btn.textContent = 'CARREGAR COMANDOS';
  }
}

function ctRenderCommands() {
  const commands = state.ctCommands || [];
  const grid = document.getElementById('ct-command-grid');
  const catTabs = document.getElementById('ct-category-tabs');

  // Build category tabs
  const cats = {};
  commands.forEach(c => {
    const cat = c.direction || 'OUTROS';
    if (!cats[cat]) cats[cat] = { label: c.direction_label || cat, count: 0 };
    cats[cat].count++;
  });

  catTabs.innerHTML = Object.entries(cats).map(([key, val]) =>
    `<button class="ct-cat-tab ${key === 'S->C' ? 'active' : ''}" data-cat="${key}">${escapeHtml(val.label)} (${val.count})</button>`
  ).join('');

  // Render grid with all commands
  ctFilterCommands('S->C');

  catTabs.querySelectorAll('.ct-cat-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      catTabs.querySelectorAll('.ct-cat-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      ctFilterCommands(tab.dataset.cat);
    });
  });

  // Test All button
  document.getElementById('ct-test-all-btn').onclick = () => ctTestAll();
}

function ctFilterCommands(category) {
  const commands = state.ctCommands || [];
  const grid = document.getElementById('ct-command-grid');
  const filtered = category ? commands.filter(c => c.direction === category) : commands;

  grid.innerHTML = filtered.map(c => {
    const testKey = `${c.action}-${c.direction}`;
    const cls = ['ct-command-btn'];
    if (c.direction === 'S->C') cls.push('s2c');
    else cls.push('c2s');
    const hasApi = c.has_api;
    return `<button class="${cls.join(' ')}" data-action="${escapeHtml(c.action)}" data-dir="${escapeHtml(c.direction)}" data-testkey="${escapeHtml(testKey)}" title="${escapeHtml(c.description || c.action)}${hasApi ? '\nClique para testar via API' : '\nValidação via log apenas'}">
      ${escapeHtml(c.action)}
      ${hasApi ? '<span style="font-size:8px;display:block;color:#4a90d9;margin-top:2px">API</span>' : '<span style="font-size:8px;display:block;color:#666;margin-top:2px">LOG</span>'}
    </button>`;
  }).join('');

  grid.querySelectorAll('.ct-command-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action;
      const dir = btn.dataset.dir;
      if (dir === 'S->C') {
        ctRunTest(action, btn);
      } else {
        ctShowSchema(action, btn);
      }
    });
  });
}

async function ctRunTest(action, btn) {
  const stationId = document.getElementById('ct-station-select').value;
  if (!stationId) return;

  btn.classList.add('testing');
  const progress = document.getElementById('ct-progress');
  progress.style.display = 'block';
  progress.innerHTML = `Testando <strong>${escapeHtml(action)}</strong> em <strong>${escapeHtml(stationId)}</strong>...`;

  try {
    const r = await fetch('/api/v1/ocppcheck/command-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, station_id: stationId }),
    });
    const data = await r.json();
    if (data.error) throw new Error(data.error);

    btn.classList.remove('testing');
    if (data.api_status >= 200 && data.api_status < 300) {
      btn.classList.add('pass');
    } else {
      btn.classList.add('fail');
    }

    ctShowResult(action, data);
    progress.style.display = 'none';
  } catch (e) {
    btn.classList.remove('testing');
    btn.classList.add('error');
    progress.innerHTML = `<span style="color:var(--danger)">Erro: ${escapeHtml(e.message)}</span>`;
    setTimeout(() => progress.style.display = 'none', 3000);
  }
}

function ctShowSchema(action, btn) {
  const command = (state.ctCommands || []).find(c => c.action === action);
  if (!command) return;

  const panel = document.getElementById('ct-result-panel');
  const area = document.getElementById('ct-result-area');
  panel.style.display = 'block';

  const reqFields = (command.request_schema.fields || []).map(f =>
    `<div class="ct-field-row">
      <span class="ct-field-name">${escapeHtml(f.name)}</span>
      <span class="ct-field-type">${escapeHtml(f.type)}</span>
      ${f.required ? '<span class="ct-field-req">obrigatório</span>' : ''}
      ${f.enum && f.enum.length ? `<span class="ct-field-enum">[${f.enum.join(', ')}]</span>` : ''}
    </div>`
  ).join('');

  const respFields = (command.response_schema.fields || []).map(f =>
    `<div class="ct-field-row">
      <span class="ct-field-name">${escapeHtml(f.name)}</span>
      <span class="ct-field-type">${escapeHtml(f.type)}</span>
      ${f.required ? '<span class="ct-field-req">obrigatório</span>' : ''}
      ${f.enum && f.enum.length ? `<span class="ct-field-enum">[${f.enum.join(', ')}]</span>` : ''}
    </div>`
  ).join('');

  area.innerHTML = `
    <div class="ct-result-card">
      <div class="ct-result-header">
        <div>
          <strong style="font-size:15px">${escapeHtml(action)}</strong>
          <span style="font-size:11px;color:var(--text-dim);margin-left:8px">${escapeHtml(command.direction_label)}</span>
        </div>
        <span class="ct-result-badge skip">SCHEMA</span>
      </div>
      <div style="color:var(--text-dim);font-size:12px;margin-bottom:12px">${escapeHtml(command.description || 'Sem descrição')}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
        <div>
          <strong style="font-size:12px;color:var(--neon)">Request (${escapeHtml(action)})</strong>
          <div class="ct-schema-view">${reqFields || '<em>Sem campos</em>'}</div>
          <div style="margin-top:6px">
            <strong style="font-size:11px;color:var(--text-dim)">Payload de Exemplo:</strong>
            <div class="ct-schema-view"><pre style="margin:0">${escapeHtml(JSON.stringify(command.request_schema.sample, null, 2))}</pre></div>
          </div>
        </div>
        <div>
          <strong style="font-size:12px;color:var(--neon)">Response (${escapeHtml(action)}Response)</strong>
          <div class="ct-schema-view">${respFields || '<em>Sem campos</em>'}</div>
          <div style="margin-top:6px">
            <strong style="font-size:11px;color:var(--text-dim)">Payload de Exemplo:</strong>
            <div class="ct-schema-view"><pre style="margin:0">${escapeHtml(JSON.stringify(command.response_schema.sample, null, 2))}</pre></div>
          </div>
        </div>
      </div>
      <div style="margin-top:12px;font-size:11px;color:var(--text-dim);padding:8px;background:rgba(255,255,255,0.03);border-radius:6px">
        <strong>Nota:</strong> ${command.direction === 'C->S' ? 'Este comando é enviado pela estação para o servidor. Use a validação por log (acima) para testar.' : 'Este comando pode ser testado via API Intelbras selecionando a estação.'}
      </div>
    </div>
  `;
  area.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function ctShowResult(action, data) {
  const panel = document.getElementById('ct-result-panel');
  const area = document.getElementById('ct-result-area');
  panel.style.display = 'block';

  const apiOk = data.api_status >= 200 && data.api_status < 300;
  const schemaOk = data.schema_validation && data.schema_validation.request && data.schema_validation.request.pass !== false;
  const respSchemaOk = data.schema_validation && data.schema_validation.response && data.schema_validation.response.pass !== false;

  const statusColor = apiOk ? (respSchemaOk !== false ? 'var(--neon)' : 'var(--warning)') : 'var(--danger)';
  const statusLabel = apiOk ? (respSchemaOk !== false ? 'CONFORME' : 'RESPOSTA INVÁLIDA') : 'FALHA';

  const reqFields = (data.response_schema_fields || []).map(f =>
    `<div class="ct-field-row">
      <span class="ct-field-name">${escapeHtml(f.name)}</span>
      <span class="ct-field-type">${escapeHtml(f.type)}</span>
      ${f.required ? '<span class="ct-field-req">obrigatório</span>' : ''}
      ${f.enum && f.enum.length ? `<span class="ct-field-enum">[${f.enum.join(', ')}]</span>` : ''}
    </div>`
  ).join('');

  area.innerHTML = `
    <div class="ct-result-card">
      <div class="ct-result-header">
        <div>
          <strong style="font-size:15px">${escapeHtml(action)}</strong>
          <span style="font-size:11px;color:var(--text-dim);margin-left:8px">${escapeHtml(data.station_id)}</span>
        </div>
        <span class="ct-result-badge ${apiOk ? 'pass' : 'fail'}" style="background:${statusColor}22;color:${statusColor}">${statusLabel}</span>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:12px">
        <div>
          <strong style="font-size:12px;color:var(--neon)">Requisição</strong>
          <div class="ct-schema-view">
            <div style="margin-bottom:4px"><span style="color:var(--text-dim)">API:</span> ${escapeHtml(data.api_method || 'POST')} ${escapeHtml(data.api_url || '')}</div>
            <div style="margin-bottom:4px"><span style="color:var(--text-dim)">Status:</span> ${data.api_status || '-'}</div>
            <div><span style="color:var(--text-dim)">Payload enviado:</span></div>
            <pre style="margin:4px 0;color:var(--text)">${escapeHtml(JSON.stringify(data.payload_sent, null, 2))}</pre>
            ${data.api_error ? `<div style="color:var(--danger);margin-top:4px">${escapeHtml(data.api_error)}</div>` : ''}
          </div>
        </div>
        <div>
          <strong style="font-size:12px;color:${apiOk ? 'var(--neon)' : 'var(--danger)'}">Resposta</strong>
          <div class="ct-schema-view">
            ${data.api_response ? `<pre style="margin:0">${escapeHtml(JSON.stringify(data.api_response, null, 2))}</pre>` : '<em style="color:var(--text-dim)">Sem resposta</em>'}
          </div>
          ${respSchemaOk !== false && data.schema_validation && data.schema_validation.response ? `
            <div style="margin-top:6px">
              <strong style="font-size:11px;color:${respSchemaOk ? 'var(--neon)' : 'var(--danger)'}">
                Schema: ${respSchemaOk ? 'VÁLIDO' : 'INVÁLIDO'}
              </strong>
              ${data.schema_validation.response.errors && data.schema_validation.response.errors.length ?
                `<div style="color:var(--danger);font-size:11px">${data.schema_validation.response.errors.map(e => escapeHtml(e)).join('<br>')}</div>` : ''}
            </div>
          ` : ''}
          <div style="margin-top:6px">
            <strong style="font-size:11px;color:var(--text-dim)">Campos esperados na resposta:</strong>
            <div class="ct-schema-view" style="max-height:120px">${reqFields || '<em>Sem campos</em>'}</div>
          </div>
          <div style="margin-top:6px">
            <strong style="font-size:11px;color:var(--text-dim)">Resposta esperada (exemplo):</strong>
            <div class="ct-schema-view"><pre style="margin:0">${escapeHtml(JSON.stringify(data.expected_response_sample, null, 2))}</pre></div>
          </div>
        </div>
      </div>
    </div>
  `;
  area.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function ctTestAll() {
  const stationId = document.getElementById('ct-station-select').value;
  if (!stationId) return;

  const commands = (state.ctCommands || []).filter(c => c.direction === 'S->C' && c.has_api);
  if (!commands.length) return;

  const progress = document.getElementById('ct-progress');
  document.getElementById('ct-result-area').innerHTML = '';
  document.getElementById('ct-result-panel').style.display = 'none';

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i];
    const btn = document.querySelector(`.ct-command-btn[data-action="${cmd.action}"]`);
    progress.style.display = 'block';
    progress.innerHTML = `Testando <strong>${escapeHtml(cmd.action)}</strong>... (${i+1}/${commands.length})`;
    await ctRunTest(cmd.action, btn);
  }
  progress.style.display = 'none';
  progress.innerHTML = `<span style="color:var(--neon)">Teste concluído! ${commands.length} comandos testados.</span>`;
  progress.style.display = 'block';
  setTimeout(() => progress.style.display = 'none', 3000);
}

function ctPopulateStationSelect() {
  const sel = document.getElementById('ct-station-select');
  const current = sel.value;
  sel.innerHTML = '<option value="">Selecione uma estação...</option>';
  (state.chargepoints || []).forEach(cp => {
    const opt = document.createElement('option');
    opt.value = cp.chargeBoxId;
    opt.textContent = cp.chargeBoxId + (cp.description ? ` (${cp.description})` : '');
    sel.appendChild(opt);
  });
  sel.value = current;
}

// ===================== OCPP CHECK =====================
async function ocLoadFiles() {
  const sel = document.getElementById('oc-file-select');
  try {
    const r = await fetch('/api/v1/autocheck/files');
    const files = await r.json();
    sel.innerHTML = '<option value="">Arquivos do servidor...</option>';
    files.forEach(f => {
      const opt = document.createElement('option');
      opt.value = f.path;
      opt.textContent = `${f.name} (${(f.size / 1024 / 1024).toFixed(1)} MB)`;
      sel.appendChild(opt);
    });
  } catch (e) {
    sel.innerHTML = '<option value="">Erro ao carregar</option>';
  }
}

let ocUploadedContent = '';

function ocHandleFileUpload(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    ocUploadedContent = e.target.result;
    ocDetectedStations = [];
    const sel = document.getElementById('oc-file-select');
    // Add __upload__ option if not exists
    if (!sel.querySelector('option[value="__upload__"]')) {
      const opt = document.createElement('option');
      opt.value = '__upload__';
      opt.textContent = `📄 ${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
      sel.insertBefore(opt, sel.firstChild);
    }
    sel.value = '__upload__';
    document.getElementById('oc-file-info').style.display = 'none';
    ocPopulateStationSelect([]);
    document.getElementById('oc-scan-result').style.display = 'none';
    document.getElementById('oc-test-all-btn').style.display = 'none';
    document.getElementById('oc-results-area').innerHTML = '';
    document.getElementById('oc-empty').style.display = 'block';
    appLog(`Arquivo carregado: ${file.name} (${(file.size / 1024).toFixed(0)} KB)`, 'info');
  };
  reader.readAsText(file);
}

let ocDetectedStations = [];

function ocPopulateStationSelect(stations) {
  const sel = document.getElementById('oc-station-select');
  sel.innerHTML = '<option value="">Selecione uma estação...</option>';
  if (stations && stations.length) {
    stations.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      sel.appendChild(opt);
    });
    sel.disabled = false;
    document.getElementById('oc-scan-btn').disabled = false;
  } else {
    sel.disabled = true;
    document.getElementById('oc-scan-btn').disabled = true;
  }
  document.getElementById('oc-scan-result').style.display = 'none';
  document.getElementById('oc-results-area').innerHTML = '';
  document.getElementById('oc-empty').style.display = 'block';
}

async function ocDetectStations() {
  const filePath = document.getElementById('oc-file-select').value;
  if (!filePath && !ocUploadedContent) return;
  const btn = document.getElementById('oc-detect-btn');
  const errEl = document.getElementById('oc-error');
  errEl.style.display = 'none';
  btn.disabled = true; btn.textContent = 'DETECTANDO...';

  try {
    let r;
    if (filePath === '__upload__' && ocUploadedContent) {
      r = await fetch('/api/v1/ocppcheck/detect-stations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: ocUploadedContent }),
      });
    } else {
      r = await fetch(`/api/v1/ocppcheck/detect-stations?file=${encodeURIComponent(filePath)}`);
    }
    const data = await r.json();
    if (data.error) throw new Error(data.error);
    ocDetectedStations = data.stations || [];
    document.getElementById('oc-file-info').style.display = 'block';
    document.getElementById('oc-file-info').textContent = `Arquivo: ${data.file} | ${data.total_lines} linhas | ${ocDetectedStations.length} estações encontradas`;
    ocPopulateStationSelect(ocDetectedStations);
    appLog(`${ocDetectedStations.length} estações detectadas no arquivo`, 'info');
  } catch (e) {
    errEl.textContent = `Erro: ${e.message}`;
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'DETECTAR ESTAÇÕES';
  }
}

async function ocScan() {
  const station = document.getElementById('oc-station-select').value;
  const filePath = document.getElementById('oc-file-select').value;
  if (!station || (!filePath && !ocUploadedContent)) return;
  const btn = document.getElementById('oc-scan-btn');
  btn.disabled = true; btn.textContent = 'SCANNING...';
  document.getElementById('oc-error').style.display = 'none';
  document.getElementById('oc-empty').style.display = 'none';
  document.getElementById('oc-scan-result').style.display = 'none';
  document.getElementById('oc-results-area').innerHTML = '';

  try {
    let r;
    if (filePath === '__upload__' && ocUploadedContent) {
      r = await fetch('/api/v1/ocppcheck/scan-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ station, content: ocUploadedContent }),
      });
    } else {
      r = await fetch(`/api/v1/ocppcheck/scan?file=${encodeURIComponent(filePath)}&station=${encodeURIComponent(station)}`);
    }
    const data = await r.json();
    if (data.error) throw new Error(data.error);
    document.getElementById('oc-line-count').textContent = data.station_lines || data.parsed;
    document.getElementById('oc-msg-count').textContent = data.parsed;
    const container = document.getElementById('oc-action-buttons');
    container.innerHTML = data.actions.map(a => {
      const color = a.has_request && a.has_response ? 'var(--neon)' : 'var(--warning)';
      return `<button class="btn-neon small oc-test-btn" data-action="${escapeHtml(a.action)}" style="border-color:${color};color:${color}">
        ${escapeHtml(a.action)} (${a.count})
      </button>`;
    }).join('');
    document.getElementById('oc-scan-result').style.display = 'block';
    document.getElementById('oc-test-all-btn').style.display = 'inline-block';
    state.ocActions = data.actions;
    document.querySelectorAll('.oc-test-btn').forEach(b => {
      b.addEventListener('click', () => ocRunTest(b.dataset.action));
    });
  } catch (e) {
    document.getElementById('oc-error').textContent = `Erro: ${e.message}`;
    document.getElementById('oc-error').style.display = 'block';
    document.getElementById('oc-empty').style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'SCAN';
  }
}

async function ocRunTest(action) {
  const station = document.getElementById('oc-station-select').value;
  const filePath = document.getElementById('oc-file-select').value;
  if (!station || !filePath) return;

  const progress = document.getElementById('oc-progress');
  progress.style.display = 'block';
  progress.innerHTML = `Testando <strong>${escapeHtml(action)}</strong>...`;

  try {
    let r;
    if (filePath === '__upload__' && ocUploadedContent) {
      r = await fetch('/api/v1/ocppcheck/validate-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ station, content: ocUploadedContent, action }),
      });
    } else {
      r = await fetch(`/api/v1/ocppcheck/validate?file=${encodeURIComponent(filePath)}&station=${encodeURIComponent(station)}&action=${encodeURIComponent(action)}`);
    }
    const data = await r.json();
    if (data.error) throw new Error(data.error);
    ocShowResult(action, data);
    progress.style.display = 'none';
  } catch (e) {
    progress.innerHTML = `<span style="color:var(--danger)">Erro: ${escapeHtml(e.message)}</span>`;
    setTimeout(() => progress.style.display = 'none', 3000);
  }
}

async function ocTestAll() {
  const actions = state.ocActions || [];
  if (!actions.length) return;
  const station = document.getElementById('oc-station-select').value;
  const filePath = document.getElementById('oc-file-select').value;

  const progress = document.getElementById('oc-progress');
  document.getElementById('oc-results-area').innerHTML = '';

  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    progress.style.display = 'block';
    progress.innerHTML = `Testando <strong>${escapeHtml(a.action)}</strong>... (${i+1}/${actions.length})`;
    try {
      let r;
      if (filePath === '__upload__' && ocUploadedContent) {
        r = await fetch('/api/v1/ocppcheck/validate-upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ station, content: ocUploadedContent, action: a.action }),
        });
      } else {
        r = await fetch(`/api/v1/ocppcheck/validate?file=${encodeURIComponent(filePath)}&station=${encodeURIComponent(station)}&action=${encodeURIComponent(a.action)}`);
      }
      const data = await r.json();
      if (!data.error) ocShowResult(a.action, data);
    } catch (e) {
      progress.innerHTML += `<br><span style="color:var(--danger)">${escapeHtml(a.action)}: ${escapeHtml(e.message)}</span>`;
    }
  }
  progress.style.display = 'none';
}

function ocShowResult(action, data) {
  const area = document.getElementById('oc-results-area');
  const id = `oc-result-${action.replace(/[^a-zA-Z0-9]/g, '')}`;
  let card = document.getElementById(id);
  if (!card) {
    card = document.createElement('div');
    card.id = id;
    card.className = 'glass';
    card.style.cssText = 'margin-bottom:12px;padding:16px';
    area.appendChild(card);
  }

  const passPct = data.total ? Math.round(data.pass / data.total * 100) : 0;
  const statusColor = passPct === 100 ? 'var(--neon)' : passPct >= 50 ? 'var(--warning)' : 'var(--danger)';
  const statusLabel = passPct === 100 ? 'CONFORME' : passPct >= 50 ? 'PARCIAL' : 'NÃO CONFORME';

  const topErrors = (data.top_errors || []).map(e => `<div style="font-size:11px;color:var(--danger);padding:2px 0">${escapeHtml(e.msg)} (${e.count}x)</div>`).join('');

  card.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px">
      <div style="display:flex;align-items:center;gap:10px">
        <strong style="font-size:15px">${escapeHtml(action)}</strong>
        <span class="status-badge ${passPct === 100 ? 'status-ok' : passPct >= 50 ? 'status-warn' : 'status-err'}" style="font-size:10px">${statusLabel}</span>
      </div>
      <div style="display:flex;gap:16px;font-size:13px">
        <span>Total: <strong>${data.total}</strong></span>
        <span style="color:var(--neon)">OK: <strong>${data.pass}</strong></span>
        <span style="color:var(--danger)">Falha: <strong>${data.fail}</strong></span>
        <span style="color:var(--text-dim)">Ignorado: <strong>${data.skipped}</strong></span>
      </div>
    </div>
    <div style="margin-bottom:8px;background:rgba(0,0,0,0.3);border-radius:4px;height:6px;overflow:hidden">
      <div style="width:${passPct}%;height:100%;background:${statusColor};border-radius:4px;transition:width .5s"></div>
    </div>
    ${topErrors ? `<div style="margin-bottom:8px">${topErrors}</div>` : ''}
    <button class="btn-neon small oc-toggle-details" data-target="${id}-details" style="font-size:10px;padding:4px 12px">VER DETALHES</button>
    <div id="${id}-details" style="display:none;margin-top:10px">
      <div class="oc-detail-viewer" style="height:200px">${(data.details || []).map(i => {
        const sl = i.status === 'pass' ? 'OK' : i.status === 'fail' ? 'FAIL' : 'SKIP';
        return `<div class="oc-detail-item ${i.status}" style="font-size:11px">
          <span class="oc-ts">${escapeHtml(i.timestamp || '')}</span>
          <span class="oc-dir">${escapeHtml(i.direction || '')}</span>
          <span class="oc-status ${i.status}">${sl}</span>
          <span class="oc-err">${i.errors.length ? escapeHtml(i.errors.join('; ')) : ''}</span>
        </div>`;
      }).join('')}</div>
    </div>
  `;
  area.scrollTop = 0;

  card.querySelector('.oc-toggle-details').addEventListener('click', (e) => {
    const target = document.getElementById(e.target.dataset.target);
    target.style.display = target.style.display === 'none' ? 'block' : 'none';
    e.target.textContent = target.style.display === 'none' ? 'VER DETALHES' : 'ESCONDER DETALHES';
  });
}

// ===================== LOGIN / LOGOUT =====================
function showLogin() {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById('login-screen').classList.add('active');
  document.getElementById('loading-overlay').classList.add('hidden');
  if (state.logTimer) { clearInterval(state.logTimer); state.logTimer = null; }
}

function showDashboard() {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById('dash-screen').classList.add('active');
}

function showLoading(on) {
  document.getElementById('loading-overlay').classList.toggle('hidden', !on);
}

function logout() {
  if (state.ws) { state.ws.close(); state.ws = null; state.wsConnected = false; }
  if (state.logTimer) { clearInterval(state.logTimer); state.logTimer = null; }
  state.token = null;
  localStorage.removeItem('cve_session');
  showLogin();
}

// ===================== WEBSOCKET =====================
function connectWebSocket() {
  if (state.wsConnected) { appLog('WebSocket já conectado', 'warn'); return; }
  appLog(`Conectando WebSocket...`);
  const btn = document.getElementById('ws-connect-btn');
  btn.disabled = true; btn.textContent = 'Conectando...';

  try {
    state.ws = new WebSocket(wsUrl());
    state.ws.onopen = () => {
      state.wsConnected = true;
      appLog('WebSocket conectado!', 'info');
      document.getElementById('ws-status').className = 'ws-status online';
      document.getElementById('ws-status').textContent = 'Conectado';
      btn.textContent = 'Conectado';
      wsSendAuth(state.ws);
    };
    state.ws.onmessage = (e) => appLog(`WS: ${e.data.slice(0, 200)}`, 'info');
    state.ws.onerror = () => {
      appLog('Erro no WebSocket', 'err');
      state.wsConnected = false;
      document.getElementById('ws-status').className = 'ws-status offline';
      document.getElementById('ws-status').textContent = 'Erro';
      btn.disabled = false; btn.textContent = 'Reconectar';
    };
    state.ws.onclose = (e) => {
      state.wsConnected = false;
      appLog(`WS desconectado (${e.code})`, 'warn');
      document.getElementById('ws-status').className = 'ws-status offline';
      document.getElementById('ws-status').textContent = 'Desconectado';
      btn.disabled = false; btn.textContent = 'Conectar';
    };
  } catch (e) {
    appLog(`WS falhou: ${e.message}`, 'err');
    btn.disabled = false; btn.textContent = 'Conectar';
  }
}

// ===================== INIT =====================
async function init() {
  // Login
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const btn = document.getElementById('login-btn');
    const errEl = document.getElementById('login-error');

    btn.disabled = true; btn.textContent = 'CONECTANDO...';
    errEl.textContent = '';
    showLoading(true);

    try {
      const auth = await apiLogin(email, password);
      state.token = auth.token;
      state.tenant_uuid = auth.tenant_uuid;
      state.tenant_pk = auth.tenant_pk;
      state.user_email = email;
      localStorage.setItem('cve_session', JSON.stringify({ email, ...auth }));
      document.getElementById('user-display').textContent = email;
      showDashboard();
      await loadAllData();
      appLog('Sessão iniciada');
    } catch (err) {
      errEl.textContent = err.message;
      showLogin();
    } finally {
      btn.disabled = false; btn.textContent = 'CONECTAR';
      showLoading(false);
    }
  });

  // Logout
  document.getElementById('logout-btn').addEventListener('click', logout);

  // Sidebar navigation
  $$('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      $$('.tab-content').forEach(t => t.classList.remove('active'));
      const tab = document.getElementById('tab-' + btn.dataset.tab);
      if (tab) {
        tab.classList.add('active');
        if (btn.dataset.tab === 'overview') setTimeout(renderCharts, 50);
        if (btn.dataset.tab === 'monitor') setTimeout(monRefresh, 100);
      }
    });
  });

  // Station search
  document.getElementById('station-search').addEventListener('input', (e) => renderStationsTable(e.target.value));

  // Logs
  document.getElementById('log-source').addEventListener('change', (e) => {
    const tenantInput = document.getElementById('log-tenant');
    tenantInput.style.display = e.target.value === 'cloud' ? 'inline-block' : 'none';
  });

  document.getElementById('log-refresh-btn').addEventListener('click', () => {
    const source = document.getElementById('log-source').value;
    const tenant = document.getElementById('log-tenant').value.trim() || 'Intelbras';
    loadLogs(source, tenant);
  });

  document.getElementById('log-download-btn').addEventListener('click', async () => {
    const source = document.getElementById('log-source').value;
    const tenant = document.getElementById('log-tenant').value.trim() || 'Intelbras';
    if (source !== 'cloud') { appLog('Download disponivel apenas para Cloud', 'warn'); return; }
    try {
      const blob = await apiDownloadLogs(tenant);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `logs_${tenant}_${new Date().toISOString().slice(0,10)}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      appLog(`Logs de "${tenant}" baixados`, 'info');
    } catch (e) {
      appLog(`Download falhou: ${e.message}`, 'err');
    }
  });

  document.getElementById('log-auto-refresh').addEventListener('change', (e) => {
    if (state.logTimer) { clearInterval(state.logTimer); state.logTimer = null; }
    if (e.target.checked) {
      const source = document.getElementById('log-source').value;
      const tenant = document.getElementById('log-tenant').value.trim() || 'Intelbras';
      loadLogs(source, tenant);
      state.logTimer = setInterval(() => {
        const s = document.getElementById('log-source').value;
        const t = document.getElementById('log-tenant').value.trim() || 'Intelbras';
        loadLogs(s, t);
      }, 30000);
    }
  });

  document.getElementById('log-station-filter').addEventListener('change', applyLogFilters);
  document.getElementById('log-search').addEventListener('input', applyLogFilters);

  // AutoCheck
  const acAnalyzeBtn = document.getElementById('ac-analyze-btn');
  if (acAnalyzeBtn) acAnalyzeBtn.addEventListener('click', acAnalyze);
  const acFileSelect = document.getElementById('ac-file-select');
  if (acFileSelect) {
    acFileSelect.addEventListener('change', () => {
      document.getElementById('ac-results').style.display = 'none';
      document.getElementById('ac-empty').style.display = 'block';
    });
    acLoadFiles();
  }

  // AutoCheck Monitor
  document.getElementById('ac-start-btn').addEventListener('click', acStartMonitoring);
  document.getElementById('ac-stop-btn').addEventListener('click', () => acStopMonitoring('Parado pelo usuário'));

  // OCPP Check
  document.getElementById('oc-detect-btn').addEventListener('click', ocDetectStations);
  document.getElementById('oc-scan-btn').addEventListener('click', ocScan);
  document.getElementById('oc-test-all-btn').addEventListener('click', ocTestAll);
  document.getElementById('oc-file-upload').addEventListener('change', (e) => {
    if (e.target.files[0]) ocHandleFileUpload(e.target.files[0]);
  });
  document.getElementById('oc-file-select').addEventListener('change', () => {
    if (document.getElementById('oc-file-select').value !== '__upload__') {
      ocUploadedContent = '';
    }
    ocDetectedStations = [];
    document.getElementById('oc-file-info').style.display = 'none';
    ocPopulateStationSelect([]);
    document.getElementById('oc-scan-result').style.display = 'none';
    document.getElementById('oc-test-all-btn').style.display = 'none';
    document.getElementById('oc-results-area').innerHTML = '';
    document.getElementById('oc-empty').style.display = 'block';
  });
  ocLoadFiles();

  // Command Tester
  document.getElementById('ct-load-btn').addEventListener('click', ctLoadCommands);

  // Monitor
  document.getElementById('mon-connect-btn').addEventListener('click', monConnectWebSocket);
  document.getElementById('mon-disconnect-btn').addEventListener('click', monDisconnectWebSocket);
  document.getElementById('mon-refresh-btn').addEventListener('click', monRefresh);
  document.getElementById('mon-tenant-select').addEventListener('change', () => {
    if (state.monWSConnected) { monDisconnectWebSocket(); }
    monRefresh();
  });
  document.getElementById('mon-log-station-filter').addEventListener('change', monApplyLogFilters);
  document.getElementById('mon-log-search').addEventListener('input', monApplyLogFilters);
  monPopulateStationFilter();

  // WebSocket
  const wsBtn = document.getElementById('ws-connect-btn');
  if (wsBtn) wsBtn.addEventListener('click', connectWebSocket);

  // Check saved session
  const saved = localStorage.getItem('cve_session');
  if (saved) {
    try {
      const s = JSON.parse(saved);
      state.token = s.token;
      state.tenant_uuid = s.tenant_uuid;
      state.tenant_pk = s.tenant_pk;
      state.user_email = s.email;
      document.getElementById('user-display').textContent = s.email;
      showDashboard();
      showLoading(true);
      await fetch('/set-session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) });
      await loadAllData().finally(() => showLoading(false));
    } catch { localStorage.removeItem('cve_session'); }
  }
}

document.addEventListener('DOMContentLoaded', () => init().catch(console.error));
