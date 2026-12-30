const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const fixture = require('./smoke');
const { buildPublic, pages, browserFiles } = require('./publicFiles.cjs');
const bundle = require('./vercel.json').functions['server.js'].includeFiles;

async function test() {
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'yatrika-public-'));
  try {
    await buildPublic(output);
    for (const file of [...pages, ...browserFiles, 'assets/yatrika.svg', 'exifr.js',
      'assets/maps/leaflet/leaflet.js', 'fonts/OggText-Medium.woff2']) {
      assert((await fs.stat(path.join(output, file))).size > 0, file);
      const source = file === 'exifr.js' ? 'node_modules/exifr/dist/lite.umd.js' : file;
      if (path.posix.matchesGlob) assert(path.posix.matchesGlob(source, bundle), source + ' missing from Express bundle');
    }
    for (const file of ['.env', 'server.js', 'package.json', 'db.json', 'node_modules']) {
      await assert.rejects(fs.access(path.join(output, file)), {code:'ENOENT'});
    }
  } finally {
    await fs.rm(output, {recursive:true, force:true});
  }

  let connections = 0;
  const app = await fixture({
    production:true, serverless:true, onConnect:async () => {
      connections++;
      if (connections === 1) throw new Error('Simulated database outage');
      await new Promise(resolve=>setTimeout(resolve,30));
    }
  });
  try {
    for (const route of ['/', '/favicon.ico', '/index.html', '/auth.html', '/assets/appearance.css']) {
      assert.equal((await fetch(app.origin+route)).status,200,route);
    }
    assert.equal(connections,0);
    await app.api('health',undefined,null,503);
    const health = await Promise.all(Array.from({length:8},()=>app.api('health')));
    assert(health.every(result=>result.status==='ok'));
    const member = await app.signup('mountains');
    assert.equal((await app.api('auth/me',undefined,member.token)).username,member.username);
    assert.equal(connections,2);
  } finally { app.server.close(); }

  const unconfigured = await fixture({serverless:true,missingSecret:true});
  try {
    assert.equal((await fetch(unconfigured.origin+'/')).status,200);
    await unconfigured.api('health',undefined,null,503);
    await unconfigured.api('auth/login',{},null,503);
  } finally { unconfigured.server.close(); }
  console.log('PASS Vercel static build, callable handler, database retry, concurrent startup and account session');
}

test().catch(err=>{ console.error(err); process.exitCode=1; });
