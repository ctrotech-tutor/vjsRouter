import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import React, { Suspense, lazy } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import test from 'node:test';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function collectStream() {
  const output = new PassThrough();
  const chunks = [];
  const completed = new Promise((resolve, reject) => {
    output.once('end', resolve);
    output.once('error', reject);
  });
  let resolveFirstChunk;
  let rejectFirstChunk;
  const firstChunk = new Promise((resolve, reject) => {
    resolveFirstChunk = resolve;
    rejectFirstChunk = reject;
  });
  output.on('data', (chunk) => {
    chunks.push(chunk);
    if (!resolveFirstChunk) return;
    const resolve = resolveFirstChunk;
    resolveFirstChunk = null;
    rejectFirstChunk = null;
    resolve(chunk.toString('utf8'));
  });
  return {
    output,
    chunks,
    firstChunk,
    completed,
    failBeforeFirstChunk(error) {
      rejectFirstChunk?.(error);
      rejectFirstChunk = null;
      resolveFirstChunk = null;
    },
    html() { return Buffer.concat(chunks).toString('utf8'); },
  };
}

test('React streams the shell and fallback before deferred content, then appends a reveal script', { timeout: 2_000 }, async () => {
  const data = deferred();
  const LazySection = lazy(() => data.promise);
  const tree = React.createElement('html', null,
    React.createElement('body', null,
      React.createElement('header', null, 'Report shell'),
      React.createElement(Suspense, { fallback: React.createElement('p', null, 'Loading report data') },
        React.createElement(LazySection),
      ),
    ),
  );
  const stream = collectStream();
  let controller;
  controller = renderToPipeableStream(tree, {
    onShellReady() { controller.pipe(stream.output); },
    onShellError(error) { stream.failBeforeFirstChunk(error); },
    onError(error) { stream.failBeforeFirstChunk(error); },
  });

  const shellChunk = await stream.firstChunk;
  assert.match(shellChunk, /Report shell/);
  assert.match(shellChunk, /Loading report data/);
  assert.doesNotMatch(shellChunk, /Deferred report content/);

  data.resolve({ default: () => React.createElement('article', null, 'Deferred report content') });
  await stream.completed;
  const html = stream.html();
  assert.match(html, /Deferred report content/);
  assert.match(html, /<script(?:\s|>)/, 'React emits inline JavaScript to reveal the completed Suspense segment');
});

test('a shell error is reported before any response body can be committed', { timeout: 2_000 }, async () => {
  function BrokenShell() {
    throw new Error('shell render failed');
  }
  const stream = collectStream();
  const shellError = new Promise((resolve) => {
    renderToPipeableStream(React.createElement(BrokenShell), {
      onShellReady() { assert.fail('a broken shell must not be reported ready'); },
      onShellError: resolve,
      onError() {},
    });
  });
  const error = await shellError;
  stream.failBeforeFirstChunk(error);
  await assert.rejects(stream.firstChunk, /shell render failed/);
  assert.equal(stream.chunks.length, 0);
});

test('an error in a suspended segment after shell output uses client-recovery markup, not a new HTTP error response', { timeout: 2_000 }, async () => {
  const data = deferred();
  const LazySection = lazy(() => data.promise);
  const tree = React.createElement('main', null,
    React.createElement('h1', null, 'Report shell'),
    React.createElement(Suspense, { fallback: React.createElement('p', null, 'Loading details') }, React.createElement(LazySection)),
  );
  const stream = collectStream();
  const renderErrors = [];
  let controller;
  controller = renderToPipeableStream(tree, {
    onShellReady() { controller.pipe(stream.output); },
    onShellError(error) { stream.failBeforeFirstChunk(error); },
    onError(error) { renderErrors.push(error); },
  });

  await stream.firstChunk;
  data.reject(new Error('deferred render failed'));
  await stream.completed;
  const html = stream.html();
  assert.equal(renderErrors.length, 1);
  assert.match(html, /Loading details/);
  assert.match(html, /\$RX\(/, 'React emits recovery JavaScript for the failed Suspense boundary');
  assert.match(html, /Switched to client rendering because the server rendering errored/);
});

test('aborting after shell output leaves a fallback and emits client-recovery markup', { timeout: 2_000 }, async () => {
  const never = new Promise(() => {});
  const LazySection = lazy(() => never);
  const tree = React.createElement('main', null,
    React.createElement('h1', null, 'Report shell'),
    React.createElement(Suspense, { fallback: React.createElement('p', null, 'Loading details') }, React.createElement(LazySection)),
  );
  const stream = collectStream();
  const renderErrors = [];
  let controller;
  controller = renderToPipeableStream(tree, {
    onShellReady() { controller.pipe(stream.output); },
    onShellError(error) { stream.failBeforeFirstChunk(error); },
    onError(error) { renderErrors.push(error); },
  });

  await stream.firstChunk;
  controller.abort(new Error('stream deadline'));
  await stream.completed;
  const html = stream.html();
  assert.equal(renderErrors.length, 1);
  assert.match(html, /Loading details/);
  assert.match(html, /\$RX\(/, 'React emits recovery JavaScript when the render is aborted');
  assert.match(html, /server rendering aborted/);
});
