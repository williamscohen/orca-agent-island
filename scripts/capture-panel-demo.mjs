#!/usr/bin/env node
// Capture sanitized README/store screenshots of Agent Island using a fictional
// demo state and a headless local Chromium browser.
//
// Usage: node scripts/capture-panel-demo.mjs [outDir]
// Default outDir: docs/screenshots
//
// Outputs (all deterministic, 100% fictional data):
//   <outDir>/console-dark.png   1440x900  real dist/panel.html, dark theme
//   <outDir>/console-light.png  1440x900  real dist/panel.html, light theme
//   <outDir>/island-dark.png    1440x900  real helper UI, right-docked dark island
//   <outDir>/island-light.png   1440x900  real helper UI, bottom-docked light island
//   <outDir>/cover.png          1600x1000 store cover overview
//   assets/icon.png             512x512   plugin/store icon
//
// The legacy docs/screenshots/console-narrow-520.png is left untouched and is
// not part of the store screenshot list. No real workspace/Bot names, user
// names, local paths or private data are used anywhere in the demo data.

import { spawnSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(process.argv[2] || join(root, 'docs', 'screenshots'));
const assetsDir = join(root, 'assets');
const iconPath = join(assetsDir, 'icon.png');
const panelPath = join(root, 'dist', 'panel.html');
const helperDir = join(root, 'helper', 'src', 'ui');
const helperIndexPath = join(helperDir, 'index.html');
const helperCssPath = join(helperDir, 'styles.css');
const helperJsPath = join(helperDir, 'app.js');
const brandDataPath = join(root, 'src', 'agent-brand-data.json');
const brandPngPath = join(root, 'src', 'agent-brand-icons.generated.json');
const manifestSourcePath = join(root, 'src', 'helper-manifest.ts');

const DEMO_NOW = 1_700_000_100_000;
const BOT_AVATAR_KEY = 'cartoon:demo-bot';
const HELPER_SCALE = 1.3;

// Reads the `win32-x64` digest for a helper version directly from the static
// `src/helper-manifest.ts` source (text parsing only, no code evaluation) so
// the demo Helper status always shows the real embedded manifest digest.
function readManifestDigest(version = '0.1.1', platform = 'win32-x64') {
  const source = readFileSync(manifestSourcePath, 'utf8');
  const block = new RegExp(`'${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'\\s*:\\s*\\{([^}]*)\\}`).exec(source);
  if (!block) throw new Error(`missing HELPER_SHA256['${version}'] in src/helper-manifest.ts`);
  const entry = new RegExp(`'${platform.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'\\s*:\\s*'([^']*)'`).exec(block[1]);
  const digest = entry ? entry[1] : '';
  if (!/^[0-9a-f]{64}$/.test(digest)) {
    throw new Error(`invalid ${platform} digest for ${version} in src/helper-manifest.ts`);
  }
  return digest;
}

const IMAGE_LIMITS = {
  'assets/icon.png': { width: 512, height: 512, bytes: 256 * 1024 },
  'docs/screenshots/cover.png': { width: 1600, height: 1000, bytes: 1024 * 1024 },
  'docs/screenshots/island-dark.png': { width: 1440, height: 900, bytes: 1536 * 1024 },
  'docs/screenshots/island-light.png': { width: 1440, height: 900, bytes: 1536 * 1024 },
  'docs/screenshots/console-dark.png': { width: 1440, height: 900, bytes: 1536 * 1024 },
  'docs/screenshots/console-light.png': { width: 1440, height: 900, bytes: 1536 * 1024 }
};

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.EDGE_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('No local Chromium browser found; set CHROME_PATH or EDGE_PATH');
}

// ---------------------------------------------------------------------------
// Tiny deterministic PNG encoder for the local cartoon Bot avatar data URI.
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const name = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])), 0);
  return Buffer.concat([length, name, data, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function makeCartoonAvatarDataUri() {
  const size = 96;
  const pixels = Buffer.alloc(size * size * 4);
  const set = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    const alpha = a / 255;
    const dstA = pixels[i + 3] / 255;
    const outA = alpha + dstA * (1 - alpha);
    if (outA <= 0) return;
    pixels[i] = Math.round((r * alpha + pixels[i] * dstA * (1 - alpha)) / outA);
    pixels[i + 1] = Math.round((g * alpha + pixels[i + 1] * dstA * (1 - alpha)) / outA);
    pixels[i + 2] = Math.round((b * alpha + pixels[i + 2] * dstA * (1 - alpha)) / outA);
    pixels[i + 3] = Math.round(outA * 255);
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x - 47.5;
      const dy = y - 47.5;
      const dist = Math.hypot(dx, dy);
      if (dist <= 46) {
        // Round amber face with a soft top-left highlight and warm rim.
        const t = Math.max(0, Math.min(1, (x * 0.55 + y * 0.85) / (size * 1.4)));
        let r = Math.round(255 - 12 * t);
        let g = Math.round(238 - 52 * t);
        let b = Math.round(170 - 100 * t);
        const rim = Math.max(0, Math.min(1, (dist - 41) / 5));
        r = Math.round(r * (1 - rim * 0.45) + 217 * rim * 0.45);
        g = Math.round(g * (1 - rim * 0.45) + 119 * rim * 0.45);
        b = Math.round(b * (1 - rim * 0.45) + 6 * rim * 0.45);
        set(x, y, r, g, b, 255);
      }
    }
  }
  // Eyes with small highlights.
  for (const [cx, cy] of [[34, 42], [62, 42]]) {
    for (let y = -6; y <= 6; y += 1) {
      for (let x = -6; x <= 6; x += 1) {
        const d = Math.hypot(x, y);
        if (d <= 5.2) set(cx + x, cy + y, 31, 41, 55, 255);
        if (Math.hypot(x + 1.6, y + 1.8) <= 1.7) set(cx + x, cy + y, 255, 255, 255, 255);
      }
    }
  }
  // Rosy cheeks.
  for (const [cx, cy] of [[25, 57], [71, 57]]) {
    for (let y = -5; y <= 5; y += 1) {
      for (let x = -6; x <= 6; x += 1) {
        if ((x * x) / 36 + (y * y) / 25 <= 1) set(cx + x, cy + y, 244, 114, 132, 105);
      }
    }
  }
  // Smile arc.
  for (let y = 52; y <= 74; y += 1) {
    for (let x = 28; x <= 68; x += 1) {
      const ex = (x - 48) / 17;
      const ey = (y - 56) / 13;
      const ellipse = ex * ex + ey * ey;
      if (y >= 57 && ellipse >= 0.82 && ellipse <= 1.18) set(x, y, 124, 45, 18, 255);
    }
  }
  const png = encodePng(size, size, pixels);
  return `data:image/png;base64,${png.toString('base64')}`;
}

// ---------------------------------------------------------------------------
// Demo data (fictional names only)
// ---------------------------------------------------------------------------

function botDemoItems() {
  const now = DEMO_NOW;
  const shared = {
    startedAt: now - 180000,
    updatedAt: now - 18000,
    elapsedMs: 18000
  };
  return [
    {
      id: 'bot:item:示例Bot:1',
      kind: 'bot',
      source: 'bot_item',
      state: 'blocked',
      unread: false,
      title: '核对示例发布清单',
      subtitle: 'Bot · 示例 Bot · #1',
      botName: '示例 Bot',
      avatarKey: BOT_AVATAR_KEY,
      avatarBg: '#fde68a',
      workspaceName: '示例项目 Alpha',
      itemNumber: 1,
      tokens: 12345,
      messageCount: 6,
      question: '是否继续执行示例发布步骤？',
      ...shared,
      target: { type: 'bot_chat', bot: '示例 Bot', chatId: 'demo-chat-1' }
    },
    {
      id: 'bot:item:示例Bot:2',
      kind: 'bot',
      source: 'bot_item',
      state: 'waiting',
      unread: false,
      title: '等待示例接口字段确认',
      subtitle: 'Bot · 示例 Bot · #2',
      botName: '示例 Bot',
      avatarEmoji: '🛰️',
      workspaceName: '示例项目 Beta',
      itemNumber: 2,
      tokens: 8420,
      messageCount: 4,
      question: '等待其他示例 Bot 返回字段清单。',
      ...shared,
      updatedAt: now - 42000,
      elapsedMs: 42000,
      target: { type: 'bot_chat', bot: '示例 Bot', chatId: 'demo-chat-2' }
    },
    {
      id: 'bot:item:示例文档:3',
      kind: 'bot',
      source: 'bot_item',
      state: 'working',
      unread: false,
      title: '整理示例公开文档大纲并校对链接',
      subtitle: 'Bot · 示例文档 · #3',
      botName: '示例文档',
      avatarKey: BOT_AVATAR_KEY,
      avatarBg: '#bfe5c8',
      workspaceName: '示例项目 Alpha-完整长项目名称用于验证换行显示',
      itemNumber: 3,
      tokens: 8300,
      messageCount: 3,
      ...shared,
      target: { type: 'bot_chat', bot: '示例文档', chatId: 'demo-chat-3' }
    },
    {
      id: 'bot:item:远程示例:4',
      kind: 'bot',
      source: 'bot_item',
      state: 'working',
      unread: false,
      title: '远程示例任务：检查示例部署',
      subtitle: '远程示例服务器 · Bot · #4',
      botName: '远程示例',
      hostLabel: '示例远程服务器 A',
      workspaceName: '示例远程项目 Delta',
      itemNumber: 4,
      tokens: 5240,
      messageCount: 2,
      ...shared,
      target: { type: 'bot_chat', bot: '远程示例', chatId: 'demo-chat-4', environment: 'demo-server-a' }
    },
    {
      id: 'bot:item:远程助手:5',
      kind: 'bot',
      source: 'bot_item',
      state: 'working',
      unread: false,
      title: '远程示例任务：生成示例报告',
      subtitle: '远程示例服务器 · Bot · #5',
      botName: '远程助手',
      hostLabel: '示例远程服务器 B',
      workspaceName: '示例远程项目 Epsilon',
      itemNumber: 5,
      tokens: 3210,
      messageCount: 2,
      ...shared,
      target: { type: 'bot_chat', bot: '远程助手', chatId: 'demo-chat-5', environment: 'demo-server-b' }
    },
    {
      id: 'bot:item:示例 Bot:6',
      kind: 'bot',
      source: 'bot_item',
      state: 'done',
      unread: true,
      title: '汇总本周示例待办',
      subtitle: 'Bot · 示例 Bot · #6',
      botName: '示例 Bot',
      avatarKey: BOT_AVATAR_KEY,
      avatarBg: '#fde68a',
      workspaceName: '示例项目 Alpha',
      itemNumber: 6,
      tokens: 6100,
      messageCount: 4,
      ...shared,
      updatedAt: now - 30000,
      finishedAt: now - 30000,
      elapsedMs: 42000,
      target: { type: 'bot_chat', bot: '示例 Bot', chatId: 'demo-chat-6' }
    },
    {
      id: 'bot:item:示例巡检:7',
      kind: 'bot',
      source: 'bot_item',
      state: 'failed',
      unread: false,
      title: '示例巡检任务失败重试',
      subtitle: 'Bot · 示例巡检 · #7',
      botName: '示例巡检',
      avatarEmoji: '🧪',
      workspaceName: '示例项目 Gamma',
      itemNumber: 7,
      tokens: 1200,
      messageCount: 1,
      ...shared,
      updatedAt: now - 60000,
      finishedAt: now - 60000,
      elapsedMs: 30000,
      target: { type: 'bot_chat', bot: '示例巡检', chatId: 'demo-chat-7' }
    }
  ];
}

function panelItems() {
  const agents = [
    {
      id: 'agent:demo-ws-1:demo-term-1',
      kind: 'agent',
      source: 'terminal',
      state: 'working',
      unread: false,
      title: '检查示例发布清单',
      subtitle: '示例项目 Alpha',
      agent: 'Claude',
      workspaceId: 'demo-ws-1',
      workspaceName: '示例项目 Alpha',
      terminalId: 'demo-term-1',
      sessionId: 'demo-session-1',
      tokens: 12345,
      messageCount: 6,
      startedAt: DEMO_NOW - 180000,
      updatedAt: DEMO_NOW - 18000,
      elapsedMs: 18000,
      target: { type: 'terminal', workspaceId: 'demo-ws-1', terminalId: 'demo-term-1' }
    },
    {
      id: 'agent:demo-ws-2:demo-term-3',
      kind: 'agent',
      source: 'terminal',
      state: 'working',
      unread: false,
      title: '整理公开文档大纲',
      subtitle: '示例项目 Beta',
      agent: 'DeepSeek',
      avatarKey: 'brand:dsh',
      workspaceId: 'demo-ws-2',
      workspaceName: '示例项目 Beta',
      terminalId: 'demo-term-3',
      sessionId: 'demo-session-3',
      tokens: 8300,
      messageCount: 3,
      startedAt: DEMO_NOW - 65000,
      updatedAt: DEMO_NOW - 2000,
      elapsedMs: 65000,
      target: { type: 'terminal', workspaceId: 'demo-ws-2', terminalId: 'demo-term-3' }
    },
    {
      id: 'agent:demo-ws-3:demo-term-4',
      kind: 'agent',
      source: 'terminal',
      state: 'done',
      unread: true,
      title: '生成示例发布说明',
      subtitle: '示例工作室 Gamma',
      agent: 'Antigravity',
      avatarKey: 'brand:antigravity',
      workspaceId: 'demo-ws-3',
      workspaceName: '示例工作室 Gamma',
      terminalId: 'demo-term-4',
      sessionId: 'demo-session-4',
      tokens: 6100,
      messageCount: 4,
      startedAt: DEMO_NOW - 120000,
      updatedAt: DEMO_NOW - 30000,
      finishedAt: DEMO_NOW - 30000,
      elapsedMs: 42000,
      target: { type: 'workspace', workspaceId: 'demo-ws-3' }
    }
  ];
  return [...botDemoItems(), ...agents];
}

function panelState(theme, avatars, manifestDigest) {
  const items = panelItems();
  const counts = {
    working: items.filter((item) => item.state === 'working').length,
    blocked: items.filter((item) => item.state === 'blocked').length,
    waiting: items.filter((item) => item.state === 'waiting').length,
    done: items.filter((item) => item.state === 'done').length,
    failed: items.filter((item) => item.state === 'failed').length,
    unreadDone: items.filter((item) => item.unread && (item.state === 'done' || item.state === 'failed')).length,
    needsYou: items.filter((item) => item.state === 'blocked').length,
    total: items.length
  };
  return {
    generatedAt: DEMO_NOW,
    settings: {
      visibility: 'when-minimized',
      dockEdge: theme === 'dark' ? 'bottom' : 'right',
      enableBotMonitor: true,
      enableNotifications: true,
      helperBinaryPath: '',
      islandScale: 0.8,
      language: 'zh-CN'
    },
    islandVisible: true,
    counts,
    items,
    avatars,
    remoteBots: [
      {
        key: 'bot:item:demo-server-a:远程示例',
        name: '远程示例',
        serverName: '示例远程服务器 A',
        selector: 'demo-server-a',
        hasOverride: false
      },
      {
        key: 'bot:item:demo-server-b:远程助手',
        name: '远程助手',
        serverName: '示例远程服务器 B',
        selector: 'demo-server-b',
        hasOverride: false
      }
    ],
    helper: {
      phase: 'running',
      platform: 'win32-x64',
      supported: true,
      version: '0.2.4',
      binaryPath: null,
      source: 'cache',
      cached: true,
      customPath: '',
      manifestReady: true,
      manifestDigest,
      running: true,
      pid: 4242,
      readyAt: DEMO_NOW - 600000,
      helperVersion: '0.2.4',
      lastError: null,
      summary: '运行中'
    },
    botMonitor: {
      enabled: true,
      ok: true,
      bots: 12,
      needsYou: 1,
      items: 2,
      lastPolledAt: DEMO_NOW - 15000,
      lastError: null,
      pollIntervalMs: 60000,
      throttled: false
    },
    degraded: false,
    degradedReason: null,
    protocolVersion: 1,
    platform: 'win32-x64',
    helperVersion: '0.2.4'
  };
}

function helperItems() {
  // Issue #45: the floating island only receives Bot rows.
  return botDemoItems();
}

function helperCounts(items) {
  return {
    working: items.filter((item) => item.state === 'working').length,
    blocked: items.filter((item) => item.state === 'blocked').length,
    waiting: items.filter((item) => item.state === 'waiting').length,
    done: items.filter((item) => item.state === 'done').length,
    failed: items.filter((item) => item.state === 'failed').length,
    unreadDone: items.filter((item) => item.unread && (item.state === 'done' || item.state === 'failed')).length,
    needsYou: items.filter((item) => item.state === 'blocked').length,
    total: items.length
  };
}

function scaledMetrics(scale) {
  const ratio = scale / 0.8;
  const scaled = (base) => Math.max(1, Math.round(base * ratio));
  const cardScale = 0.85 + (scale - 0.8) * 0.6;
  const widthRatio = Math.max(0, Math.min(1, (scale - 0.6) / (1.3 - 0.6)));
  const rawWidth = 360 + 40 * widthRatio;
  const snapped = Math.round((rawWidth - 2) / 4) * 4 + 2;
  const cardWidth = Math.max(362, Math.min(398, snapped));
  return {
    capsuleThickness: scaled(48),
    capsulePad: scaled(8),
    slot: scaled(36),
    avatar: scaled(28),
    idleSlot: scaled(30),
    badge: scaled(13),
    shadowPad: 16,
    cardGap: 6,
    edgeMargin: Math.max(1, Math.round(10 * scale)),
    cardWidth,
    cardHeight: 482,
    cardScale
  };
}

function metricsPayload(metrics) {
  return {
    capsuleThickness: metrics.capsuleThickness,
    capsule_thickness: metrics.capsuleThickness,
    capsulePad: metrics.capsulePad,
    capsule_pad: metrics.capsulePad,
    slot: metrics.slot,
    slotSize: metrics.slot,
    slot_size: metrics.slot,
    avatar: metrics.avatar,
    avatarSize: metrics.avatar,
    avatar_size: metrics.avatar,
    idleSlot: metrics.idleSlot,
    idle_slot: metrics.idleSlot,
    badge: metrics.badge,
    badgeSize: metrics.badge,
    badge_size: metrics.badge,
    shadowPad: metrics.shadowPad,
    shadow_pad: metrics.shadowPad,
    cardGap: metrics.cardGap,
    card_gap: metrics.cardGap,
    edgeMargin: metrics.edgeMargin,
    edge_margin: metrics.edgeMargin,
    cardWidth: metrics.cardWidth,
    card_width: metrics.cardWidth,
    cardHeight: metrics.cardHeight,
    card_height: metrics.cardHeight,
    cardScale: metrics.cardScale,
    card_scale: metrics.cardScale
  };
}

function capsuleLongLength(metrics, itemCount) {
  const slots = itemCount === 0 ? 0 : itemCount > 8 ? 9 : itemCount;
  return metrics.capsulePad * 2 + (slots === 0 ? metrics.idleSlot : slots * metrics.slot);
}

function capsuleRect(metrics, dockEdge, expanded, itemCount, cardSide) {
  const shadow = metrics.shadowPad;
  const thickness = metrics.capsuleThickness;
  const long = capsuleLongLength(metrics, itemCount);
  const gap = metrics.cardGap;
  const vertical = dockEdge === 'left' || dockEdge === 'right';
  if (!expanded) {
    return vertical
      ? { x: shadow, y: shadow, width: thickness, height: long }
      : { x: shadow, y: shadow, width: long, height: thickness };
  }
  if (vertical) {
    const innerH = Math.max(long, metrics.cardHeight);
    const x = cardSide === 'left' ? shadow + metrics.cardWidth + gap : shadow;
    const y = shadow + (innerH - long) / 2;
    return { x, y, width: thickness, height: long };
  }
  const innerW = Math.max(long, metrics.cardWidth);
  const x = shadow + (innerW - long) / 2;
  const y = cardSide === 'top' ? shadow + metrics.cardHeight + gap : shadow;
  return { x, y, width: long, height: thickness };
}

function helperPayload({ theme, dockEdge, cardSide, items, counts, metrics }) {
  const rect = capsuleRect(metrics, dockEdge, true, items.length, cardSide);
  return {
    theme,
    dockEdge,
    expanded: true,
    cardSide,
    monitorBot: true,
    locale: 'zh-CN',
    visible: true,
    receivedAtLocal: DEMO_NOW,
    scale: HELPER_SCALE,
    metrics: metricsPayload(metrics),
    position: null,
    capsuleOffsetX: rect.x,
    capsuleOffsetY: rect.y,
    capsuleWidth: rect.width,
    capsuleHeight: rect.height,
    snapshot: {
      seq: 14,
      generatedAt: DEMO_NOW,
      counts,
      items
    }
  };
}

// ---------------------------------------------------------------------------
// HTML builders
// ---------------------------------------------------------------------------

function safeInlineJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function buildPanelHtml(theme, state) {
  const source = readFileSync(panelPath, 'utf8');
  let html = source.replace(/<html([^>]*)class="(?:dark|light)"/, `<html$1class="${theme}"`);
  const marker = '<script>';
  const index = html.lastIndexOf(marker);
  if (index < 0) throw new Error('panel.html has no inline script tag');
  const mock = `<script>
(function () {
  var DEMO_NOW = ${DEMO_NOW};
  Date.now = function () { return DEMO_NOW; };
  var state = ${safeInlineJson(state)};
  window.orca = {
    on: function () {},
    plugin: {
      request: function (name) {
        return Promise.resolve(name === 'island.getState' ? state : { ok: true, state: state });
      },
      on: function () {}
    }
  };
})();
</script>
  `;
  return `${html.slice(0, index)}${mock}${html.slice(index)}`;
}

function buildHelperHtml({ payload, avatars }) {
  const index = readFileSync(helperIndexPath, 'utf8');
  const css = readFileSync(helperCssPath, 'utf8').replace(/<\/style/gi, '<\\/style');
  const app = readFileSync(helperJsPath, 'utf8').replace(/<\/script/gi, '<\\/script');
  const boot = `<script>
(function () {
  var DEMO_NOW = ${DEMO_NOW};
  Date.now = function () { return DEMO_NOW; };
  window.ipc = { messages: [], postMessage: function (message) { this.messages.push(message); } };
})();
</script>`;
  const run = `<script>
(function () {
  var payload = ${safeInlineJson(payload)};
  payload.receivedAtLocal = ${DEMO_NOW};
  var avatars = ${safeInlineJson(avatars)};
  if (window.__agentIsland) {
    Object.keys(avatars).forEach(function (key) {
      window.__agentIsland.setAvatar(key, avatars[key]);
    });
    window.__agentIsland.applyState(payload);
    var hoverRow = document.querySelector('.card-group[data-group="working"] .row');
    if (hoverRow && typeof MouseEvent === 'function') {
      hoverRow.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    }
  }
})();
</script>`;
  let html = index.replace('/*__STYLES__*/', css);
  html = html.replace('</head>', '<style>*,*::before,*::after{animation:none!important;transition:none!important;}html,body{background:transparent!important;color-scheme:light!important;}</style>\n</head>');
  html = html.replace(
    '<script>/*__APP_JS__*/</script>',
    `${boot}\n<script>${app}</script>\n${run}`
  );
  return html;
}

function loadBrandAssets() {
  if (!existsSync(brandDataPath) || !existsSync(brandPngPath)) {
    throw new Error('missing generated brand data; run "node build.mjs" first');
  }
  const brandData = JSON.parse(readFileSync(brandDataPath, 'utf8'));
  const generated = JSON.parse(readFileSync(brandPngPath, 'utf8'));
  if (!brandData || typeof brandData.svg !== 'object' || !generated || typeof generated.png !== 'object') {
    throw new Error('invalid static brand data JSON');
  }
  return { svg: brandData.svg, png: generated.png };
}

const BRAND_LABELS = {
  claude: 'Claude',
  codex: 'Codex',
  opencode: 'OpenCode',
  copilot: 'Copilot',
  aider: 'Aider',
  pi: 'Pi',
  antigravity: 'Antigravity',
  dsh: 'DeepSeek',
  hermes: 'Hermes',
  gemini: 'Gemini',
  cursor: 'Cursor'
};

function brandBadgeHtml(key, brandAssets) {
  const label = BRAND_LABELS[key];
  const svg = brandAssets.svg[key];
  if (svg) {
    const classes = 'brand-icon';
    const markup = `<svg class="${classes}" viewBox="${svg.viewBox}" aria-hidden="true">${svg.markup}</svg>`;
    return `<div class="brand-item"><span class="brand-badge">${markup}</span><span class="brand-name">${label}</span></div>`;
  }
  const png = brandAssets.png[key];
  if (!png || typeof png.dataUri !== 'string') throw new Error(`missing brand asset for ${key}`);
  const bg = png.lightBackdrop ? '#f8fafc' : '#222733';
  return `<div class="brand-item"><span class="brand-badge brand-png" style="background:${bg}"><img src="${png.dataUri}" alt=""></span><span class="brand-name">${label}</span></div>`;
}

function iconPageHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; width: 512px; height: 512px; overflow: hidden; background: #0b1220; }
  svg { display: block; width: 512px; height: 512px; }
</style>
</head>
<body>
<svg width="512" height="512" viewBox="0 0 512 512" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="64" y1="32" x2="456" y2="492" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#101B38"/>
      <stop offset="0.42" stop-color="#16375C"/>
      <stop offset="0.72" stop-color="#0F5E74"/>
      <stop offset="1" stop-color="#0B3C55"/>
    </linearGradient>
    <radialGradient id="glowA" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(392 112) rotate(130) scale(236)">
      <stop stop-color="#38BDF8" stop-opacity="0.72"/>
      <stop offset="1" stop-color="#38BDF8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glowB" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(118 404) rotate(-35) scale(250)">
      <stop stop-color="#818CF8" stop-opacity="0.55"/>
      <stop offset="1" stop-color="#818CF8" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="pill" x1="176" y1="208" x2="340" y2="330" gradientUnits="userSpaceOnUse">
      <stop stop-color="#FFFFFF"/>
      <stop offset="1" stop-color="#E2F2FF"/>
    </linearGradient>
    <linearGradient id="orbA" x1="0" y1="0" x2="1" y2="1">
      <stop stop-color="#FB923C"/><stop offset="1" stop-color="#EA580C"/>
    </linearGradient>
    <linearGradient id="orbB" x1="0" y1="0" x2="1" y2="1">
      <stop stop-color="#2DD4BF"/><stop offset="1" stop-color="#0D9488"/>
    </linearGradient>
    <linearGradient id="orbC" x1="0" y1="0" x2="1" y2="1">
      <stop stop-color="#60A5FA"/><stop offset="1" stop-color="#2563EB"/>
    </linearGradient>
    <filter id="soft" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="18"/>
    </filter>
    <filter id="cardShadow" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="18" stdDeviation="20" flood-color="#020617" flood-opacity="0.45"/>
    </filter>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <rect width="512" height="512" fill="url(#glowA)"/>
  <rect width="512" height="512" fill="url(#glowB)"/>
  <g opacity="0.16" stroke="#BAE6FD" stroke-width="1">
    <path d="M0 128H512M0 256H512M0 384H512M128 0V512M256 0V512M384 0V512"/>
  </g>
  <rect x="48" y="48" width="416" height="416" rx="104" stroke="#E0F2FE" stroke-opacity="0.16" stroke-width="2"/>
  <!-- floating hover card silhouette -->
  <g filter="url(#cardShadow)" opacity="0.96">
    <rect x="108" y="128" width="214" height="256" rx="38" fill="#0B1B34" fill-opacity="0.82" stroke="#93C5FD" stroke-opacity="0.28" stroke-width="2"/>
    <rect x="136" y="160" width="104" height="16" rx="8" fill="#E0F2FE" fill-opacity="0.9"/>
    <rect x="136" y="190" width="154" height="10" rx="5" fill="#93C5FD" fill-opacity="0.46"/>
    <rect x="136" y="220" width="132" height="10" rx="5" fill="#93C5FD" fill-opacity="0.3"/>
    <circle cx="152" cy="274" r="18" fill="url(#orbA)"/>
    <rect x="182" y="262" width="98" height="10" rx="5" fill="#E0F2FE" fill-opacity="0.8"/>
    <rect x="182" y="280" width="70" height="8" rx="4" fill="#93C5FD" fill-opacity="0.42"/>
    <circle cx="152" cy="328" r="18" fill="url(#orbC)"/>
    <rect x="182" y="316" width="88" height="10" rx="5" fill="#E0F2FE" fill-opacity="0.7"/>
    <rect x="182" y="334" width="58" height="8" rx="4" fill="#93C5FD" fill-opacity="0.38"/>
  </g>
  <!-- bright floating capsule island -->
  <g filter="url(#cardShadow)">
    <rect x="338" y="106" width="92" height="300" rx="46" fill="url(#pill)"/>
    <circle cx="384" cy="168" r="26" fill="url(#orbA)"/>
    <circle cx="384" cy="256" r="26" fill="url(#orbB)"/>
    <circle cx="384" cy="344" r="26" fill="url(#orbC)"/>
    <circle cx="422" cy="136" r="16" fill="#22C55E" stroke="#F0F9FF" stroke-width="5"/>
    <circle cx="384" cy="256" r="38" stroke="#0F766E" stroke-opacity="0.28" stroke-width="4"/>
  </g>
  <circle cx="150" cy="104" r="8" fill="#7DD3FC" opacity="0.7"/>
  <circle cx="474" cy="414" r="6" fill="#A5B4FC" opacity="0.7"/>
</svg>
</body>
</html>`;
}

function sceneDarkHtml(helperSrc) {
  const scale = 1.4;
  // Logical expanded window at 1.3 island scale (right dock, 7 Bot rows):
  // 16 + 0 + card(398) + gap(6) + capsule(78) x 16 + 16 + max(capsule, card(482)).
  const shellW = 498;
  const shellH = 514;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 1440px; height: 900px; overflow: hidden; }
  body {
    position: relative;
    font-family: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
    color: #f8fafc;
    background:
      radial-gradient(700px 520px at 76% 46%, rgba(56, 189, 248, 0.34), transparent 64%),
      radial-gradient(620px 420px at 14% 86%, rgba(129, 140, 248, 0.28), transparent 65%),
      linear-gradient(136deg, #081426 0%, #102744 46%, #1c4668 100%);
  }
  .grid {
    position: absolute; inset: 0; opacity: 0.22;
    background-image:
      linear-gradient(rgba(186, 230, 253, 0.16) 1px, transparent 1px),
      linear-gradient(90deg, rgba(186, 230, 253, 0.16) 1px, transparent 1px);
    background-size: 64px 64px;
    mask-image: linear-gradient(135deg, rgba(0,0,0,0.7), transparent 62%);
  }
  .topbar {
    position: absolute; left: 0; right: 0; top: 0; height: 38px;
    display: flex; align-items: center; gap: 12px; padding: 0 20px;
    background: rgba(8, 16, 31, 0.62);
    border-bottom: 1px solid rgba(255,255,255,0.1);
    backdrop-filter: blur(12px);
    font-size: 12.5px; color: rgba(226, 239, 255, 0.78);
    z-index: 5;
  }
  .topbar .mark { width: 16px; height: 16px; border-radius: 5px; background: linear-gradient(135deg, #38bdf8, #6366f1); box-shadow: 0 0 14px rgba(56,189,248,0.55); }
  .topbar .clock { margin-left: auto; font-variant-numeric: tabular-nums; }
  .topbar .tag { padding: 2px 9px; border-radius: 999px; background: rgba(52, 211, 153, 0.14); color: #6ee7b7; border: 1px solid rgba(52,211,153,0.28); }
  .window {
    position: absolute; left: 74px; top: 118px; width: 500px; height: 292px;
    border-radius: 18px;
    background: rgba(9, 18, 34, 0.58);
    border: 1px solid rgba(191, 219, 254, 0.16);
    box-shadow: 0 30px 70px rgba(2, 6, 23, 0.42);
    overflow: hidden;
  }
  .window .bar { height: 34px; display: flex; align-items: center; gap: 7px; padding: 0 14px; background: rgba(15, 32, 56, 0.72); border-bottom: 1px solid rgba(255,255,255,0.08); }
  .window .dot { width: 9px; height: 9px; border-radius: 50%; background: rgba(148, 163, 184, 0.45); }
  .window .title { margin-left: 8px; font-size: 11.5px; color: rgba(203, 213, 225, 0.68); }
  .window .body { padding: 20px 24px; display: grid; gap: 12px; }
  .line { height: 10px; border-radius: 999px; background: rgba(191, 219, 254, 0.14); }
  .line.w70 { width: 70%; } .line.w52 { width: 52%; } .line.w84 { width: 84%; } .line.w42 { width: 42%; }
  .cards { display: flex; gap: 10px; margin-top: 8px; }
  .mini { flex: 1; height: 74px; border-radius: 12px; background: rgba(30, 64, 104, 0.4); border: 1px solid rgba(191, 219, 254, 0.1); padding: 12px; display: grid; gap: 8px; align-content: start; }
  .mini .line { height: 8px; }
  .window2 {
    position: absolute; left: 112px; top: 470px; width: 420px; height: 230px;
    border-radius: 18px; background: rgba(9, 18, 34, 0.44);
    border: 1px solid rgba(191, 219, 254, 0.12);
    box-shadow: 0 26px 60px rgba(2, 6, 23, 0.32);
    overflow: hidden;
  }
  .window2 .bar { height: 32px; display: flex; align-items: center; gap: 7px; padding: 0 14px; background: rgba(15, 32, 56, 0.5); }
  .window2 .body { padding: 18px 22px; display: grid; gap: 11px; }
  .caption {
    position: absolute; left: 56px; bottom: 44px; z-index: 6;
    padding: 13px 18px; border-radius: 16px;
    background: rgba(8, 16, 31, 0.68); border: 1px solid rgba(191, 219, 254, 0.18);
    box-shadow: 0 16px 36px rgba(2, 6, 23, 0.3);
  }
  .caption strong { display: block; font-size: 14px; letter-spacing: 0.01em; color: #f8fafc; margin-bottom: 4px; }
  .caption span { font-size: 11.5px; color: rgba(203, 213, 225, 0.74); }
  .island {
    position: absolute; right: 18px; top: 150px;
    width: ${shellW}px; height: ${shellH}px;
    transform: scale(${scale}); transform-origin: top right;
    z-index: 8;
  }
  .island iframe { width: ${shellW}px; height: ${shellH}px; border: 0; background: transparent; display: block; }
</style>
</head>
<body>
  <div class="grid"></div>
  <div class="topbar">
    <span class="mark"></span><span>Agent Island 示例桌面</span>
    <span class="tag">深色场景</span>
    <span class="clock">09:41 · 示例环境</span>
  </div>
  <div class="window">
    <div class="bar"><span class="dot"></span><span class="dot"></span><span class="dot"></span><span class="title">示例文档 · 周报草稿</span></div>
    <div class="body">
      <div class="line w70"></div>
      <div class="line w84"></div>
      <div class="line w52"></div>
      <div class="cards">
        <div class="mini"><div class="line w70"></div><div class="line w42"></div></div>
        <div class="mini"><div class="line w52"></div><div class="line w84"></div></div>
      </div>
    </div>
  </div>
  <div class="window2">
    <div class="bar"><span class="dot"></span><span class="dot"></span><span class="dot"></span><span class="title">示例工作台 · 草稿</span></div>
    <div class="body">
      <div class="line w84"></div>
      <div class="line w70"></div>
      <div class="line w52"></div>
      <div class="line w42"></div>
    </div>
  </div>
  <div class="caption">
    <strong>深色主题 · 右侧竖向胶囊</strong>
    <span>点击展开的分组详情卡向左展开 · 16px 阴影安全边距完整无裁切</span>
  </div>
  <div class="island"><iframe src="${helperSrc}" title="Agent Island dark right dock"></iframe></div>
</body>
</html>`;
}

function sceneLightHtml(helperSrc) {
  const scale = 1.36;
  // Logical expanded window at 1.3 island scale (bottom dock, 7 Bot rows):
  // 16 + 16 + max(capsule(439), card(398)) x 16 + 0 + capsule(78) + gap(6) + card(482).
  const shellW = 480;
  const shellH = 582;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 1440px; height: 900px; overflow: hidden; }
  body {
    position: relative;
    font-family: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
    color: #1e293b;
    background:
      radial-gradient(760px 520px at 52% 88%, rgba(147, 197, 253, 0.42), transparent 66%),
      radial-gradient(520px 400px at 10% 12%, rgba(253, 230, 138, 0.52), transparent 66%),
      linear-gradient(136deg, #d9e8fa 0%, #edf3fb 46%, #e4edf8 100%);
  }
  .blob { position: absolute; border-radius: 50%; filter: blur(2px); pointer-events: none; }
  .blob.a { width: 360px; height: 360px; right: 90px; top: 80px; background: radial-gradient(circle at 35% 30%, rgba(255,255,255,0.72), rgba(147,197,253,0.22) 62%, transparent 72%); }
  .blob.b { width: 300px; height: 300px; left: -80px; bottom: 40px; background: radial-gradient(circle at 40% 35%, rgba(255,255,255,0.6), rgba(196,181,253,0.2) 64%, transparent 74%); }
  .topbar {
    position: absolute; left: 0; right: 0; top: 0; height: 38px;
    display: flex; align-items: center; gap: 12px; padding: 0 20px;
    background: rgba(255,255,255,0.66);
    border-bottom: 1px solid rgba(30, 64, 175, 0.1);
    backdrop-filter: blur(12px);
    font-size: 12.5px; color: #52627a;
    z-index: 5;
  }
  .topbar .mark { width: 16px; height: 16px; border-radius: 5px; background: linear-gradient(135deg, #38bdf8, #6366f1); box-shadow: 0 2px 8px rgba(56,189,248,0.35); }
  .topbar .clock { margin-left: auto; font-variant-numeric: tabular-nums; }
  .topbar .tag { padding: 2px 9px; border-radius: 999px; background: rgba(14, 165, 233, 0.12); color: #0369a1; border: 1px solid rgba(14,165,233,0.22); }
  .window {
    position: absolute; left: 82px; top: 112px; width: 530px; height: 286px;
    border-radius: 20px;
    background: rgba(255,255,255,0.74);
    border: 1px solid rgba(30, 64, 175, 0.12);
    box-shadow: 0 28px 60px rgba(30, 64, 175, 0.14);
    overflow: hidden;
  }
  .window .bar { height: 34px; display: flex; align-items: center; gap: 7px; padding: 0 14px; background: rgba(241, 245, 249, 0.86); border-bottom: 1px solid rgba(30,64,175,0.08); }
  .window .dot { width: 9px; height: 9px; border-radius: 50%; background: rgba(100,116,139,0.35); }
  .window .title { margin-left: 8px; font-size: 11.5px; color: #62748c; }
  .window .body { padding: 20px 24px; display: grid; gap: 12px; }
  .line { height: 10px; border-radius: 999px; background: rgba(100, 116, 139, 0.16); }
  .line.w70 { width: 70%; } .line.w52 { width: 52%; } .line.w84 { width: 84%; } .line.w42 { width: 42%; }
  .cards { display: flex; gap: 10px; margin-top: 8px; }
  .mini { flex: 1; height: 76px; border-radius: 12px; background: rgba(226, 238, 252, 0.66); border: 1px solid rgba(30, 64, 175, 0.08); padding: 12px; display: grid; gap: 8px; align-content: start; }
  .mini .line { height: 8px; }
  .window2 {
    position: absolute; right: 96px; top: 104px; width: 420px; height: 230px;
    border-radius: 20px; background: rgba(255,255,255,0.62);
    border: 1px solid rgba(30, 64, 175, 0.1);
    box-shadow: 0 24px 50px rgba(30, 64, 175, 0.1);
    overflow: hidden;
  }
  .window2 .bar { height: 32px; display: flex; align-items: center; gap: 7px; padding: 0 14px; background: rgba(241,245,249,0.72); }
  .window2 .body { padding: 18px 22px; display: grid; gap: 11px; }
  .caption {
    position: absolute; left: 58px; top: 452px; z-index: 6;
    padding: 13px 18px; border-radius: 16px;
    background: rgba(255,255,255,0.8); border: 1px solid rgba(30, 64, 175, 0.12);
    box-shadow: 0 14px 30px rgba(30, 64, 175, 0.1);
  }
  .caption strong { display: block; font-size: 14px; letter-spacing: 0.01em; color: #0f172a; margin-bottom: 4px; }
  .caption span { font-size: 11.5px; color: #5b6b82; }
  .island {
    position: absolute; left: 50%; bottom: 12px;
    width: ${shellW}px; height: ${shellH}px;
    transform: translateX(-50%) scale(${scale}); transform-origin: bottom center;
    z-index: 8;
  }
  .island iframe { width: ${shellW}px; height: ${shellH}px; border: 0; background: transparent; display: block; }
</style>
</head>
<body>
  <div class="blob a"></div><div class="blob b"></div>
  <div class="topbar">
    <span class="mark"></span><span>Agent Island 示例桌面</span>
    <span class="tag">浅色场景</span>
    <span class="clock">09:41 · 示例环境</span>
  </div>
  <div class="window">
    <div class="bar"><span class="dot"></span><span class="dot"></span><span class="dot"></span><span class="title">示例文档 · 发布计划</span></div>
    <div class="body">
      <div class="line w70"></div>
      <div class="line w84"></div>
      <div class="line w52"></div>
      <div class="cards">
        <div class="mini"><div class="line w70"></div><div class="line w42"></div></div>
        <div class="mini"><div class="line w52"></div><div class="line w84"></div></div>
      </div>
    </div>
  </div>
  <div class="window2">
    <div class="bar"><span class="dot"></span><span class="dot"></span><span class="dot"></span><span class="title">示例工作台 · 清单</span></div>
    <div class="body">
      <div class="line w84"></div>
      <div class="line w70"></div>
      <div class="line w52"></div>
      <div class="line w42"></div>
    </div>
  </div>
  <div class="caption">
    <strong>浅色主题 · 底部横向胶囊</strong>
    <span>点击展开的分组卡片向上展开 · 16px 柔和阴影无裁切</span>
  </div>
  <div class="island"><iframe src="${helperSrc}" title="Agent Island light bottom dock"></iframe></div>
</body>
</html>`;
}

function coverHtml({ iconDataUri, consoleDarkDataUri, helperDarkSrc, helperLightSrc, cartoonAvatar, brandAssets }) {
  const brandOrder = ['claude', 'codex', 'opencode', 'copilot', 'aider', 'pi', 'antigravity', 'dsh', 'hermes', 'gemini', 'cursor'];
  const brandStrip = brandOrder.map((key) => brandBadgeHtml(key, brandAssets)).join('');
  // Match the real expanded scene sizes: dark right-dock 498x514,
  // light bottom-dock 480x582 (see sceneDarkHtml / sceneLightHtml).
  const darkW = 498;
  const darkH = 514;
  const lightW = 480;
  const lightH = 582;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 1600px; height: 1000px; overflow: hidden; }
  body {
    position: relative;
    font-family: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
    color: #f8fafc;
    background:
      radial-gradient(680px 520px at 88% 4%, rgba(56, 189, 248, 0.26), transparent 66%),
      radial-gradient(600px 480px at 6% 72%, rgba(99, 102, 241, 0.3), transparent 68%),
      linear-gradient(138deg, #070f20 0%, #0d1f38 48%, #102f4a 100%);
  }
  .grid {
    position: absolute; inset: 0; opacity: 0.2;
    background-image:
      linear-gradient(rgba(186, 230, 253, 0.14) 1px, transparent 1px),
      linear-gradient(90deg, rgba(186, 230, 253, 0.14) 1px, transparent 1px);
    background-size: 56px 56px;
    mask-image: radial-gradient(circle at 50% 40%, #000 20%, transparent 78%);
  }
  .cover { position: absolute; inset: 0; padding: 40px 56px; }
  .header { display: flex; align-items: center; gap: 20px; height: 94px; }
  .logo { width: 82px; height: 82px; border-radius: 22px; box-shadow: 0 16px 36px rgba(2, 6, 23, 0.5), 0 0 0 1px rgba(255,255,255,0.14); }
  .title-block { display: flex; flex-direction: column; gap: 6px; }
  .title-line { display: flex; align-items: center; gap: 12px; }
  h1 { margin: 0; font-size: 46px; line-height: 1; letter-spacing: -0.025em; font-weight: 760; }
  .version { padding: 4px 11px; border-radius: 999px; background: rgba(56, 189, 248, 0.18); border: 1px solid rgba(125, 211, 252, 0.45); color: #bae6fd; font-size: 14px; font-weight: 650; }
  .subtitle { font-size: 17px; color: #b8c9e6; letter-spacing: 0.005em; }
  .feature-grid { margin-left: auto; display: grid; grid-template-columns: repeat(2, max-content); gap: 9px 10px; }
  .feature {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 8px 13px; border-radius: 999px;
    background: rgba(15, 34, 58, 0.78); border: 1px solid rgba(125, 211, 252, 0.22);
    color: #dbeafe; font-size: 12.5px; white-space: nowrap;
  }
  .feature i { width: 7px; height: 7px; border-radius: 50%; background: #34d399; box-shadow: 0 0 10px rgba(52, 211, 153, 0.8); }
  .left { position: absolute; left: 56px; top: 168px; width: 640px; display: flex; flex-direction: column; gap: 18px; }
  .desk {
    position: relative; width: 640px; height: 352px; border-radius: 24px; overflow: hidden;
    border: 1px solid rgba(255,255,255,0.14);
    box-shadow: 0 26px 54px rgba(2, 6, 23, 0.42);
  }
  .desk.dark {
    background:
      radial-gradient(360px 280px at 76% 48%, rgba(56, 189, 248, 0.34), transparent 66%),
      linear-gradient(136deg, #081426 0%, #102744 48%, #1c4668 100%);
  }
  .desk.light {
    color: #1e293b;
    border-color: rgba(255,255,255,0.7);
    background:
      radial-gradient(360px 280px at 50% 84%, rgba(147, 197, 253, 0.42), transparent 66%),
      linear-gradient(136deg, #d9e8fa 0%, #edf3fb 48%, #e4edf8 100%);
  }
  .desk .label {
    position: absolute; left: 16px; top: 14px; z-index: 4;
    padding: 6px 11px; border-radius: 999px; font-size: 11px; font-weight: 600;
  }
  .desk.dark .label { background: rgba(8, 16, 31, 0.66); border: 1px solid rgba(191,219,254,0.2); color: #e0f2fe; }
  .desk.light .label { background: rgba(255,255,255,0.78); border: 1px solid rgba(30,64,175,0.12); color: #334155; }
  .desk .ghost {
    position: absolute; border-radius: 14px; padding: 13px; display: grid; gap: 9px; align-content: start;
  }
  .desk.dark .ghost { background: rgba(9, 18, 34, 0.5); border: 1px solid rgba(191,219,254,0.14); }
  .desk.light .ghost { background: rgba(255,255,255,0.58); border: 1px solid rgba(30,64,175,0.1); }
  .ghost .t { height: 8px; border-radius: 999px; }
  .desk.dark .ghost .t { background: rgba(191,219,254,0.18); }
  .desk.light .ghost .t { background: rgba(100,116,139,0.18); }
  .ghost .t.a { width: 72%; } .ghost .t.b { width: 48%; } .ghost .t.c { width: 84%; }
  .desk-frame {
    position: absolute; z-index: 3;
  }
  .desk-frame iframe { border: 0; background: transparent; display: block; }
  .desk.dark .desk-frame { right: 10px; top: 22px; width: ${darkW}px; height: ${darkH}px; transform: scale(0.63); transform-origin: top right; }
  .desk.dark .desk-frame iframe { width: ${darkW}px; height: ${darkH}px; }
  .desk.light .desk-frame { left: 50%; bottom: 8px; width: ${lightW}px; height: ${lightH}px; transform: translateX(-50%) scale(0.55); transform-origin: bottom center; }
  .desk.light .desk-frame iframe { width: ${lightW}px; height: ${lightH}px; }
  .right { position: absolute; left: 728px; top: 168px; width: 816px; }
  .console-card {
    width: 816px; height: 544px; border-radius: 24px; overflow: hidden;
    background: #0d1117; border: 1px solid rgba(255,255,255,0.18);
    box-shadow: 0 26px 58px rgba(2, 6, 23, 0.5);
  }
  .console-bar {
    height: 32px; display: flex; align-items: center; gap: 7px; padding: 0 14px;
    background: #121a27; border-bottom: 1px solid rgba(255,255,255,0.08);
    color: #9fb0c9; font-size: 11.5px;
  }
  .console-bar .d { width: 9px; height: 9px; border-radius: 50%; background: rgba(148,163,184,0.42); }
  .console-bar .name { margin-left: 6px; }
  .console-bar .live { margin-left: auto; color: #6ee7b7; }
  .console-card img { display: block; width: 816px; height: 512px; object-fit: cover; }
  .brands-card {
    margin-top: 16px; width: 816px; height: 200px; border-radius: 24px;
    background: rgba(13, 28, 48, 0.82); border: 1px solid rgba(125, 211, 252, 0.18);
    box-shadow: 0 20px 44px rgba(2, 6, 23, 0.32);
    padding: 16px 20px 14px;
  }
  .brands-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 13px; }
  .brands-title { font-size: 13px; font-weight: 700; color: #e0f2fe; letter-spacing: 0.01em; }
  .brands-sub { font-size: 11px; color: #8ea6c7; }
  .brand-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 4px; }
  .brand-item { width: 54px; display: flex; flex-direction: column; align-items: center; gap: 6px; }
  .brand-badge {
    width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
    background: #222733; color: #f4f4f5;
    box-shadow: 0 4px 12px rgba(2,6,23,0.35), inset 0 0 0 1px rgba(255,255,255,0.14);
  }
  .brand-badge .brand-icon { display: block; width: 68%; height: 68%; }
  .brand-badge.brand-png img { display: block; width: 68%; height: 68%; object-fit: contain; }
  .brand-name { font-size: 8.6px; color: #b7c9e4; white-space: nowrap; letter-spacing: 0.01em; }
  .bot-badge { overflow: hidden; background: #fef3c7; color: #ffffff; }
  .bot-badge img { width: 100%; height: 100%; display: block; object-fit: cover; }
  .bot-badge.emoji { background: #dbeafe; font-size: 21px; }
  .brand-divider { width: 1px; height: 54px; background: rgba(148, 163, 184, 0.24); margin: 0 4px; }
</style>
</head>
<body>
  <div class="grid"></div>
  <div class="cover">
    <div class="header">
      <img class="logo" src="${iconDataUri}" alt="">
      <div class="title-block">
        <div class="title-line"><h1>Agent Island</h1><span class="version">v0.2.4</span></div>
        <div class="subtitle">Bot-only floating island for Orca · click to expand grouped card · Windows + macOS</div>
      </div>
      <div class="feature-grid">
        <span class="feature"><i></i>Bot-only island · click to expand grouped card</span>
        <span class="feature"><i></i>10 SVG + 35 PNG original brand icons</span>
        <span class="feature"><i></i>4 dock edges · 16 px uncut shadow</span>
        <span class="feature"><i></i>Helper running · SHA-256 verified</span>
      </div>
    </div>
    <div class="left">
      <div class="desk dark">
        <div class="label">深色主题 · 右侧竖向胶囊 + 点击展开的 Bot 分组卡片</div>
        <div class="ghost" style="left:22px; top:62px; width:190px; height:128px;"><div class="t a"></div><div class="t c"></div><div class="t b"></div></div>
        <div class="ghost" style="left:34px; top:210px; width:168px; height:92px;"><div class="t c"></div><div class="t a"></div></div>
        <div class="desk-frame"><iframe src="${helperDarkSrc}" title="Dark right dock island"></iframe></div>
      </div>
      <div class="desk light">
        <div class="label">浅色主题 · 底部横向胶囊 + 点击展开的 Bot 分组卡片</div>
        <div class="ghost" style="left:22px; top:64px; width:190px; height:120px;"><div class="t a"></div><div class="t c"></div><div class="t b"></div></div>
        <div class="ghost" style="right:24px; top:62px; width:162px; height:104px;"><div class="t c"></div><div class="t a"></div></div>
        <div class="desk-frame"><iframe src="${helperLightSrc}" title="Light bottom dock island"></iframe></div>
      </div>
    </div>
    <div class="right">
      <div class="console-card">
        <div class="console-bar">
          <span class="d"></span><span class="d"></span><span class="d"></span>
          <span class="name">Agent Island 控制台 · 深色主题（真实 dist/panel.html 渲染）</span>
          <span class="live">● Helper 运行中 · PID 4242</span>
        </div>
        <img src="${consoleDarkDataUri}" alt="">
      </div>
      <div class="brands-card">
        <div class="brands-head">
          <span class="brands-title">10 SVG + 35 PNG original brand icons · neutral circles · Bot avatars</span>
          <span class="brands-sub">11 个代表性图标 · 全部为虚构示例数据</span>
        </div>
        <div class="brand-row">
          ${brandStrip}
          <div class="brand-divider"></div>
          <div class="brand-item"><span class="brand-badge bot-badge"><img src="${cartoonAvatar}" alt=""></span><span class="brand-name">Bot 卡通</span></div>
          <div class="brand-item"><span class="brand-badge bot-badge emoji">🛰️</span><span class="brand-name">Bot emoji</span></div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Capture driver
// ---------------------------------------------------------------------------

function pngDimensions(path) {
  const bytes = readFileSync(path);
  if (bytes.length < 24 || bytes.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error(`${path} is not a PNG`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const ALLOWED_PNG_CHUNKS = new Set(['IHDR', 'IDAT', 'IEND']);

// Store assets must contain only IHDR / IDAT / IEND chunks (no color-profile,
// text, or physical-pixel metadata). Returns the ordered chunk types.
function pngChunkTypes(path) {
  const bytes = readFileSync(path);
  if (bytes.length < 8 || bytes.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error(`${path} is not a PNG`);
  }
  let offset = 8;
  const types = [];
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    types.push(type);
    offset += 12 + length;
    if (type === 'IEND') break;
  }
  if (offset !== bytes.length) {
    throw new Error(`${path}: unexpected bytes after IEND`);
  }
  if (types[0] !== 'IHDR' || types[types.length - 1] !== 'IEND') {
    throw new Error(`${path}: PNG must start with IHDR and end with IEND`);
  }
  for (const type of types) {
    if (!ALLOWED_PNG_CHUNKS.has(type)) {
      throw new Error(`${path}: disallowed PNG chunk ${type} (only IHDR/IDAT/IEND allowed)`);
    }
  }
  if (!types.includes('IDAT')) throw new Error(`${path}: PNG has no IDAT chunk`);
  return types;
}

function capture(browser, { name, width, height, theme, html, outPath, tempDir }) {
  const htmlPath = join(tempDir, `${name}.html`);
  const profileDir = join(tempDir, `profile-${name}`);
  // Stage next to the final file so the post-validation rename is atomic on
  // the same volume and a failed capture never leaves a half-written image.
  const stagedPath = join(dirname(outPath), `.${name}.staged-${process.pid}.png`);
  rmSync(stagedPath, { force: true });
  writeFileSync(htmlPath, html, 'utf8');
  let moved = false;
  try {
    const result = spawnSync(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--allow-file-access-from-files',
        '--default-background-color=00000000',
        '--force-prefers-reduced-motion',
        '--force-device-scale-factor=1',
        `--user-data-dir=${profileDir}`,
        `--window-size=${width},${height}`,
        '--virtual-time-budget=4000',
        `--screenshot=${stagedPath}`,
        pathToFileURL(htmlPath).href
      ],
      { encoding: 'utf8', timeout: 90000, windowsHide: true }
    );
    if (result.error) throw result.error;
    const detail = `${(result.stderr || '').trim()} ${(result.stdout || '').trim()}`.trim();
    if (result.signal) {
      throw new Error(
        `${name}: headless browser was terminated by signal ${result.signal}${detail ? `: ${detail}` : ''}`
      );
    }
    if (result.status !== 0) {
      throw new Error(
        `${name}: headless browser exited with code ${result.status}${detail ? `: ${detail}` : ''}`
      );
    }
    if (!existsSync(stagedPath)) {
      throw new Error(`${name}: screenshot was not written${detail ? `: ${detail}` : ''}`);
    }
    const dimensions = pngDimensions(stagedPath);
    if (dimensions.width !== width || dimensions.height !== height) {
      throw new Error(
        `${name}: expected ${width}x${height}, got ${dimensions.width}x${dimensions.height}`
      );
    }
    const bytes = statSync(stagedPath).size;
    if (bytes <= 0) throw new Error(`${name}: screenshot file is empty`);
    const limitKey = name === 'icon' ? 'assets/icon.png' : `docs/screenshots/${name}.png`;
    const limit = IMAGE_LIMITS[limitKey];
    if (!limit) throw new Error(`${name}: no image limit configured for ${limitKey}`);
    if (bytes > limit.bytes) {
      throw new Error(`${name}: ${bytes} bytes exceeds limit ${limit.bytes}`);
    }
    pngChunkTypes(stagedPath);
    renameSync(stagedPath, outPath);
    moved = true;
    console.log(`[assets] ${name}: ${dimensions.width}x${dimensions.height} theme=${theme} ${bytes} bytes`);
    return bytes;
  } finally {
    if (!moved) rmSync(stagedPath, { force: true });
  }
}

if (!existsSync(panelPath)) {
  console.error(`missing ${panelPath}; run "node build.mjs" first`);
  process.exit(2);
}
for (const required of [helperIndexPath, helperCssPath, helperJsPath]) {
  if (!existsSync(required)) {
    console.error(`missing required helper UI source ${required}`);
    process.exit(2);
  }
}

const browser = findBrowser();
mkdirSync(outDir, { recursive: true });
mkdirSync(assetsDir, { recursive: true });
const tempDir = mkdtempSync(join(tmpdir(), 'agent-island-shots-'));

try {
  const cartoonAvatar = makeCartoonAvatarDataUri();
  const brandAssets = loadBrandAssets();
  const helperAvatars = {
    [BOT_AVATAR_KEY]: cartoonAvatar,
    'brand:dsh': brandAssets.png.dsh.dataUri,
    'brand:antigravity': brandAssets.png.antigravity.dataUri
  };
  const panelAvatars = {
    ...helperAvatars,
    'brand:hermes': brandAssets.png.hermes.dataUri
  };
  const metrics = scaledMetrics(HELPER_SCALE);
  const items = helperItems();
  const counts = helperCounts(items);

  const helperDarkPayload = helperPayload({
    theme: 'dark',
    dockEdge: 'right',
    cardSide: 'left',
    items,
    counts,
    metrics
  });
  const helperLightPayload = helperPayload({
    theme: 'light',
    dockEdge: 'bottom',
    cardSide: 'top',
    items,
    counts,
    metrics
  });
  const helperDarkPath = join(tempDir, 'helper-dark.html');
  const helperLightPath = join(tempDir, 'helper-light.html');
  writeFileSync(
    helperDarkPath,
    buildHelperHtml({ payload: helperDarkPayload, avatars: helperAvatars }),
    'utf8'
  );
  writeFileSync(
    helperLightPath,
    buildHelperHtml({ payload: helperLightPayload, avatars: helperAvatars }),
    'utf8'
  );
  const helperDarkSrc = pathToFileURL(helperDarkPath).href;
  const helperLightSrc = pathToFileURL(helperLightPath).href;

  // 1. Real control panel, dark and light themes.
  const manifestDigest = readManifestDigest('0.2.3');
  console.log(`[assets] helper manifest digest (0.2.3 win32-x64 historical): ${manifestDigest}`);
  const consoleBytes = {};
  for (const theme of ['dark', 'light']) {
    const state = panelState(theme, panelAvatars, manifestDigest);
    const html = buildPanelHtml(theme, state);
    consoleBytes[theme] = capture(browser, {
      name: `console-${theme}`,
      width: 1440,
      height: 900,
      theme,
      html,
      outPath: join(outDir, `console-${theme}.png`),
      tempDir
    });
  }

  // 2. Plugin/store icon.
  capture(browser, {
    name: 'icon',
    width: 512,
    height: 512,
    theme: 'brand',
    html: iconPageHtml(),
    outPath: iconPath,
    tempDir
  });

  // 3. Real Helper UI composed into sanitized desktop scenes.
  capture(browser, {
    name: 'island-dark',
    width: 1440,
    height: 900,
    theme: 'dark',
    html: sceneDarkHtml(helperDarkSrc),
    outPath: join(outDir, 'island-dark.png'),
    tempDir
  });
  capture(browser, {
    name: 'island-light',
    width: 1440,
    height: 900,
    theme: 'light',
    html: sceneLightHtml(helperLightSrc),
    outPath: join(outDir, 'island-light.png'),
    tempDir
  });

  // 4. Store cover combining the real desktop island scenes and console.
  const iconDataUri = `data:image/png;base64,${readFileSync(iconPath).toString('base64')}`;
  const consoleDarkDataUri = `data:image/png;base64,${readFileSync(join(outDir, 'console-dark.png')).toString('base64')}`;
  capture(browser, {
    name: 'cover',
    width: 1600,
    height: 1000,
    theme: 'dark',
    html: coverHtml({
      iconDataUri,
      consoleDarkDataUri,
      helperDarkSrc,
      helperLightSrc,
      cartoonAvatar,
      brandAssets
    }),
    outPath: join(outDir, 'cover.png'),
    tempDir
  });

  const manifestAssets = [
    iconPath,
    join(outDir, 'cover.png'),
    join(outDir, 'island-dark.png'),
    join(outDir, 'island-light.png'),
    join(outDir, 'console-dark.png'),
    join(outDir, 'console-light.png')
  ];
  for (const file of manifestAssets) {
    const chunks = [...new Set(pngChunkTypes(file))];
    console.log(`[assets] ${file}: chunks ${chunks.join(',')}`);
  }
  const total = manifestAssets.reduce((sum, file) => sum + statSync(file).size, 0);
  if (total > 8 * 1024 * 1024) {
    throw new Error(`manifest images total ${total} bytes exceeds 8 MB`);
  }
  console.log(
    `[assets] total manifest images: ${total} bytes (${(total / 1024 / 1024).toFixed(2)} MiB, limit 8 MB); console bytes ${JSON.stringify(consoleBytes)}`
  );
  console.log('[assets] done (fictional demo data only; console-narrow-520.png left untouched)');
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
