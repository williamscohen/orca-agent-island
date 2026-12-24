#!/usr/bin/env node
// NDJSON lifecycle smoke test for the native helper.
//
// Usage: node scripts/helper-smoke.mjs [path-to-helper-binary]
// The binary may also be supplied via HELPER_BIN (used by CI after a
// `cargo build --target ...`); positional arguments win over the env var.
// Default binary: helper/target/release/orca-agent-island-helper[.exe]
//
// The helper is spawned with stdio pipes only (shell:false) and receives
// `visible: true, visibility: "when-minimized"` so that, while an Orca main
// window is visible, the island stays hidden and nothing pops up on screen.
// The first stdout line must be `ready` within 10 seconds; `shutdown` and
// stdin EOF must both make the helper exit promptly with no stray process.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const exeName = process.platform === 'win32' ? 'orca-agent-island-helper.exe' : 'orca-agent-island-helper';
const binaryArg = (process.argv[2] || process.env.HELPER_BIN || '').trim();
const binary = resolve(binaryArg || join(root, 'helper', 'target', 'release', exeName));
const expectedPlatform =
  process.platform === 'win32'
    ? 'win32-x64'
    : process.platform === 'darwin'
      ? process.arch === 'arm64'
        ? 'darwin-arm64'
        : 'darwin-x64'
      : null;

if (!existsSync(binary)) {
  console.error(`helper binary not found: ${binary}`);
  process.exit(2);
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function now() {
  return Date.now();
}

function demoSnapshot(seq) {
  const base = now();
  return {
    type: 'snapshot',
    seq,
    generatedAt: base,
    counts: {
      working: 1,
      blocked: 1,
      waiting: 0,
      done: 1,
      failed: 1,
      unreadDone: 1,
      needsYou: 1,
      total: 4,
    },
    items: [
      {
        id: 'demo-agent-working',
        kind: 'agent',
        source: 'terminal',
        state: 'working',
        unread: false,
        title: '整理公开文档大纲（示例）',
        subtitle: '示例项目 Alpha',
        agent: '示例 Agent A',
        workspaceId: 'demo-ws-1',
        workspaceName: '示例项目 Alpha',
        terminalId: 'demo-term-1',
        elapsedMs: 42_000,
        tokens: 12_345,
        target: { type: 'terminal', terminalId: 'demo-term-1', workspaceId: 'demo-ws-1' },
      },
      {
        id: 'demo-agent-blocked',
        kind: 'agent',
        source: 'terminal',
        state: 'blocked',
        unread: true,
        title: '等待确认发布清单（示例）',
        subtitle: '示例项目 Beta',
        agent: '示例 Agent B',
        workspaceId: 'demo-ws-2',
        workspaceName: '示例项目 Beta',
        terminalId: 'demo-term-2',
        elapsedMs: 7_000,
        question: '是否继续执行示例发布步骤？',
        target: { type: 'terminal', terminalId: 'demo-term-2', workspaceId: 'demo-ws-2' },
      },
      {
        id: 'demo-bot-done',
        kind: 'bot',
        source: 'bot_chat',
        state: 'done',
        unread: true,
        title: '汇总本周待办（示例）',
        subtitle: '示例 Bot 会话',
        botName: '示例 Bot',
        itemNumber: 2,
        elapsedMs: 0,
        finishedAt: base,
        messageCount: 2,
        target: { type: 'bot_chat', bot: '示例 Bot', chatId: 'demo-chat-1' },
      },
      {
        id: 'demo-agent-failed',
        kind: 'agent',
        source: 'terminal',
        state: 'failed',
        unread: true,
        title: '示例构建任务失败',
        agent: '示例 Agent C',
        workspaceId: 'demo-ws-3',
        workspaceName: '示例项目 Gamma',
        terminalId: 'demo-term-3',
        elapsedMs: 15_000,
        target: { type: 'terminal', terminalId: 'demo-term-3', workspaceId: 'demo-ws-3' },
      },
    ],
  };
}

function startHelper() {
  const child = spawn(binary, [], {
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const lines = [];
  const waiters = [];
  let buffered = '';
  let stderr = '';
  let exited = null;

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffered += chunk;
    let index;
    while ((index = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, index).trimEnd();
      buffered = buffered.slice(index + 1);
      if (line.length === 0) continue;
      let parsed = null;
      try {
        parsed = JSON.parse(line);
      } catch {
        parsed = null;
      }
      const entry = { raw: line, parsed };
      lines.push(entry);
      for (const waiter of waiters.splice(0)) {
        waiter();
      }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    if (stderr.length < 4096) stderr += chunk;
  });
  const exitPromise = new Promise((resolvePromise) => {
    child.on('exit', (code, signal) => {
      exited = { code, signal };
      resolvePromise(exited);
    });
  });

  async function waitForLine(predicate, timeoutMs, label) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = lines.find(predicate);
      if (found) return found;
      if (exited) {
        throw new Error(`helper exited before ${label}: ${JSON.stringify(exited)} stderr=${stderr}`);
      }
      await Promise.race([sleep(25), new Promise((r) => waiters.push(r))]);
    }
    throw new Error(`timeout waiting for ${label}; lines=${JSON.stringify(lines)} stderr=${stderr}`);
  }

  async function waitForExit(timeoutMs, label) {
    const result = await Promise.race([
      exitPromise,
      sleep(timeoutMs).then(() => null),
    ]);
    if (!result) {
      throw new Error(`timeout waiting for exit (${label}); stderr=${stderr}`);
    }
    return result;
  }

  return { child, lines, exitPromise, waitForLine, waitForExit, getStderr: () => stderr };
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`assertion failed: ${message}`);
  }
}

function validateReady(entry, label) {
  assert(entry && entry.parsed, `${label}: ready line must be valid JSON: ${entry && entry.raw}`);
  const ready = entry.parsed;
  assert(ready.type === 'ready', `${label}: first line type must be ready, got ${ready.type}`);
  assert(ready.protocol === 1, `${label}: protocol must be 1`);
  assert(typeof ready.helperVersion === 'string' && ready.helperVersion.length > 0, `${label}: helperVersion`);
  assert(typeof ready.platform === 'string', `${label}: platform`);
  if (expectedPlatform) {
    assert(ready.platform === expectedPlatform, `${label}: platform expected ${expectedPlatform}, got ${ready.platform}`);
  }
  assert(Array.isArray(ready.capabilities), `${label}: capabilities array`);
}

function runningHelperProcesses() {
  if (process.platform === 'win32') {
    const result = spawnSync('tasklist', ['/FI', 'IMAGENAME eq orca-agent-island-helper.exe', '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    const out = `${result.stdout || ''}\n${result.stderr || ''}`;
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /orca-agent-island-helper/i.test(line));
  }
  const result = spawnSync('pgrep', ['-fl', 'orca-agent-island-helper'], { encoding: 'utf8' });
  return `${result.stdout || ''}`.trim().split(/\r?\n/).filter(Boolean);
}

async function runShutdownScenario() {
  const helper = startHelper();
  const ready = await helper.waitForLine((entry) => entry.parsed && entry.parsed.type === 'ready', 10_000, 'ready');
  validateReady(ready, 'shutdown-run');
  assert(helper.lines[0] === ready, 'first stdout line must be ready');

  helper.child.stdin.write(`${JSON.stringify({
    type: 'config',
    revision: 1,
    visible: true,
    visibility: 'when-minimized',
    dockEdge: 'right',
    monitorBot: true,
    locale: 'zh-CN',
  })}\n`);
  helper.child.stdin.write(`${JSON.stringify({ type: 'theme', mode: 'dark' })}\n`);
  helper.child.stdin.write(`${demoSnapshot(1)}\n`);
  // Malformed lines must be dropped without crashing or corrupting stdout.
  helper.child.stdin.write('not json at all\n');
  helper.child.stdin.write(`${JSON.stringify({ type: 'unknown_kind' })}\n`);
  helper.child.stdin.write(`${JSON.stringify({ type: 'snapshot', seq: 2 })}\n`);
  helper.child.stdin.write('\n');
  helper.child.stdin.write(`${JSON.stringify(demoSnapshot(2))}\n`);

  // Wait for at least one helper → worker message (visibility update).
  const event = await helper.waitForLine(
    (entry) => entry.parsed && entry.parsed.type !== 'ready',
    4_000,
    'visibility or error event',
  );
  assert(event.parsed && typeof event.parsed.type === 'string', 'emitted line must be JSON with type');
  assert(
    ['orca_visibility_changed', 'error', 'dock_moved'].includes(event.parsed.type),
    `unexpected initial event type: ${event.parsed.type}`,
  );
  for (const entry of helper.lines) {
    assert(entry.parsed !== null, `stdout must contain only JSON lines, got: ${entry.raw}`);
    assert(!entry.raw.includes('\r'), 'stdout lines must use LF only');
  }

  const shutdownAt = Date.now();
  helper.child.stdin.write(`${JSON.stringify({ type: 'shutdown', reason: 'smoke' })}\n`);
  const exit = await helper.waitForExit(2_000, 'shutdown');
  const elapsed = Date.now() - shutdownAt;
  assert(exit.code === 0, `shutdown exit code expected 0, got ${JSON.stringify(exit)} stderr=${helper.getStderr()}`);
  console.log(`[smoke] shutdown run: ready=${ready.parsed.helperVersion}/${ready.parsed.platform}, exit=${exit.code} in ${elapsed}ms, lines=${helper.lines.length}`);
}

async function runEofScenario() {
  const helper = startHelper();
  const ready = await helper.waitForLine((entry) => entry.parsed && entry.parsed.type === 'ready', 10_000, 'ready');
  validateReady(ready, 'eof-run');
  assert(helper.lines[0] === ready, 'first stdout line must be ready');
  helper.child.stdin.write(`${JSON.stringify({ type: 'theme', mode: 'light' })}\n`);
  await sleep(200);
  const closedAt = Date.now();
  helper.child.stdin.end();
  const exit = await helper.waitForExit(2_000, 'stdin EOF');
  const elapsed = Date.now() - closedAt;
  assert(exit.code === 0, `EOF exit code expected 0, got ${JSON.stringify(exit)} stderr=${helper.getStderr()}`);
  console.log(`[smoke] eof run: ready=${ready.parsed.helperVersion}/${ready.parsed.platform}, exit=${exit.code} in ${elapsed}ms`);
}

try {
  await runShutdownScenario();
  await runEofScenario();
  await sleep(300);
  const stray = runningHelperProcesses();
  assert(stray.length === 0, `residual helper processes: ${stray.join(' | ')}`);
  console.log('[smoke] PASS: no residual orca-agent-island-helper processes');
  process.exit(0);
} catch (err) {
  console.error(`[smoke] FAIL: ${err.message}`);
  for (const line of runningHelperProcesses()) {
    console.error(`[smoke] residual: ${line}`);
  }
  process.exit(1);
}
