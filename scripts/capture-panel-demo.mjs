#!/usr/bin/env node
// Capture sanitized README screenshots of the Agent Island console panel using
// a fictional demo state and a headless local Chromium browser.
//
// Usage: node scripts/capture-panel-demo.mjs [outDir]
// Default outDir: docs/screenshots
//
// The real `dist/panel.html` is copied to a temp file with a mock `window.orca`
// frame injected before the bundle runs. No real workspace names, Bot names or
// filesystem paths are used anywhere in the demo data.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(process.argv[2] || join(root, 'docs', 'screenshots'));
const panelPath = join(root, 'dist', 'panel.html');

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

function demoStateScript() {
  // Executed inside the page; builds a complete IslandStateView from purely
  // fictional demo data.
  return `(() => {
    const now = Date.now();
    const items = [
      {
        id: 'agent:demo-ws-1:demo-term-1',
        kind: 'agent',
        source: 'terminal',
        state: 'blocked',
        unread: true,
        title: '检查示例发布清单',
        subtitle: '示例项目 Alpha',
        agent: 'Claude 示例',
        workspaceId: 'demo-ws-1',
        workspaceName: '示例项目 Alpha',
        terminalId: 'demo-term-1',
        sessionId: 'demo-session-1',
        tokens: 12345,
        messageCount: 6,
        startedAt: now - 180000,
        updatedAt: now - 18000,
        elapsedMs: 18000,
        question: '是否继续执行示例发布步骤？',
        target: { type: 'terminal', workspaceId: 'demo-ws-1', terminalId: 'demo-term-1' }
      },
      {
        id: 'agent:demo-ws-2:demo-term-2',
        kind: 'agent',
        source: 'terminal',
        state: 'waiting',
        unread: true,
        title: '等待示例接口字段确认',
        subtitle: '示例项目 Beta',
        agent: 'Codex 示例',
        workspaceId: 'demo-ws-2',
        workspaceName: '示例项目 Beta',
        terminalId: 'demo-term-2',
        sessionId: 'demo-session-2',
        tokens: 8420,
        messageCount: 4,
        startedAt: now - 240000,
        updatedAt: now - 42000,
        elapsedMs: 42000,
        question: '请确认示例接口的字段顺序是否沿用旧版。',
        target: { type: 'workspace', workspaceId: 'demo-ws-2' }
      },
      {
        id: 'agent:demo-ws-1:demo-term-3',
        kind: 'agent',
        source: 'terminal',
        state: 'working',
        unread: false,
        title: '整理公开文档大纲',
        subtitle: '示例项目 Alpha',
        agent: 'Claude 示例',
        workspaceId: 'demo-ws-1',
        workspaceName: '示例项目 Alpha',
        terminalId: 'demo-term-3',
        sessionId: 'demo-session-3',
        tokens: 8300,
        messageCount: 3,
        startedAt: now - 65000,
        updatedAt: now - 2000,
        elapsedMs: 65000,
        target: { type: 'terminal', workspaceId: 'demo-ws-1', terminalId: 'demo-term-3' }
      },
      {
        id: 'bot:item:2',
        kind: 'bot',
        source: 'bot_chat',
        state: 'done',
        unread: true,
        title: '汇总本周示例待办',
        subtitle: '示例 Bot 会话',
        botName: '示例 Bot',
        itemNumber: 2,
        tokens: 0,
        messageCount: 2,
        startedAt: now - 90000,
        updatedAt: now - 30000,
        finishedAt: now - 30000,
        elapsedMs: 1200,
        question: '示例 Bot 已完成本周待办汇总，点击查看。',
        target: { type: 'bot_chat', bot: '示例 Bot', chatId: 'demo-chat-1' }
      },
      {
        id: 'agent:demo-ws-3:demo-term-4',
        kind: 'agent',
        source: 'terminal',
        state: 'failed',
        unread: true,
        title: '排查示例构建失败',
        subtitle: '示例工作室 Gamma',
        agent: '示例 Agent Gamma',
        workspaceId: 'demo-ws-3',
        workspaceName: '示例工作室 Gamma',
        terminalId: 'demo-term-4',
        tokens: 5120,
        messageCount: 5,
        startedAt: now - 150000,
        updatedAt: now - 120000,
        finishedAt: now - 120000,
        elapsedMs: 15000,
        target: { type: 'workspace', workspaceId: 'demo-ws-3' }
      }
    ];
    const counts = {
      working: 1,
      blocked: 1,
      waiting: 1,
      done: 1,
      failed: 1,
      unreadDone: 2,
      needsYou: 2,
      total: items.length
    };
    const state = {
      generatedAt: now,
      settings: {
        visibility: 'when-minimized',
        dockEdge: 'right',
        enableBotMonitor: true,
        enableNotifications: true,
        helperBinaryPath: ''
      },
      islandVisible: true,
      counts,
      items,
      helper: {
        phase: 'running',
        platform: 'win32-x64',
        supported: true,
        version: '0.1.0',
        binaryPath: null,
        source: 'cache',
        cached: true,
        customPath: '',
        manifestReady: false,
        manifestDigest: null,
        running: true,
        pid: 4242,
        readyAt: now - 600000,
        helperVersion: '0.1.0',
        lastError: null,
        summary: 'Helper 正在运行，负责绘制桌面悬浮岛。'
      },
      botMonitor: {
        enabled: true,
        ok: true,
        bots: 12,
        needsYou: 1,
        items: 2,
        lastPolledAt: now - 15000,
        lastError: null,
        pollIntervalMs: 60000,
        throttled: false
      },
      degraded: false,
      degradedReason: null,
      protocolVersion: 1,
      platform: 'win32-x64',
      helperVersion: '0.1.0'
    };
    window.orca = {
      on: () => {},
      plugin: {
        request: (name) => Promise.resolve(name === 'island.getState' ? state : { ok: true, state }),
        on: () => {}
      }
    };
  })();`;
}

function buildHtml(theme) {
  const source = readFileSync(panelPath, 'utf8');
  let html = source.replace(/<html([^>]*)class="(?:dark|light)"/, `<html$1class="${theme}"`);
  const marker = '<script>';
  const index = html.lastIndexOf(marker);
  if (index < 0) throw new Error('panel.html has no inline script tag');
  const mock = `<script>${demoStateScript()}</script>\n  `;
  html = `${html.slice(0, index)}${mock}${html.slice(index)}`;
  return html;
}

const shots = [
  { name: 'console-light.png', theme: 'light', width: 1280, height: 932 },
  { name: 'console-dark.png', theme: 'dark', width: 1440, height: 932 },
  { name: 'console-narrow-520.png', theme: 'dark', width: 520, height: 932 }
];

if (!existsSync(panelPath)) {
  console.error(`missing ${panelPath}; run "node build.mjs" first`);
  process.exit(2);
}

const browser = findBrowser();
mkdirSync(outDir, { recursive: true });
const tempDir = mkdtempSync(join(tmpdir(), 'agent-island-shots-'));

try {
  for (const shot of shots) {
    const htmlPath = join(tempDir, `${shot.name}.html`);
    const profileDir = join(tempDir, `profile-${shot.name}`);
    writeFileSync(htmlPath, buildHtml(shot.theme), 'utf8');
    const outPath = join(outDir, shot.name);
    const result = spawnSync(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--force-device-scale-factor=1',
        `--user-data-dir=${profileDir}`,
        `--window-size=${shot.width},${shot.height}`,
        '--virtual-time-budget=3500',
        `--screenshot=${outPath}`,
        pathToFileURL(htmlPath).href
      ],
      { encoding: 'utf8', timeout: 60000, windowsHide: true }
    );
    if (result.error) throw result.error;
    if (!existsSync(outPath)) {
      throw new Error(`screenshot not written for ${shot.name}: ${result.stderr || result.stdout}`);
    }
    const stats = statSync(outPath);
    console.log(`[shots] ${shot.name}: ${shot.width}x${shot.height} theme=${shot.theme} ${stats.size} bytes`);
  }
  console.log('[shots] done (demo data only; no real workspace/Bot names or user paths)');
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
