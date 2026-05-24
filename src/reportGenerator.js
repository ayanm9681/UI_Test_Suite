function generateCSV(report) {
  const header = [
    'URL',
    'Label',
    'Worker',
    'Iteration',
    'Timestamp',
    'Status',
    'TTFB (ms)',
    'FCP (ms)',
    'DOM Content Loaded (ms)',
    'Load Time (ms)',
    'Wall Time (ms)',
    'Resource Count',
    'Transfer Size (bytes)',
    'HTTP Responses',
    'HTTP Errors',
    'Error',
  ];

  const rows = report.results.map((r) => {
    const m = r.metrics || {};
    return [
      r.url,
      r.label || r.url,
      r.worker,
      r.iteration,
      r.timestamp,
      r.status,
      m.ttfb ?? '',
      m.fcp ?? '',
      m.domContentLoaded ?? '',
      m.loadTime ?? '',
      m.wallTime ?? '',
      m.resourceCount ?? '',
      m.resourceTransferSize ?? '',
      m.httpResponses ?? '',
      m.httpErrors ?? '',
      r.error || '',
    ]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(',');
  });

  return [header.join(','), ...rows].join('\r\n');
}

function generateHTML(report) {
  const { config, results, summary, timestamp } = report;

  const urlColors = [
    '#4f9cf9', '#22d3ee', '#a78bfa', '#fb923c', '#34d399',
    '#f87171', '#fbbf24', '#e879f9',
  ];

  const urlLabels = summary.urlSummaries.map((u) => u.label || u.url);

  const avgLoadChartData = JSON.stringify({
    labels: urlLabels,
    datasets: [
      {
        label: 'Avg Load Time (ms)',
        data: summary.urlSummaries.map((u) => u.avgLoadTime),
        backgroundColor: urlColors.slice(0, summary.urlSummaries.length),
      },
    ],
  });

  const p95ChartData = JSON.stringify({
    labels: urlLabels,
    datasets: [
      {
        label: 'P95 Load Time (ms)',
        data: summary.urlSummaries.map((u) => u.p95LoadTime),
        backgroundColor: urlColors.slice(0, summary.urlSummaries.length).map((c) => c + 'bb'),
      },
    ],
  });

  const timelineDatasets = summary.urlSummaries.map((u, i) => {
    const urlResults = results
      .filter((r) => r.url === u.url && r.status === 'success' && r.metrics.loadTime != null)
      .map((r, seq) => ({ x: seq + 1, y: r.metrics.loadTime }));
    return {
      label: u.label || u.url,
      data: urlResults,
      borderColor: urlColors[i % urlColors.length],
      backgroundColor: 'transparent',
      tension: 0.3,
      pointRadius: 3,
    };
  });

  const timelineData = JSON.stringify({
    datasets: timelineDatasets,
  });

  const summaryRows = summary.urlSummaries
    .map(
      (u) => `
    <tr>
      <td title="${u.url}">${truncate(u.label || u.url, 50)}</td>
      <td>${u.totalRequests}</td>
      <td class="success">${u.success}</td>
      <td class="error">${u.error}</td>
      <td>${fmt(u.avgTtfb)}</td>
      <td>${fmt(u.avgFcp)}</td>
      <td>${fmt(u.avgLoadTime)}</td>
      <td>${fmt(u.minLoadTime)}</td>
      <td>${fmt(u.maxLoadTime)}</td>
      <td>${fmt(u.p95LoadTime)}</td>
    </tr>`
    )
    .join('');

  const resultRows = results
    .map(
      (r) => `
    <tr class="${r.status === 'error' ? 'row-error' : ''}">
      <td title="${r.url}">${truncate(r.label || r.url, 40)}</td>
      <td>${r.worker}</td>
      <td>${r.iteration}</td>
      <td>${r.timestamp.replace('T', ' ').replace('Z', '')}</td>
      <td class="${r.status === 'error' ? 'error' : 'success'}">${r.status}</td>
      <td>${fmt(r.metrics?.ttfb)}</td>
      <td>${fmt(r.metrics?.fcp)}</td>
      <td>${fmt(r.metrics?.domContentLoaded)}</td>
      <td>${fmt(r.metrics?.loadTime)}</td>
      <td>${r.metrics?.resourceCount ?? '-'}</td>
      <td>${fmtBytes(r.metrics?.resourceTransferSize)}</td>
      <td>${r.error ? `<span class="error" title="${escHtml(r.error)}">Error</span>` : '-'}</td>
    </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Load Test Report — ${escHtml(config.name || 'Unnamed')}</title>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, sans-serif; background: #0f1117; color: #e2e8f0; line-height: 1.5; }
  .container { max-width: 1400px; margin: 0 auto; padding: 24px; }
  h1 { font-size: 1.8rem; font-weight: 700; color: #4f9cf9; margin-bottom: 4px; }
  h2 { font-size: 1.2rem; font-weight: 600; color: #94a3b8; margin: 32px 0 16px; border-bottom: 1px solid #1e293b; padding-bottom: 8px; }
  .meta { color: #64748b; font-size: 0.85rem; margin-bottom: 24px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 16px; margin-bottom: 32px; }
  .card { background: #1e293b; border-radius: 10px; padding: 20px; text-align: center; border: 1px solid #334155; }
  .card .val { font-size: 2rem; font-weight: 700; color: #4f9cf9; }
  .card .lbl { font-size: 0.75rem; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; margin-top: 4px; }
  .charts { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 32px; }
  .chart-box { background: #1e293b; border-radius: 10px; padding: 20px; border: 1px solid #334155; }
  .chart-box canvas { max-height: 280px; }
  .chart-box.wide { grid-column: 1 / -1; }
  table { width: 100%; border-collapse: collapse; font-size: 0.82rem; background: #1e293b; border-radius: 10px; overflow: hidden; border: 1px solid #334155; }
  th { background: #0f172a; color: #94a3b8; text-align: left; padding: 10px 12px; font-weight: 600; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.04em; white-space: nowrap; }
  td { padding: 8px 12px; border-bottom: 1px solid #1e293b; vertical-align: middle; }
  tr:last-child td { border-bottom: none; }
  tr:hover td { background: #0f172a44; }
  .row-error td { background: #7f1d1d18; }
  .success { color: #34d399; }
  .error { color: #f87171; }
  @media (max-width: 800px) { .charts { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="container">
  <h1>UI Load Test Report</h1>
  <div class="meta">
    <strong>Test:</strong> ${escHtml(config.name || 'Unnamed')} &nbsp;|&nbsp;
    <strong>Run at:</strong> ${timestamp} &nbsp;|&nbsp;
    <strong>Mode:</strong> ${config.headless ? 'Headless' : 'Headed'} &nbsp;|&nbsp;
    <strong>Wait Until:</strong> ${config.waitUntil || 'load'}
  </div>

  <div class="cards">
    <div class="card"><div class="val">${summary.totalRequests}</div><div class="lbl">Total Requests</div></div>
    <div class="card"><div class="val success">${summary.totalSuccess}</div><div class="lbl">Passed</div></div>
    <div class="card"><div class="val error">${summary.totalError}</div><div class="lbl">Failed</div></div>
    <div class="card"><div class="val">${fmt(summary.avgLoadTime)}<span style="font-size:1rem;color:#64748b">ms</span></div><div class="lbl">Avg Load Time</div></div>
    <div class="card"><div class="val">${fmt(summary.p95LoadTime)}<span style="font-size:1rem;color:#64748b">ms</span></div><div class="lbl">P95 Load Time</div></div>
    <div class="card"><div class="val">${summary.urlSummaries.length}</div><div class="lbl">URLs Tested</div></div>
  </div>

  <div class="charts">
    <div class="chart-box">
      <h2 style="margin-top:0">Avg Load Time per URL</h2>
      <canvas id="avgChart"></canvas>
    </div>
    <div class="chart-box">
      <h2 style="margin-top:0">P95 Load Time per URL</h2>
      <canvas id="p95Chart"></canvas>
    </div>
    <div class="chart-box wide">
      <h2 style="margin-top:0">Load Time Over Iterations</h2>
      <canvas id="timelineChart"></canvas>
    </div>
  </div>

  <h2>Per-URL Summary</h2>
  <table>
    <thead>
      <tr>
        <th>URL / Label</th><th>Total</th><th>Pass</th><th>Fail</th>
        <th>Avg TTFB</th><th>Avg FCP</th><th>Avg Load</th>
        <th>Min Load</th><th>Max Load</th><th>P95 Load</th>
      </tr>
    </thead>
    <tbody>${summaryRows}</tbody>
  </table>

  <h2>All Results</h2>
  <table>
    <thead>
      <tr>
        <th>URL / Label</th><th>Worker</th><th>Iter</th><th>Timestamp</th><th>Status</th>
        <th>TTFB</th><th>FCP</th><th>DOM CL</th><th>Load Time</th>
        <th>Resources</th><th>Transfer</th><th>Error</th>
      </tr>
    </thead>
    <tbody>${resultRows}</tbody>
  </table>
</div>

<script>
const avgData = ${avgLoadChartData};
const p95Data = ${p95ChartData};
const timelineData = ${timelineData};

const chartDefaults = {
  responsive: true,
  plugins: { legend: { labels: { color: '#94a3b8' } } },
  scales: {
    x: { ticks: { color: '#64748b' }, grid: { color: '#1e293b' } },
    y: { ticks: { color: '#64748b' }, grid: { color: '#1e293b' } },
  },
};

new Chart(document.getElementById('avgChart'), { type: 'bar', data: avgData, options: { ...chartDefaults, plugins: { ...chartDefaults.plugins, title: { display: false } } } });
new Chart(document.getElementById('p95Chart'), { type: 'bar', data: p95Data, options: chartDefaults });
new Chart(document.getElementById('timelineChart'), {
  type: 'line',
  data: timelineData,
  options: {
    ...chartDefaults,
    scales: {
      x: { type: 'linear', title: { display: true, text: 'Request #', color: '#64748b' }, ticks: { color: '#64748b' }, grid: { color: '#1e293b' } },
      y: { title: { display: true, text: 'Load Time (ms)', color: '#64748b' }, ticks: { color: '#64748b' }, grid: { color: '#1e293b' } },
    },
  },
});
</script>
</body>
</html>`;
}

function fmt(val) {
  return val != null ? val : '-';
}

function fmtBytes(bytes) {
  if (bytes == null || bytes === 0) return '-';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

function truncate(str, max) {
  return str.length > max ? str.slice(0, max - 1) + '…' : str;
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = { generateHTML, generateCSV };
