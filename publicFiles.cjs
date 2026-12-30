const fs = require('node:fs/promises');
const path = require('node:path');

// These are the only root files that should be served to a browser.
const pages = [
  'index.html', 'auth.html', 'feed.html', 'dashboard.html', 'planner.html',
  'businesses.html', 'community.html', 'offline.html'
];
const browserFiles = [
  'manifest.webmanifest', 'sw.js', 'entities.js', 'composer.js', 'live.js',
  'ui.css', 'apiClient.js', 'script.js', 'sosEngine.js', 'smooth-scroll.js',
  'auth.js', 'feed.js', 'styles.css', 'feed.css', 'auth.css'
];

async function renderPage(file, env) {
  if (!pages.includes(file)) throw new Error('Unknown public page');
  const html = await fs.readFile(path.join(__dirname, file), 'utf8');
  const address = env.PUBLIC_SITE_URL || env.RENDER_EXTERNAL_URL ||
    (env.VERCEL_PROJECT_PRODUCTION_URL && 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL);
  if (!address || !URL.canParse(address) || new URL(address).protocol !== 'https:') return html;
  const origin = new URL(address).origin;
  const url = origin + (file === 'index.html' ? '/' : '/' + file);
  return html
    .replace('content="/assets/dashboard-bridge.jpg"', 'content="' + origin + '/assets/dashboard-bridge.jpg"')
    .replace('</head>', '<link rel="canonical" href="' + url + '"><meta property="og:url" content="' + url + '"></head>');
}

async function buildPublic(output = path.join(__dirname, 'public')) {
  await fs.mkdir(output, { recursive: true });
  for (const file of pages) {
    await fs.writeFile(path.join(output, file), await renderPage(file, process.env));
  }
  for (const file of browserFiles) {
    await fs.copyFile(path.join(__dirname, file), path.join(output, file));
  }
  for (const folder of ['assets', 'fonts']) {
    await fs.cp(path.join(__dirname, folder), path.join(output, folder), {
      recursive: true, filter: source => !path.basename(source).startsWith('.')
    });
  }
  await fs.copyFile(path.join(__dirname, 'node_modules/exifr/dist/lite.umd.js'), path.join(output, 'exifr.js'));
}

if (require.main === module) {
  buildPublic().catch(err => {
    console.error('Could not build public files', err);
    process.exitCode = 1;
  });
}

module.exports = { pages, browserFiles, renderPage, buildPublic };
