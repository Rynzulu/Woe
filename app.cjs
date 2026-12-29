/**
 * CommonJS startup shim for cPanel / Phusion Passenger Node.js hosting.
 * Select `app.cjs` (or `server.cjs` / `server.js`) as the Application Startup File.
 */
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

process.env.NODE_ENV = process.env.NODE_ENV || 'production';

const candidates = [
  path.join(__dirname, 'server.js'),
  path.join(__dirname, 'cpanel-deploy', 'server.js'),
];
const entry = candidates.find((p) => fs.existsSync(p));

if (!entry) {
  console.error(
    'Failed to start Luta Plan via app.cjs: server.js was not found in',
    candidates
  );
  process.exit(1);
}

import(pathToFileURL(entry).href).catch((err) => {
  console.error('Failed to start Luta Plan via app.cjs:', err);
  process.exit(1);
});
