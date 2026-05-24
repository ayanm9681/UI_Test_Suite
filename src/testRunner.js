const { chromium } = require('playwright');

class TestRunner {
  constructor() {
    this._running = false;
    this._browser = null;
    this._stopRequested = false;
    this._results = [];
  }

  isRunning() {
    return this._running;
  }

  async stop() {
    this._stopRequested = true;
    if (this._browser) {
      await this._browser.close().catch(() => {});
      this._browser = null;
    }
    this._running = false;
  }

  async start(config, onResult, onComplete, onError) {
    this._running = true;
    this._stopRequested = false;
    this._results = [];

    try {
      this._browser = await chromium.launch({
        headless: config.headless !== false,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });

      const workerTasks = [];

      for (const urlConfig of config.urls) {
        const { url, workers = 1, iterations = 1, label } = urlConfig;
        for (let w = 1; w <= workers; w++) {
          workerTasks.push(
            this._runWorker({ url, label, workerIndex: w, iterations, config, onResult })
          );
        }
      }

      await Promise.allSettled(workerTasks);

      if (this._browser) {
        await this._browser.close().catch(() => {});
        this._browser = null;
      }

      this._running = false;
      onComplete(this._computeSummary());
    } catch (err) {
      this._running = false;
      if (this._browser) {
        await this._browser.close().catch(() => {});
        this._browser = null;
      }
      onError(err);
    }
  }

  async _runWorker({ url, label, workerIndex, iterations, config, onResult }) {
    let context;
    try {
      context = await this._browser.newContext({
        ignoreHTTPSErrors: true,
        viewport: { width: 1280, height: 800 },
      });
    } catch {
      return;
    }

    for (let iter = 1; iter <= iterations; iter++) {
      if (this._stopRequested) break;

      const page = await context.newPage();
      const result = {
        url,
        label: label || url,
        worker: workerIndex,
        iteration: iter,
        timestamp: new Date().toISOString(),
        status: 'success',
        metrics: null,
        error: null,
      };

      try {
        const startTime = Date.now();

        // Collect resource timing
        const resourceTimings = [];
        page.on('response', (response) => {
          resourceTimings.push({
            url: response.url(),
            status: response.status(),
            size: parseInt(response.headers()['content-length'] || '0', 10),
          });
        });

        await page.goto(url, {
          waitUntil: config.waitUntil || 'load',
          timeout: config.timeout || 30000,
        });

        const wallTime = Date.now() - startTime;

        const metrics = await page.evaluate(() => {
          const nav = performance.getEntriesByType('navigation')[0];
          const paintEntries = performance.getEntriesByType('paint');
          const resources = performance.getEntriesByType('resource');

          const fcp = paintEntries.find((p) => p.name === 'first-contentful-paint');

          const resourceStats = resources.reduce(
            (acc, r) => {
              acc.count++;
              acc.transferSize += r.transferSize || 0;
              acc.encodedSize += r.encodedBodySize || 0;
              return acc;
            },
            { count: 0, transferSize: 0, encodedSize: 0 }
          );

          return {
            ttfb: nav ? Math.round(nav.responseStart - nav.requestStart) : null,
            domContentLoaded: nav
              ? Math.round(nav.domContentLoadedEventEnd - nav.startTime)
              : null,
            loadTime: nav ? Math.round(nav.loadEventEnd - nav.startTime) : null,
            fcp: fcp ? Math.round(fcp.startTime) : null,
            resourceCount: resourceStats.count,
            resourceTransferSize: resourceStats.transferSize,
            resourceEncodedSize: resourceStats.encodedSize,
          };
        });

        result.metrics = {
          ...metrics,
          wallTime,
          httpResponses: resourceTimings.length,
          httpErrors: resourceTimings.filter((r) => r.status >= 400).length,
        };
      } catch (err) {
        result.status = 'error';
        result.error = err.message;
        result.metrics = {
          ttfb: null,
          domContentLoaded: null,
          loadTime: null,
          fcp: null,
          wallTime: null,
          resourceCount: 0,
          resourceTransferSize: 0,
          resourceEncodedSize: 0,
          httpResponses: 0,
          httpErrors: 0,
        };
      } finally {
        await page.close().catch(() => {});
      }

      this._results.push(result);
      onResult(result);

      // Think time between iterations
      if (config.thinkTime > 0 && iter < iterations && !this._stopRequested) {
        await this._sleep(config.thinkTime);
      }
    }

    await context.close().catch(() => {});
  }

  _computeSummary() {
    const byUrl = {};

    for (const r of this._results) {
      if (!byUrl[r.url]) {
        byUrl[r.url] = { label: r.label, url: r.url, success: 0, error: 0, loadTimes: [], ttfbs: [], fcps: [] };
      }
      const bucket = byUrl[r.url];
      if (r.status === 'success') {
        bucket.success++;
        if (r.metrics.loadTime != null) bucket.loadTimes.push(r.metrics.loadTime);
        if (r.metrics.ttfb != null) bucket.ttfbs.push(r.metrics.ttfb);
        if (r.metrics.fcp != null) bucket.fcps.push(r.metrics.fcp);
      } else {
        bucket.error++;
      }
    }

    const urlSummaries = Object.values(byUrl).map((b) => ({
      url: b.url,
      label: b.label,
      totalRequests: b.success + b.error,
      success: b.success,
      error: b.error,
      avgLoadTime: avg(b.loadTimes),
      minLoadTime: min(b.loadTimes),
      maxLoadTime: max(b.loadTimes),
      p95LoadTime: percentile(b.loadTimes, 95),
      avgTtfb: avg(b.ttfbs),
      avgFcp: avg(b.fcps),
    }));

    const allLoadTimes = this._results
      .filter((r) => r.status === 'success' && r.metrics.loadTime != null)
      .map((r) => r.metrics.loadTime);

    return {
      totalRequests: this._results.length,
      totalSuccess: this._results.filter((r) => r.status === 'success').length,
      totalError: this._results.filter((r) => r.status === 'error').length,
      avgLoadTime: avg(allLoadTimes),
      p95LoadTime: percentile(allLoadTimes, 95),
      urlSummaries,
    };
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

function avg(arr) {
  if (!arr.length) return null;
  return Math.round(arr.reduce((a, b) => a + b, 0) / arr.length);
}

function min(arr) {
  if (!arr.length) return null;
  return Math.min(...arr);
}

function max(arr) {
  if (!arr.length) return null;
  return Math.max(...arr);
}

function percentile(arr, p) {
  if (!arr.length) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

module.exports = TestRunner;
