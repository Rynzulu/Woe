/**
 * CommonJS startup shim for Imbra / cPanel / Phusion Passenger Node.js hosting.
 * Ensures hosts configured with Entry Point `server.cjs` boot `server.js` cleanly
 * whether deployed from `cpanel-deploy/` (flat) or from the repository root.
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
    'Failed to start Luta Plan via server.cjs: server.js was not found in',
    candidates
  );
  process.exit(1);
}

import(pathToFileURL(entry).href).catch((err) => {
  console.error('Failed to start Luta Plan via server.cjs:', err);
  process.exit(1);
});
