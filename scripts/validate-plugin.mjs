#!/usr/bin/env node
// Local offline plugin validator for CI.
//
// The official `orca plugin validate` command ships inside the Orca desktop
// app and is not available on hosted CI runners. This script embeds a copy of
// the official manifest schema (scripts/orca-plugin.v2.schema.json) and runs a
// dependency-free subset JSON-Schema validation plus packaging, LF, capability
// and panel-network safety checks. Locally we still run the real
// `orca plugin validate .`.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const schema = JSON.parse(readFileSync(join(root, 'scripts', 'orca-plugin.v2.schema.json'), 'utf8'));
const manifestPath = join(root, 'orca-plugin.json');
const manifestRaw = readFileSync(manifestPath, 'utf8');
const manifest = JSON.parse(manifestRaw);

const errors = [];
const warnings = [];
const fail = (msg) => errors.push(msg);

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

function matchesType(value, type) {
  const actual = typeOf(value);
  if (type === 'number') return actual === 'number' || actual === 'integer';
  return actual === type;
}

function resolveRef(ref) {
  if (!ref.startsWith('#/')) return null;
  let node = schema;
  for (const part of ref.slice(2).split('/')) {
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    if (node === null || typeof node !== 'object' || !(key in node)) return null;
    node = node[key];
  }
  return node;
}

function validateSchema(value, node, path, rootSchema) {
  if (node === true || node === undefined) return;
  if (node === false) {
    fail(`${path}: schema forbids any value`);
    return;
  }
  if (node.$ref) {
    const target = resolveRef(node.$ref);
    if (!target) {
      fail(`${path}: unresolved schema $ref ${node.$ref}`);
      return;
    }
    validateSchema(value, target, path, rootSchema);
    return;
  }
  if (Array.isArray(node.allOf)) {
    for (const sub of node.allOf) validateSchema(value, sub, path, rootSchema);
  }
  if (Array.isArray(node.anyOf)) {
    const ok = node.anyOf.some((sub) => {
      const before = errors.length;
      validateSchema(value, sub, path, rootSchema);
      const passed = errors.length === before;
      errors.length = before;
      return passed;
    });
    if (!ok) fail(`${path}: does not match anyOf`);
  }
  if (Array.isArray(node.oneOf)) {
    let matches = 0;
    for (const sub of node.oneOf) {
      const before = errors.length;
      validateSchema(value, sub, path, rootSchema);
      if (errors.length === before) matches += 1;
      errors.length = before;
    }
    if (matches !== 1) fail(`${path}: expected exactly one oneOf match, got ${matches}`);
  }
  if (node.type !== undefined) {
    const allowed = Array.isArray(node.type) ? node.type : [node.type];
    if (!allowed.some((t) => matchesType(value, t))) {
      fail(`${path}: expected type ${allowed.join('|')}, got ${typeOf(value)}`);
      return;
    }
  }
  if (node.const !== undefined && JSON.stringify(value) !== JSON.stringify(node.const)) {
    fail(`${path}: expected const ${JSON.stringify(node.const)}, got ${JSON.stringify(value)}`);
  }
  if (Array.isArray(node.enum) && !node.enum.some((item) => JSON.stringify(item) === JSON.stringify(value))) {
    fail(`${path}: value ${JSON.stringify(value)} is not one of the schema enum values`);
  }
  if (typeof value === 'string') {
    if (typeof node.minLength === 'number' && value.length < node.minLength) {
      fail(`${path}: string shorter than ${node.minLength}`);
    }
    if (typeof node.maxLength === 'number' && value.length > node.maxLength) {
      fail(`${path}: string longer than ${node.maxLength}`);
    }
    if (typeof node.pattern === 'string') {
      let pattern = null;
      try {
        pattern = new RegExp(node.pattern, 'u');
      } catch {
        pattern = null;
      }
      if (pattern && !pattern.test(value)) {
        fail(`${path}: does not match pattern ${node.pattern}`);
      }
    }
  }
  if (typeof value === 'number') {
    if (typeof node.minimum === 'number' && value < node.minimum) {
      fail(`${path}: below minimum ${node.minimum}`);
    }
    if (typeof node.maximum === 'number' && value > node.maximum) {
      fail(`${path}: above maximum ${node.maximum}`);
    }
  }
  if (Array.isArray(value)) {
    if (typeof node.minItems === 'number' && value.length < node.minItems) {
      fail(`${path}: fewer than ${node.minItems} items`);
    }
    if (typeof node.maxItems === 'number' && value.length > node.maxItems) {
      fail(`${path}: more than ${node.maxItems} items`);
    }
    if (node.items !== undefined) {
      value.forEach((entry, index) => validateSchema(entry, node.items, `${path}[${index}]`, rootSchema));
    }
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    if (Array.isArray(node.required)) {
      for (const key of node.required) {
        if (!(key in value)) fail(`${path}: missing required property "${key}"`);
      }
    }
    const properties = node.properties || {};
    for (const [key, child] of Object.entries(value)) {
      const childPath = `${path}.${key}`;
      if (key in properties) {
        validateSchema(child, properties[key], childPath, rootSchema);
      } else if (node.additionalProperties === false) {
        fail(`${path}: unexpected property "${key}"`);
      } else if (node.additionalProperties && typeof node.additionalProperties === 'object') {
        validateSchema(child, node.additionalProperties, childPath, rootSchema);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 1. Schema validation (offline copy of the official manifest schema)
// ---------------------------------------------------------------------------

validateSchema(manifest, schema, 'manifest', schema);

// ---------------------------------------------------------------------------
// 2. Packaging limits and referenced files
// ---------------------------------------------------------------------------

const MiB = 1024 * 1024;
const MAX_ENTRY_BYTES = 10 * MiB;
const MAX_FILES = 2000;
const MAX_TOTAL_BYTES = 50 * MiB;

function safeRelativePath(pathValue, label) {
  if (typeof pathValue !== 'string' || pathValue.length === 0) {
    fail(`${label}: empty path`);
    return null;
  }
  if (pathValue.includes('\\')) {
    fail(`${label}: path must use forward slashes: ${pathValue}`);
    return null;
  }
  if (pathValue.startsWith('/') || /^[A-Za-z]:/.test(pathValue)) {
    fail(`${label}: path must be relative: ${pathValue}`);
    return null;
  }
  if (pathValue.split('/').some((part) => part === '..' || part === '.')) {
    fail(`${label}: path must not contain traversal segments: ${pathValue}`);
    return null;
  }
  return pathValue;
}

const referencedEntries = [];
if (typeof manifest.main === 'string') referencedEntries.push({ label: 'main', path: manifest.main, limit: MAX_ENTRY_BYTES });
for (const panel of manifest.contributes?.panels || []) {
  referencedEntries.push({
    label: `panel ${panel.id}`,
    path: panel.entry,
    limit: MAX_ENTRY_BYTES
  });
}

for (const entry of referencedEntries) {
  const rel = safeRelativePath(entry.path, entry.label);
  if (!rel) continue;
  const abs = join(root, rel);
  if (!existsSync(abs)) {
    fail(`${entry.label}: referenced file missing: ${rel}`);
    continue;
  }
  const size = statSync(abs).size;
  if (size > entry.limit) {
    fail(`${entry.label}: ${rel} is ${size} bytes, above ${entry.limit} bytes`);
  }
  if (size === 0) fail(`${entry.label}: ${rel} is empty`);
  const content = readFileSync(abs, 'utf8');
  if (content.includes('\r')) fail(`${entry.label}: ${rel} contains CR characters (LF required)`);
}

if (manifestRaw.includes('\r')) fail('manifest: orca-plugin.json contains CR characters (LF required)');

function collectFiles(dir, out = []) {
  const skip = new Set(['.git', 'node_modules', '.orca', 'coverage', 'target']);
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const full = join(dir, name);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      collectFiles(full, out);
    } else if (stats.isFile()) {
      out.push({ full, size: stats.size });
    }
  }
  return out;
}

const pluginFiles = collectFiles(root);
const totalBytes = pluginFiles.reduce((sum, file) => sum + file.size, 0);
if (pluginFiles.length > MAX_FILES) {
  fail(`plugin directory has ${pluginFiles.length} files, above ${MAX_FILES}`);
}
if (totalBytes > MAX_TOTAL_BYTES) {
  fail(`plugin directory is ${totalBytes} bytes, above ${MAX_TOTAL_BYTES} bytes (${MAX_TOTAL_BYTES / MiB} MiB)`);
}

// ---------------------------------------------------------------------------
// 3. Capability whitelist and manifest consistency
// ---------------------------------------------------------------------------

const schemaCaps = schema.$defs.Capability.properties.kind.enum;
const forbiddenCaps = new Set(['terminal:send', 'secrets:own']);
const seenCaps = new Set();
const capabilities = manifest.capabilities || [];
if (capabilities.length > 32) fail(`manifest: more than 32 capabilities (${capabilities.length})`);
for (const cap of capabilities) {
  const kind = cap && cap.kind;
  if (!schemaCaps.includes(kind)) {
    fail(`manifest: capability "${kind}" is not in the schema whitelist`);
  }
  if (forbiddenCaps.has(kind)) {
    fail(`manifest: forbidden capability requested: ${kind}`);
  }
  if (seenCaps.has(kind)) fail(`manifest: duplicate capability: ${kind}`);
  seenCaps.add(kind);
}

const contributes = manifest.contributes || {};
const commandIds = new Set((contributes.commands || []).map((cmd) => cmd.id));
for (const item of contributes.statusBarItems || []) {
  if (item.command && !commandIds.has(item.command)) {
    fail(`contributes.statusBarItems: unknown command "${item.command}"`);
  }
}
const panelIds = new Set();
for (const panel of contributes.panels || []) {
  if (panelIds.has(panel.id)) fail(`contributes.panels: duplicate id "${panel.id}"`);
  panelIds.add(panel.id);
  if (panel.ui === 'html' && !panel.entry) fail(`contributes.panels: html panel "${panel.id}" needs entry`);
}
const seenEvents = new Set();
for (const event of contributes.events || []) {
  const name = typeof event === 'string' ? event : event.on ?? event.name;
  if (typeof name !== 'string' || name.length === 0) {
    fail('contributes.events: event needs a name');
  } else if (seenEvents.has(name)) {
    fail(`contributes.events: duplicate event "${name}"`);
  } else {
    seenEvents.add(name);
  }
}

// ---------------------------------------------------------------------------
// 4. Panel / helper UI network safety scan
// ---------------------------------------------------------------------------

const bannedPatterns = [
  { label: 'external URL', regex: /https?:\/\//i },
  { label: 'fetch(', regex: /\bfetch\s*\(/i },
  { label: 'WebSocket', regex: /\bWebSocket\b/i },
  { label: 'EventSource', regex: /\bEventSource\b/i },
  { label: 'XMLHttpRequest', regex: /\bXMLHttpRequest\b/i },
  { label: 'sendBeacon', regex: /\bsendBeacon\b/i }
];

function scanNetworkSafe(relPaths) {
  let scanned = 0;
  for (const rel of relPaths) {
    const abs = join(root, rel);
    if (!existsSync(abs)) continue;
    const content = readFileSync(abs, 'utf8');
    scanned += 1;
    for (const rule of bannedPatterns) {
      if (rule.regex.test(content)) {
        fail(`UI security scan: ${rel} contains forbidden ${rule.label}`);
      }
    }
    if (content.includes('\r')) fail(`LF check: ${rel} contains CR characters`);
  }
  return scanned;
}

const uiFiles = ['dist/panel.html'];
const helperUiDir = join(root, 'helper', 'src', 'ui');
if (existsSync(helperUiDir)) {
  for (const name of readdirSync(helperUiDir)) {
    uiFiles.push(`helper/src/ui/${name}`);
  }
}
const scannedUiFiles = scanNetworkSafe(uiFiles);

// Worker main may only reference the configured release repository URL and
// must not use ambient network listeners or telemetry primitives.
if (existsSync(join(root, 'dist', 'main.mjs'))) {
  const mainBundle = readFileSync(join(root, 'dist', 'main.mjs'), 'utf8');
  if (mainBundle.includes('\r')) fail('LF check: dist/main.mjs contains CR characters');
  if (/createServer\s*\(|\.listen\s*\(/.test(mainBundle)) {
    fail('dist/main.mjs appears to open a network listener');
  }
  const urls = [...new Set(mainBundle.match(/https?:\/\/[^\s"'`)]+/g) || [])];
  const allowedPrefixes = [
    'https://github.com/williamscohen/orca-agent-island',
    'https://github.com/${repo}/releases/download/'
  ];
  for (const url of urls) {
    if (!allowedPrefixes.some((prefix) => url.startsWith(prefix))) {
      fail(`dist/main.mjs contains unexpected external URL: ${url}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

for (const warning of warnings) console.warn(`warning: ${warning}`);
if (errors.length > 0) {
  for (const error of errors) console.error(`error: ${error}`);
  console.error(`validate-plugin: FAILED with ${errors.length} error(s)`);
  process.exit(1);
}

console.log(`validate-plugin: ok (offline schema + packaging checks)`);
console.log(`  manifest: ${manifest.id}@${manifest.version} (${manifest.execution}, pluginApi ${manifest.pluginApi})`);
console.log(`  schema: scripts/orca-plugin.v2.schema.json (official v2 manifest schema copy)`);
console.log(`  capabilities: ${capabilities.length} (${capabilities.map((c) => c.kind).join(', ')})`);
console.log(`  entries: ${referencedEntries.map((e) => `${e.path}=${statSync(join(root, e.path)).size}B`).join(', ')}`);
console.log(`  plugin tree: ${pluginFiles.length} files, ${(totalBytes / MiB).toFixed(2)} MiB (limits ${MAX_FILES} files / ${MAX_TOTAL_BYTES / MiB} MiB)`);
console.log(`  UI network scan: ${scannedUiFiles} files, 0 external URLs / network primitives`);
console.log(`  LF check: manifest and referenced entries clean`);
