const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const multer = require('multer');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const TestRunner = require('./src/testRunner');
const { generateHTML, generateCSV } = require('./src/reportGenerator');
const { parseYaml } = require('./src/yamlParser');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1 * 1024 * 1024 },
});

// In-memory store
const reports = new Map();
let currentRunner = null;
let currentTestId = null;

function broadcast(data) {
  const msg = JSON.stringify(data);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  });
}

// ── API Routes ──────────────────────────────────────────────────────────────

app.post('/api/test/start', async (req, res) => {
  if (currentRunner && currentRunner.isRunning()) {
    return res.status(409).json({ error: 'A test is already running' });
  }

  const config = req.body;

  if (!config.urls || !Array.isArray(config.urls) || config.urls.length === 0) {
    return res.status(400).json({ error: 'No URLs provided' });
  }

  const testId = uuidv4();
  currentTestId = testId;
  const collectedResults = [];

  currentRunner = new TestRunner();

  res.json({ testId, message: 'Test started' });

  broadcast({ type: 'test:start', testId, config });

  currentRunner.start(
    config,
    (result) => {
      collectedResults.push(result);
      broadcast({ type: 'test:result', result });
    },
    (summary) => {
      const reportData = {
        testId,
        config,
        results: collectedResults,
        summary,
        timestamp: new Date().toISOString(),
      };
      reports.set(testId, reportData);
      broadcast({ type: 'test:complete', testId, summary });
      currentRunner = null;
      currentTestId = null;
    },
    (err) => {
      broadcast({ type: 'test:error', error: err.message });
      currentRunner = null;
      currentTestId = null;
    }
  );
});

app.post('/api/test/stop', async (req, res) => {
  if (!currentRunner || !currentRunner.isRunning()) {
    return res.status(404).json({ error: 'No test is currently running' });
  }
  await currentRunner.stop();
  broadcast({ type: 'test:stopped' });
  res.json({ message: 'Test stopped' });
});

app.get('/api/test/status', (req, res) => {
  res.json({
    running: !!(currentRunner && currentRunner.isRunning()),
    testId: currentTestId,
  });
});

app.post('/api/config/upload-yaml', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  try {
    const content = req.file.buffer.toString('utf-8');
    const config = parseYaml(content);
    res.json(config);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/reports', (req, res) => {
  const list = Array.from(reports.entries()).map(([id, r]) => ({
    id,
    name: r.config.name || 'Unnamed',
    timestamp: r.timestamp,
    urlCount: r.config.urls.length,
    totalRequests: r.results.length,
    totalSuccess: r.summary.totalSuccess,
    totalError: r.summary.totalError,
  }));
  res.json(list.reverse());
});

app.get('/api/reports/:id/html', (req, res) => {
  const report = reports.get(req.params.id);
  if (!report) return res.status(404).json({ error: 'Report not found' });
  const html = generateHTML(report);
  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Content-Disposition', `attachment; filename="report-${req.params.id.slice(0, 8)}.html"`);
  res.send(html);
});

app.get('/api/reports/:id/csv', (req, res) => {
  const report = reports.get(req.params.id);
  if (!report) return res.status(404).json({ error: 'Report not found' });
  const csv = generateCSV(report);
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="report-${req.params.id.slice(0, 8)}.csv"`);
  res.send(csv);
});

// ── WebSocket ────────────────────────────────────────────────────────────────

wss.on('connection', (ws) => {
  ws.send(
    JSON.stringify({
      type: 'connected',
      running: !!(currentRunner && currentRunner.isRunning()),
      testId: currentTestId,
    })
  );
});

// ── Start ────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n  UI Load Test Suite`);
  console.log(`  ───────────────────────────────────`);
  console.log(`  Running at: http://localhost:${PORT}`);
  console.log(`  Press Ctrl+C to stop\n`);
});
