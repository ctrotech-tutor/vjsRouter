import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import tailwindcss from '@tailwindcss/vite';

const siteBase = process.env.DOCS_BASE ?? '/';
const normalizedBase = `/${siteBase.replace(/^\/+|\/+$/g, '')}`;
const basePrefix = normalizedBase === '/' ? '' : normalizedBase;
const docsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../docs');

function rewriteMarkdownDocLinks() {
  return (tree, file) => {
    if (!file.path) return;
    const currentFile = path.relative(docsRoot, file.path).replaceAll(path.sep, '/');
    if (currentFile.startsWith('../') || path.isAbsolute(currentFile) || !currentFile.endsWith('.md')) return;
    const currentId = currentFile.slice(0, -3);
    const pending = [tree];
    while (pending.length > 0) {
      const node = pending.pop();
      if (!node || typeof node !== 'object') continue;
      if (node.type === 'link' && typeof node.url === 'string') {
        const hashIndex = node.url.indexOf('#');
        const pathPart = hashIndex === -1 ? node.url : node.url.slice(0, hashIndex);
        const hash = hashIndex === -1 ? '' : node.url.slice(hashIndex);
        if (pathPart.endsWith('.md') && !pathPart.startsWith('/') && !pathPart.startsWith('//') && !/^[a-z][a-z\d+.-]*:/i.test(pathPart)) {
          const targetId = path.posix.normalize(path.posix.join(path.posix.dirname(currentId), pathPart)).slice(0, -3);
          if (targetId !== '..' && !targetId.startsWith('../')) {
            node.url = `${basePrefix}/docs/${targetId}/${hash}`;
          }
        }
      }
      if (Array.isArray(node.children)) pending.push(...node.children);
    }
  };
}

export default defineConfig({
  site: process.env.DOCS_SITE ?? 'https://vjsrouter.vercel.app',
  base: normalizedBase,
  output: 'static',
  trailingSlash: 'always',
  markdown: {
    processor: unified({ remarkPlugins: [rewriteMarkdownDocLinks] }),
  },
  vite: {
    plugins: [tailwindcss()],
    server: {
      allowedHosts: true,
    },
  },
});
