import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const skillsDir = path.join(root, 'skills');
export const exampleDir = path.join(root, 'examples', 'focus-timer-source');
export const BUILTIN_IDS = ['java-studio', 'python-studio', 'chinese-chess', 'junqi-flip'];

export function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `qimu-${prefix}-`));
}

export function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function readManifest(id, overrides = {}) {
  const raw = JSON.parse(fs.readFileSync(path.join(skillsDir, id, 'manifest.json'), 'utf8'));
  return { ...raw, ...overrides };
}

function collectFiles(dir, base = dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(absolute, base, files);
    else if (entry.isFile()) files.push({ name: path.relative(base, absolute).replaceAll('\\', '/'), data: fs.readFileSync(absolute) });
  }
  return files;
}

export function makeZipBuffer(files) {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(files)) {
    zip.addFile(name, Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8'));
  }
  return zip.toBuffer();
}

export function exampleManifest(overrides = {}) {
  return {
    ...JSON.parse(fs.readFileSync(path.join(exampleDir, 'manifest.json'), 'utf8')),
    ...overrides
  };
}

export function exampleFiles(overrides = {}) {
  return {
    'manifest.json': JSON.stringify(exampleManifest(overrides), null, 2),
    'index.html': fs.readFileSync(path.join(exampleDir, 'index.html')),
    'style.css': fs.readFileSync(path.join(exampleDir, 'style.css')),
    'app.js': fs.readFileSync(path.join(exampleDir, 'app.js'))
  };
}

export function writeZip(target, files, { prefix = '' } = {}) {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(files)) {
    zip.addFile(prefix + name, Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8'));
  }
  zip.writeZip(target);
  return target;
}

/** Build a schema-v2 GitHub-style catalog from local skills. */
export async function buildCatalog({ ids = BUILTIN_IDS, overrides = {} } = {}) {
  const packages = new Map();
  const skills = [];
  for (const id of ids) {
    const manifest = readManifest(id, overrides[id] || {});
    const folder = overrides[id]?.__dir || path.join(skillsDir, id);
    delete manifest.__dir;
    const files = Object.fromEntries(collectFiles(folder).map((file) => [file.name, file.data]));
    files['manifest.json'] = JSON.stringify(manifest, null, 2);
    const buffer = makeZipBuffer(files);
    const relative = `packages/${manifest.id}-${manifest.version}.zip`;
    packages.set(relative, buffer);
    skills.push({
      id: manifest.id,
      manifest,
      package: { path: relative, size: buffer.length, sha256: sha256(buffer) }
    });
  }
  return {
    catalog: {
      schemaVersion: 2,
      repository: 'https://github.com/Zirsn/qimu-workbench',
      updatedAt: '2026-12-25T00:00:00.000Z',
      skills
    },
    packages
  };
}

/** Local loopback catalog server for tests (the catalog service explicitly allows HTTP on loopback). */
export async function startCatalogServer({ catalog, packages } = {}) {
  const fixture = catalog ? { catalog, packages: packages || new Map() } : await buildCatalog();
  const state = {
    catalog: fixture.catalog,
    packages: fixture.packages,
    catalogHits: 0,
    packageHits: 0,
    requests: [],
    failCatalog: false,
    failPackages: false,
    packageDelayMs: 0
  };
  const server = http.createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    state.requests.push(pathname);
    if (pathname === '/skills/catalog.json') {
      state.catalogHits += 1;
      if (state.failCatalog) {
        res.writeHead(503, { 'content-type': 'text/plain' });
        res.end('offline');
        return;
      }
      const body = Buffer.from(JSON.stringify(state.catalog));
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': body.length });
      res.end(body);
      return;
    }
    if (pathname.startsWith('/skills/packages/')) {
      state.packageHits += 1;
      if (state.failPackages) {
        res.writeHead(502, { 'content-type': 'text/plain' });
        res.end('bad gateway');
        return;
      }
      if (state.packageDelayMs) await new Promise((resolve) => setTimeout(resolve, state.packageDelayMs));
      const buffer = state.packages.get(pathname.slice('/skills/'.length));
      if (!buffer) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/zip', 'content-length': buffer.length });
      res.end(buffer);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    catalogUrl: `${origin}/skills/catalog.json`,
    state,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    })
  };
}
