const yaml = require('js-yaml');

function parseYaml(content) {
  const doc = yaml.load(content);

  if (!doc || !doc.urls || !Array.isArray(doc.urls)) {
    throw new Error('YAML must contain a "urls" array');
  }

  const globalSettings = doc.settings || {};

  const config = {
    name: doc.name || 'YAML Import',
    headless: globalSettings.headless !== false,
    waitUntil: globalSettings.waitUntil || 'load',
    timeout: globalSettings.timeout || 30000,
    thinkTime: globalSettings.thinkTime || 0,
    urls: doc.urls.map((entry, i) => {
      if (typeof entry === 'string') {
        return {
          url: entry,
          workers: globalSettings.workers || 1,
          iterations: globalSettings.iterations || 1,
          label: entry,
        };
      }
      if (!entry.url) throw new Error(`URL entry ${i + 1} is missing "url" field`);
      return {
        url: entry.url,
        workers: entry.workers ?? globalSettings.workers ?? 1,
        iterations: entry.iterations ?? globalSettings.iterations ?? 1,
        label: entry.label || entry.url,
      };
    }),
  };

  return config;
}

module.exports = { parseYaml };
