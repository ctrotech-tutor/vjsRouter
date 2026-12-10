import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export function validateExternalStylesheet({ href, integrity }) {
  let url;
  try {
    url = new URL(href);
  } catch {
    throw new Error('External stylesheet href must be an absolute HTTPS URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error(`External stylesheet URL must use HTTPS without credentials or a fragment: ${href}`);
  }
  if (typeof integrity !== 'string' || !/^sha384-[A-Za-z0-9+/]{64}$/.test(integrity)) {
    throw new Error(`External stylesheet ${href} must provide a valid SHA-384 integrity digest.`);
  }
  return {
    href: url.href,
    integrity,
    crossOrigin: 'anonymous',
    referrerPolicy: 'no-referrer',
  };
}

export async function externalStylesheetsForFramework(framework, projectRoot) {
  if (framework !== 'bootstrap-cdn') return [];
  const packagePath = path.join(projectRoot, 'node_modules', 'bootstrap', 'package.json');
  const packageInfo = JSON.parse(await readFile(packagePath, 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(packageInfo.version)) {
    throw new Error(`Bootstrap package version is not a stable release: ${packageInfo.version}`);
  }
  const cssPath = path.join(projectRoot, 'node_modules', 'bootstrap', 'dist', 'css', 'bootstrap.min.css');
  const css = await readFile(cssPath);
  const digest = createHash('sha384').update(css).digest('base64');
  return [validateExternalStylesheet({
    href: `https://cdn.jsdelivr.net/npm/bootstrap@${packageInfo.version}/dist/css/bootstrap.min.css`,
    integrity: `sha384-${digest}`,
  })];
}
