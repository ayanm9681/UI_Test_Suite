# UI Load Test Suite

![UI Load Test Suite demo](UI_test.gif)

A Node.js load testing tool for web UIs using Playwright + Chromium. Measures real browser performance metrics — TTFB, FCP, DOM load, full load time, resource counts — with a live web dashboard.

## Features

- **Headless or headed** — watch Chromium load pages in real browser tabs, or run silently
- **Concurrent workers** — configurable workers and iterations per URL
- **Live dashboard** — results stream in via WebSocket as each request completes
- **Charts** — avg load time, TTFB/FCP/Load comparison, timeline, pass/fail, resource counts
- **YAML config import** — define your test plan in a `.yml` file and import it via the UI
- **Downloadable reports** — HTML (with charts) and CSV formats per completed test run

## Quick Start

### Local

```bash
# 1. Install dependencies
npm install

# 2. Install Chromium (one-time)
npm run setup

# 3. Start the server
node server.js        # or: npm start (requires PowerShell execution policy — see below)
```

Open [http://localhost:3000](http://localhost:3000)

> **Windows PowerShell note:** If `npm start` gives "running scripts is disabled", either run
> `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` once, or just use `node server.js` directly.

### Docker

```bash
# Build
docker build -t ui-load-test-suite .

# Run (headed mode requires a display — use headless in Docker)
docker run -p 3000:3000 ui-load-test-suite
```

Open [http://localhost:3000](http://localhost:3000)

## Usage

### Manual URL entry

1. Enter one or more URLs in the sidebar — set **Workers** and **Iterations** per URL
2. Choose headless/headed, wait-until strategy, timeout, and think time
3. Click **Start Test** — results stream into the table and charts live
4. Click **Stop** at any time to abort
5. Download the report from the **Reports** tab once the test completes

### YAML import

Drop or click the import area to load a `.yml` config — it populates all fields automatically.

```yaml
name: "My Load Test"

settings:
  headless: true
  waitUntil: load          # load | domcontentloaded | networkidle
  timeout: 30000
  thinkTime: 500           # ms pause between iterations

urls:
  - url: "https://example.com"
    label: "Homepage"
    workers: 3
    iterations: 10

  - url: "https://example.com/about"
    label: "About Page"
    workers: 2
    iterations: 5
```

See [example-config.yml](example-config.yml) for a ready-to-use sample.

## Metrics Collected

| Metric | Description |
|---|---|
| TTFB | Time to First Byte (ms) |
| FCP | First Contentful Paint (ms) |
| DOM Content Loaded | DOMContentLoadedEvent end (ms) |
| Load Time | window.onload fired (ms) |
| Wall Time | Total elapsed time including navigation overhead (ms) |
| Resource Count | Number of sub-resources loaded |
| Transfer Size | Total compressed bytes transferred |
| HTTP Errors | Count of 4xx/5xx responses |

## Configuration Reference

| Field | Default | Description |
|---|---|---|
| `headless` | `true` | Run browser headlessly |
| `waitUntil` | `load` | When to consider navigation complete |
| `timeout` | `30000` | Max ms per page load before error |
| `thinkTime` | `0` | Ms to pause between iterations per worker |
| `workers` | `1` | Concurrent browser pages per URL |
| `iterations` | `1` | Page loads per worker |

## Project Structure

```
├── server.js                 Express + WebSocket server
├── src/
│   ├── testRunner.js         Playwright worker pool + metrics collection
│   ├── reportGenerator.js    HTML and CSV report rendering
│   └── yamlParser.js         YAML config parser
├── public/
│   ├── index.html            App shell
│   ├── app.js                Frontend logic, WebSocket client, charts
│   └── style.css             Dark-theme UI
└── example-config.yml        Sample YAML config
```

## Requirements

- Node.js 18+
- Internet access (Playwright downloads Chromium on first `npm run setup`)
- For headed mode: a display (not available in headless Docker)
