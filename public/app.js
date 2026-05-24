/* ── State ── */
let ws = null;
let currentTestId = null;
let isRunning = false;
let allResults = [];
let urlCounter = 0;

const COLORS = ['#4f9cf9','#22d3ee','#a78bfa','#fb923c','#34d399','#f87171','#fbbf24','#e879f9'];

/* ── Charts ── */
let charts = {};

function initCharts() {
  const defaults = {
    responsive: true,
    animation: false,
    plugins: { legend: { labels: { color: '#94a3b8', font: { size: 11 } } } },
    scales: {
      x: { ticks: { color: '#64748b' }, grid: { color: '#1e293b' } },
      y: { ticks: { color: '#64748b' }, grid: { color: '#1e293b' } },
    },
  };

  charts.avgLoad = new Chart(document.getElementById('chartAvgLoad'), {
    type: 'bar',
    data: { labels: [], datasets: [{ label: 'Avg Load (ms)', data: [], backgroundColor: COLORS }] },
    options: { ...defaults, plugins: { ...defaults.plugins } },
  });

  charts.ttfb = new Chart(document.getElementById('chartTTFB'), {
    type: 'bar',
    data: {
      labels: [],
      datasets: [
        { label: 'TTFB', data: [], backgroundColor: '#4f9cf9' },
        { label: 'FCP',  data: [], backgroundColor: '#34d399' },
        { label: 'Load', data: [], backgroundColor: '#a78bfa' },
      ],
    },
    options: { ...defaults },
  });

  charts.timeline = new Chart(document.getElementById('chartTimeline'), {
    type: 'line',
    data: { datasets: [] },
    options: {
      ...defaults,
      scales: {
        x: { type: 'linear', title: { display: true, text: 'Request #', color: '#64748b' }, ticks: { color: '#64748b' }, grid: { color: '#1e293b' } },
        y: { title: { display: true, text: 'Load Time (ms)', color: '#64748b' }, ticks: { color: '#64748b' }, grid: { color: '#1e293b' } },
      },
    },
  });

  charts.passFail = new Chart(document.getElementById('chartPassFail'), {
    type: 'doughnut',
    data: {
      labels: ['Pass', 'Fail'],
      datasets: [{ data: [0, 0], backgroundColor: ['#34d399', '#f87171'] }],
    },
    options: { responsive: true, animation: false, plugins: { legend: { labels: { color: '#94a3b8' } } } },
  });

  charts.resources = new Chart(document.getElementById('chartResources'), {
    type: 'bar',
    data: { labels: [], datasets: [{ label: 'Avg Resources', data: [], backgroundColor: COLORS }] },
    options: { ...defaults },
  });
}

function updateCharts() {
  if (!allResults.length) return;

  const byUrl = groupByUrl(allResults);
  const labels = Object.keys(byUrl).map((u) => byUrl[u].label || shorten(u, 30));

  // Avg load time
  charts.avgLoad.data.labels = labels;
  charts.avgLoad.data.datasets[0].data = Object.values(byUrl).map((b) => avg(b.loadTimes));
  charts.avgLoad.data.datasets[0].backgroundColor = COLORS.slice(0, labels.length);
  charts.avgLoad.update();

  // TTFB / FCP / Load grouped
  charts.ttfb.data.labels = labels;
  charts.ttfb.data.datasets[0].data = Object.values(byUrl).map((b) => avg(b.ttfbs));
  charts.ttfb.data.datasets[1].data = Object.values(byUrl).map((b) => avg(b.fcps));
  charts.ttfb.data.datasets[2].data = Object.values(byUrl).map((b) => avg(b.loadTimes));
  charts.ttfb.update();

  // Timeline — one dataset per URL
  const urlKeys = Object.keys(byUrl);
  charts.timeline.data.datasets = urlKeys.map((url, i) => {
    const urlResults = allResults
      .filter((r) => r.url === url && r.status === 'success' && r.metrics?.loadTime != null);
    return {
      label: byUrl[url].label || shorten(url, 30),
      data: urlResults.map((r, seq) => ({ x: seq + 1, y: r.metrics.loadTime })),
      borderColor: COLORS[i % COLORS.length],
      backgroundColor: 'transparent',
      tension: 0.3,
      pointRadius: 3,
      pointHoverRadius: 5,
    };
  });
  charts.timeline.update();

  // Pass/Fail
  const pass = allResults.filter((r) => r.status === 'success').length;
  const fail = allResults.filter((r) => r.status === 'error').length;
  charts.passFail.data.datasets[0].data = [pass, fail];
  charts.passFail.update();

  // Resources
  charts.resources.data.labels = labels;
  charts.resources.data.datasets[0].data = Object.values(byUrl).map((b) => avg(b.resCounts));
  charts.resources.data.datasets[0].backgroundColor = COLORS.slice(0, labels.length);
  charts.resources.update();
}

/* ── WebSocket ── */
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}`);

  ws.onopen = () => log('Connected to server', 'info');

  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    handleWSMessage(msg);
  };

  ws.onclose = () => {
    log('Connection closed. Reconnecting...', 'err');
    setTimeout(connectWS, 3000);
  };
}

function handleWSMessage(msg) {
  switch (msg.type) {
    case 'connected':
      setRunning(msg.running);
      if (msg.testId) currentTestId = msg.testId;
      break;

    case 'test:start':
      currentTestId = msg.testId;
      allResults = [];
      clearResultsTable();
      setRunning(true);
      resetStats();
      log(`Test started: ${msg.config.name || 'Unnamed'} (${msg.testId.slice(0, 8)})`, 'info');
      break;

    case 'test:result':
      allResults.push(msg.result);
      appendResultRow(msg.result);
      updateStats();
      if (document.getElementById('tab-charts').classList.contains('active')) {
        updateCharts();
      }
      break;

    case 'test:complete':
      setRunning(false);
      log(`Test complete — ${msg.summary.totalRequests} requests, ${msg.summary.totalSuccess} passed, ${msg.summary.totalError} failed`, 'ok');
      updateStats();
      updateCharts();
      loadReports();
      break;

    case 'test:stopped':
      setRunning(false);
      log('Test stopped by user', 'err');
      break;

    case 'test:error':
      setRunning(false);
      log(`Error: ${msg.error}`, 'err');
      break;
  }
}

/* ── Test Control ── */
async function startTest() {
  const config = buildConfig();
  if (!config) return;

  const res = await fetch('/api/test/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  const data = await res.json();
  if (!res.ok) {
    log(`Failed to start: ${data.error}`, 'err');
    alert(data.error);
  }
}

async function stopTest() {
  const res = await fetch('/api/test/stop', { method: 'POST' });
  const data = await res.json();
  if (!res.ok) log(`Stop failed: ${data.error}`, 'err');
}

function buildConfig() {
  const urls = collectUrls();
  if (!urls.length) {
    alert('Add at least one URL before starting.');
    return null;
  }
  for (const u of urls) {
    if (!u.url || !u.url.startsWith('http')) {
      alert(`Invalid URL: "${u.url}". Must start with http:// or https://`);
      return null;
    }
  }
  return {
    name: document.getElementById('testName').value.trim() || 'Load Test',
    headless: document.getElementById('headlessToggle').checked,
    waitUntil: document.getElementById('waitUntil').value,
    timeout: parseInt(document.getElementById('timeout').value, 10) || 30000,
    thinkTime: parseInt(document.getElementById('thinkTime').value, 10) || 0,
    urls,
  };
}

/* ── URL Entries ── */
function addUrlEntry(data = {}) {
  urlCounter++;
  const id = urlCounter;
  const list = document.getElementById('urlList');
  const el = document.createElement('div');
  el.className = 'url-entry';
  el.dataset.id = id;
  el.innerHTML = `
    <div class="url-num">URL #${id}</div>
    <button class="remove-btn" onclick="removeUrl(${id})">✕</button>
    <label>
      Address
      <input type="text" class="url-input" placeholder="https://example.com" value="${escHtml(data.url || '')}" />
    </label>
    <div class="row2">
      <label>
        Workers
        <input type="number" class="workers-input" value="${data.workers || 1}" min="1" max="20" />
      </label>
      <label>
        Iterations
        <input type="number" class="iterations-input" value="${data.iterations || 5}" min="1" max="500" />
      </label>
    </div>
    <label style="margin-top:6px">
      Label (optional)
      <input type="text" class="label-input" placeholder="Homepage" value="${escHtml(data.label || '')}" />
    </label>
  `;
  list.appendChild(el);
}

function removeUrl(id) {
  const el = document.querySelector(`.url-entry[data-id="${id}"]`);
  if (el) el.remove();
  renumberUrls();
}

function renumberUrls() {
  document.querySelectorAll('.url-entry').forEach((el, i) => {
    el.querySelector('.url-num').textContent = `URL #${i + 1}`;
  });
}

function collectUrls() {
  return Array.from(document.querySelectorAll('.url-entry')).map((el) => ({
    url: el.querySelector('.url-input').value.trim(),
    workers: parseInt(el.querySelector('.workers-input').value, 10) || 1,
    iterations: parseInt(el.querySelector('.iterations-input').value, 10) || 1,
    label: el.querySelector('.label-input').value.trim(),
  }));
}

function loadUrlsFromConfig(config) {
  document.getElementById('urlList').innerHTML = '';
  urlCounter = 0;
  (config.urls || []).forEach((u) => addUrlEntry(u));
  if (config.name) document.getElementById('testName').value = config.name;
  if (config.headless !== undefined) document.getElementById('headlessToggle').checked = config.headless;
  if (config.waitUntil) document.getElementById('waitUntil').value = config.waitUntil;
  if (config.timeout) document.getElementById('timeout').value = config.timeout;
  if (config.thinkTime) document.getElementById('thinkTime').value = config.thinkTime;
}

/* ── Results Table ── */
function clearResultsTable() {
  document.getElementById('resultsBody').innerHTML = '';
}

function appendResultRow(r) {
  const tbody = document.getElementById('resultsBody');
  const m = r.metrics || {};
  const tr = document.createElement('tr');
  if (r.status === 'error') tr.classList.add('row-error');

  const loadClass = m.loadTime > 3000 ? 'slow' : m.loadTime < 1000 ? 'fast' : '';

  tr.innerHTML = `
    <td title="${escHtml(r.url)}">${escHtml(shorten(r.label || r.url, 35))}</td>
    <td>${r.worker}</td>
    <td>${r.iteration}</td>
    <td><span class="pill ${r.status}">${r.status}</span></td>
    <td class="metric">${fmtMs(m.ttfb)}</td>
    <td class="metric">${fmtMs(m.fcp)}</td>
    <td class="metric">${fmtMs(m.domContentLoaded)}</td>
    <td class="metric ${loadClass}">${fmtMs(m.loadTime)}</td>
    <td class="metric">${fmtMs(m.wallTime)}</td>
    <td>${m.resourceCount ?? '—'}</td>
    <td>${fmtBytes(m.resourceTransferSize)}</td>
    <td>${m.httpErrors > 0 ? `<span style="color:var(--danger)">${m.httpErrors}</span>` : '—'}</td>
    <td style="color:var(--muted);font-size:0.72rem">${fmtTime(r.timestamp)}</td>
  `;
  tbody.prepend(tr);
}

/* ── Stats ── */
function resetStats() {
  ['statTotal','statPass','statFail','statAvgLoad','statP95','statUrls'].forEach((id) => {
    document.getElementById(id).textContent = '0';
  });
}

function updateStats() {
  const total = allResults.length;
  const pass = allResults.filter((r) => r.status === 'success').length;
  const fail = allResults.filter((r) => r.status === 'error').length;
  const loadTimes = allResults.filter((r) => r.status === 'success' && r.metrics?.loadTime != null).map((r) => r.metrics.loadTime);
  const urls = new Set(allResults.map((r) => r.url)).size;

  document.getElementById('statTotal').textContent = total;
  document.getElementById('statPass').textContent = pass;
  document.getElementById('statFail').textContent = fail;
  document.getElementById('statAvgLoad').textContent = loadTimes.length ? avg(loadTimes) : '—';
  document.getElementById('statP95').textContent = loadTimes.length ? percentile(loadTimes, 95) : '—';
  document.getElementById('statUrls').textContent = urls || '—';
}

/* ── UI State ── */
function setRunning(running) {
  isRunning = running;
  document.getElementById('startBtn').disabled = running;
  document.getElementById('stopBtn').disabled = !running;

  const badge = document.getElementById('statusBadge');
  const dot = badge.querySelector('.dot');
  badge.className = `badge ${running ? 'running' : 'idle'}`;
  dot.className = `dot${running ? ' pulse' : ''}`;
  badge.innerHTML = `<span class="dot${running ? ' pulse' : ''}"></span> ${running ? 'Running' : 'Idle'}`;
}

function setComplete() {
  const badge = document.getElementById('statusBadge');
  badge.className = 'badge done';
  badge.innerHTML = '<span class="dot"></span> Complete';
}

/* ── Reports ── */
async function loadReports() {
  const res = await fetch('/api/reports');
  const list = await res.json();
  const container = document.getElementById('reportList');

  if (!list.length) {
    container.innerHTML = '<div class="empty-state"><div class="icon">📋</div>No completed reports yet</div>';
    return;
  }

  container.innerHTML = list.map((r) => `
    <div class="report-card">
      <div class="info">
        <div class="name">${escHtml(r.name)}</div>
        <div class="meta">${fmtTime(r.timestamp)} &nbsp;·&nbsp; ${r.urlCount} URLs &nbsp;·&nbsp; ${r.totalRequests} requests &nbsp;·&nbsp; <span style="color:var(--success)">${r.totalSuccess} pass</span> / <span style="color:var(--danger)">${r.totalError} fail</span></div>
      </div>
      <div class="actions">
        <a href="/api/reports/${r.id}/html" download class="btn btn-ghost btn-sm">HTML</a>
        <a href="/api/reports/${r.id}/csv"  download class="btn btn-ghost btn-sm">CSV</a>
      </div>
    </div>
  `).join('');
}

/* ── Log ── */
function log(msg, type = 'entry') {
  const el = document.getElementById('log');
  const div = document.createElement('div');
  div.className = `entry ${type}`;
  const ts = new Date().toLocaleTimeString();
  div.innerHTML = `<span class="ts">${ts}</span>${escHtml(msg)}`;
  el.appendChild(div);
  el.scrollTop = el.scrollHeight;
}

/* ── Tabs ── */
function initTabs() {
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
      tab.classList.add('active');
      const content = document.getElementById(`tab-${tab.dataset.tab}`);
      if (content) {
        content.classList.add('active');
        if (tab.dataset.tab === 'charts') updateCharts();
        if (tab.dataset.tab === 'reports') loadReports();
      }
    });
  });
}

/* ── YAML Upload ── */
function initYamlUpload() {
  const area = document.getElementById('uploadArea');
  const input = document.getElementById('yamlFileInput');

  area.addEventListener('click', () => input.click());

  area.addEventListener('dragover', (e) => {
    e.preventDefault();
    area.style.borderColor = 'var(--accent)';
  });
  area.addEventListener('dragleave', () => {
    area.style.borderColor = '';
  });
  area.addEventListener('drop', (e) => {
    e.preventDefault();
    area.style.borderColor = '';
    const file = e.dataTransfer.files[0];
    if (file) uploadYaml(file);
  });

  input.addEventListener('change', () => {
    if (input.files[0]) uploadYaml(input.files[0]);
    input.value = '';
  });
}

async function uploadYaml(file) {
  const fd = new FormData();
  fd.append('file', file);
  try {
    const res = await fetch('/api/config/upload-yaml', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    loadUrlsFromConfig(data);
    log(`Imported YAML: ${file.name} (${data.urls.length} URLs)`, 'ok');
  } catch (err) {
    log(`YAML import failed: ${err.message}`, 'err');
    alert(`YAML import failed: ${err.message}`);
  }
}

/* ── Helpers ── */
function groupByUrl(results) {
  const map = {};
  for (const r of results) {
    if (!map[r.url]) map[r.url] = { label: r.label || r.url, loadTimes: [], ttfbs: [], fcps: [], resCounts: [] };
    if (r.status === 'success' && r.metrics) {
      if (r.metrics.loadTime != null) map[r.url].loadTimes.push(r.metrics.loadTime);
      if (r.metrics.ttfb != null)     map[r.url].ttfbs.push(r.metrics.ttfb);
      if (r.metrics.fcp != null)      map[r.url].fcps.push(r.metrics.fcp);
      if (r.metrics.resourceCount != null) map[r.url].resCounts.push(r.metrics.resourceCount);
    }
  }
  return map;
}

function avg(arr) {
  if (!arr.length) return 0;
  return Math.round(arr.reduce((a, b) => a + b, 0) / arr.length);
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.ceil((p / 100) * sorted.length) - 1];
}

function fmtMs(val) {
  return val != null ? `${val}ms` : '—';
}

function fmtBytes(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / 1048576).toFixed(1)}MB`;
}

function fmtTime(iso) {
  return new Date(iso).toLocaleString();
}

function shorten(str, max) {
  return str.length > max ? str.slice(0, max - 1) + '…' : str;
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ── Init ── */
document.addEventListener('DOMContentLoaded', () => {
  initCharts();
  initTabs();
  initYamlUpload();
  connectWS();
  loadReports();

  // Add default URL entry
  addUrlEntry({ url: '', workers: 2, iterations: 5 });

  document.getElementById('addUrlBtn').addEventListener('click', () => addUrlEntry());
  document.getElementById('startBtn').addEventListener('click', startTest);
  document.getElementById('stopBtn').addEventListener('click', stopTest);
});
