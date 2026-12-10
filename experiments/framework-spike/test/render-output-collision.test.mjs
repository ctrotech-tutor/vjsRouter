import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import test from 'node:test';
import { renderRoutes } from '../scripts/framework/render.mjs';
import { withStagedOutput } from '../scripts/framework/output-transaction.mjs';

const rootLayout = ({ children }) => React.createElement(
  'html',
  null,
  React.createElement('body', null, children),
);
const page = () => React.createElement('main', null, 'generated route');
const notFoundPage = () => React.createElement('main', null, 'generated not found');

async function makeOutput(t, publicPath, content) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-render-output-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const publicFile = path.join(directory, publicPath);
  await mkdir(path.dirname(publicFile), { recursive: true });
  await writeFile(publicFile, content);
  return { directory, publicFile };
}

function fakeVite() {
  return {
    async ssrLoadModule() {
      return { default: rootLayout };
    },
  };
}

const route = {
  source: 'src/app/docs/page.tsx',
  output: 'docs/index.html',
  params: {},
  definition: {
    layouts: ['src/app/layout.tsx'],
    pageModule: { default: page },
  },
};

test('refuses to overwrite a public file at a generated route path', async (t) => {
  const sentinel = 'authored public asset must survive';
  const { directory, publicFile } = await makeOutput(t, 'docs/index.html', sentinel);

  await assert.rejects(renderRoutes({
    vite: fakeVite(),
    manifest: { staticRoutes: [route] },
    stylesheets: [],
    outputDirectory: directory,
    runtime: 'react',
  }), (error) => {
    assert.match(error.message, /src\/app\/docs\/page\.tsx/);
    assert.match(error.message, /docs\/index\.html/);
    assert.match(error.message, /conflicts with an existing public asset or directory/);
    assert.equal(error.cause?.code, 'EEXIST');
    return true;
  });

  assert.equal(await readFile(publicFile, 'utf8'), sentinel);
});

test('a public-asset collision aborts the staged build without replacing the previous output', async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-render-transaction-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const output = path.join(parent, 'dist');
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, 'previous.txt'), 'previous build survives');

  await assert.rejects(withStagedOutput(output, async (stage) => {
    const publicFile = path.join(stage, 'docs', 'index.html');
    await mkdir(path.dirname(publicFile), { recursive: true });
    await writeFile(publicFile, 'copied public file');
    await renderRoutes({
      vite: fakeVite(),
      manifest: { staticRoutes: [route] },
      stylesheets: [],
      outputDirectory: stage,
      runtime: 'react',
    });
  }), /conflicts with an existing public asset or directory/);

  assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'previous build survives');
  assert.deepEqual(await readdir(output), ['previous.txt']);
});

test('reports a public-file ancestor collision instead of a generic filesystem error', async (t) => {
  const sentinel = 'public path is a file';
  const { directory, publicFile } = await makeOutput(t, 'docs', sentinel);

  await assert.rejects(renderRoutes({
    vite: fakeVite(),
    manifest: { staticRoutes: [route] },
    stylesheets: [],
    outputDirectory: directory,
    runtime: 'react',
  }), (error) => {
    assert.match(error.message, /src\/app\/docs\/page\.tsx/);
    assert.match(error.message, /docs\/index\.html/);
    assert.match(error.message, /conflicts with an existing public asset or directory/);
    assert.equal(error.cause?.code, 'EEXIST');
    return true;
  });

  assert.equal(await readFile(publicFile, 'utf8'), sentinel);
});

test('refuses to overwrite a public 404.html with the generated not-found document', async (t) => {
  const sentinel = 'authored 404 file must survive';
  const { directory, publicFile } = await makeOutput(t, '404.html', sentinel);

  await assert.rejects(renderRoutes({
    vite: fakeVite(),
    manifest: {
      staticRoutes: [],
      notFound: { source: 'src/app/not-found.tsx', pageModule: { default: notFoundPage } },
    },
    stylesheets: [],
    outputDirectory: directory,
    runtime: 'react',
  }), (error) => {
    assert.match(error.message, /src\/app\/not-found\.tsx/);
    assert.match(error.message, /404\.html/);
    assert.equal(error.cause?.code, 'EEXIST');
    return true;
  });

  assert.equal(await readFile(publicFile, 'utf8'), sentinel);
});
