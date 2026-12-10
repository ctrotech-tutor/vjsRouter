import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { runStartCommand } from '../dist-ssr/server/start.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function waitForText(child, predicate, timeoutMs = 8_000) {
  return new Promise((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(() => reject(new Error(`Timed out waiting for child output. Captured: ${output}`)), timeoutMs);
    const collect = (chunk) => {
      output += chunk.toString();
      if (!predicate(output)) return;
      clearTimeout(timeout);
      child.stdout.off('data', collect);
      child.stderr.off('data', collect);
      resolve(output);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code) => {
      if (!predicate(output)) {
        clearTimeout(timeout);
        reject(new Error(`Start command exited with ${code} before expected output. Captured: ${output}`));
      }
    });
  });
}

test('built start command launches and binds the configured host and port', async () => {
  const child = spawn(process.execPath, ['dist-ssr/server/start.mjs'], {
    cwd: projectRoot,
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const listening = await waitForText(child, (text) => /vjsRouter SSR server listening on 127\.0\.0\.1:\d+/.test(text));
    const match = listening.match(/listening on 127\.0\.0\.1:(\d+)/);
    assert.ok(match);
    assert.ok(Number(match[1]) > 0);
    if (process.platform !== 'win32') {
      const stopped = waitForText(child, (text) => /HTTP server stopped\./.test(text));
      child.kill('SIGTERM');
      const output = await stopped;
      assert.match(output, /SIGTERM received; draining HTTP connections\./);
      assert.match(output, /HTTP server stopped\./);
      const exitCode = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', resolve);
      });
      assert.equal(exitCode, 0);
    }
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.once('exit', resolve));
    }
  }
});

test('generated start handler drains cleanly when it receives SIGTERM', async () => {
  const processObject = Object.assign(new EventEmitter(), { exitCode: undefined });
  let markStopped;
  const stopped = new Promise((resolve) => { markStopped = resolve; });
  const messages = [];
  const logger = {
    log(message) {
      messages.push(message);
      if (message === 'HTTP server stopped.') markStopped();
    },
    error(message) { messages.push(message); },
  };
  const runtime = await runStartCommand({
    env: { HOST: '127.0.0.1', PORT: '0' },
    logger,
    processObject,
  });
  processObject.emit('SIGTERM');
  await stopped;
  assert.equal(runtime.shuttingDown, true);
  assert.equal(processObject.exitCode, 0);
  assert.ok(messages.includes('SIGTERM received; draining HTTP connections.'));
});
