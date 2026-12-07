import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse, serialize } from 'parse5';

function visit(node, callback) {
  callback(node);
  for (const child of node.childNodes ?? []) visit(child, callback);
}

function findElement(document, tagName) {
  let match;
  visit(document, (node) => {
    if (!match && node.tagName === tagName) match = node;
  });
  return match;
}

function findSlot(document, marker, expectedParent) {
  const matches = [];
  visit(document, (node) => {
    if (node.nodeName === '#comment' && node.data.trim() === marker) {
      matches.push(node);
    }
  });

  if (matches.length !== 1) {
    throw new Error(`Expected exactly one <!-- ${marker} --> marker; found ${matches.length}.`);
  }

  const [slot] = matches;
  let ancestor = slot.parentNode;
  while (ancestor && ancestor.tagName !== expectedParent) ancestor = ancestor.parentNode;
  if (!ancestor || (expectedParent === 'head' && slot.parentNode !== ancestor)) {
    throw new Error(`The <!-- ${marker} --> marker must be inside <${expectedParent}>.`);
  }

  return slot;
}

function replaceNodeWithChildren(parent, target, children) {
  const index = parent.childNodes.indexOf(target);
  if (index === -1) throw new Error('Could not find the layout insertion point.');

  parent.childNodes.splice(index, 1, ...children);
  target.parentNode = null;
  for (const child of children) child.parentNode = parent;
}

function replaceLayoutTitle(layoutHead, pageHead) {
  const titles = (head) => head.childNodes.filter((node) => node.tagName === 'title');
  const layoutTitles = titles(layoutHead);
  const pageTitles = titles(pageHead);

  if (pageTitles.length > 1 || layoutTitles.length > 1) {
    throw new Error('A page and its layout can each contain at most one <title>.');
  }

  if (pageTitles.length === 1 && layoutTitles.length === 1) {
    const oldTitle = layoutTitles[0];
    layoutHead.childNodes.splice(layoutHead.childNodes.indexOf(oldTitle), 1);
    oldTitle.parentNode = null;
  }
}

function parseDocument(source, label) {
  const document = parse(source, { sourceCodeLocationInfo: true });
  const html = findElement(document, 'html');
  const head = findElement(document, 'head');
  const body = findElement(document, 'body');
  const hasDoctype = document.childNodes.some((node) => node.nodeName === '#documentType');

  if (!hasDoctype || !html?.sourceCodeLocation?.startTag ||
      !head?.sourceCodeLocation?.startTag || !body?.sourceCodeLocation?.startTag) {
    throw new Error(`${label} must be a complete HTML document with a doctype, <html>, <head>, and <body>.`);
  }

  return { document, html, head, body };
}

function uniqueMeta(head, selector, label) {
  const matches = head.childNodes.filter((node) => node.tagName === 'meta' && selector(node));
  if (matches.length > 1) throw new Error(`${label} must not contain duplicate matching <meta> elements.`);
  return matches[0];
}

function mergeDocumentSettings(layoutHead, pageHead) {
  const metadata = [
    ['charset', (node) => node.attrs.some((attr) => attr.name === 'charset')],
    ['viewport', (node) => node.attrs.some((attr) =>
      attr.name === 'name' && attr.value.toLowerCase() === 'viewport')],
  ];

  for (const [name, selector] of metadata) {
    const layoutMeta = uniqueMeta(layoutHead, selector, 'Layout');
    const pageMeta = uniqueMeta(pageHead, selector, 'Page');
    if (!layoutMeta || !pageMeta) continue;

    const attribute = name === 'charset' ? 'charset' : 'content';
    const layoutValue = layoutMeta.attrs.find((attr) => attr.name === attribute)?.value;
    const pageValue = pageMeta.attrs.find((attr) => attr.name === attribute)?.value;
    if (layoutValue?.toLowerCase() !== pageValue?.toLowerCase()) {
      throw new Error(`Layout and page specify conflicting <meta ${name}> values.`);
    }

    pageHead.childNodes.splice(pageHead.childNodes.indexOf(pageMeta), 1);
    pageMeta.parentNode = null;
  }
}

function mergeLanguage(layoutHtml, pageHtml) {
  const pageLanguage = pageHtml.attrs.find((attr) => attr.name === 'lang');
  if (!pageLanguage) return;

  const layoutLanguage = layoutHtml.attrs.find((attr) => attr.name === 'lang');
  if (layoutLanguage) layoutLanguage.value = pageLanguage.value;
  else layoutHtml.attrs.push({ name: 'lang', value: pageLanguage.value });
}

export function composeLayout(layoutSource, pageSource) {
  const layoutParts = parseDocument(layoutSource, 'Layout');
  const pageParts = parseDocument(pageSource, 'Page');
  const { document: layout, html: layoutHtml, head: layoutHead, body: layoutBody } = layoutParts;
  const { html: pageHtml, head: pageHead, body: pageBody } = pageParts;

  const headSlot = findSlot(layout, 'vjs:head', 'head');
  const contentSlot = findSlot(layout, 'vjs:content', 'body');
  mergeDocumentSettings(layoutHead, pageHead);
  replaceLayoutTitle(layoutHead, pageHead);
  mergeLanguage(layoutHtml, pageHtml);
  replaceNodeWithChildren(headSlot.parentNode, headSlot, [...pageHead.childNodes]);
  replaceNodeWithChildren(contentSlot.parentNode, contentSlot, [...pageBody.childNodes]);

  const titles = layoutHead.childNodes.filter((node) => node.tagName === 'title');
  if (titles.length !== 1) throw new Error('The composed document must have exactly one <title>.');

  for (const [name, selector] of [
    ['charset', (node) => node.attrs.some((attr) => attr.name === 'charset')],
    ['viewport', (node) => node.attrs.some((attr) =>
      attr.name === 'name' && attr.value.toLowerCase() === 'viewport')],
  ]) uniqueMeta(layoutHead, selector, 'Composed document');

  // Any unrecognized vjs markers are likely typos; don't silently publish them.
  visit(layout, (node) => {
    if (node.nodeName === '#comment' && /^vjs:/.test(node.data.trim())) {
      throw new Error(`Unknown layout marker <!-- ${node.data.trim()} -->.`);
    }
  });

  return serialize(layout);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [layoutPath, pagePath] = process.argv.slice(2);
  if (!layoutPath || !pagePath) {
    console.error('Usage: node compose.mjs <layout.html> <page.html>');
    process.exitCode = 2;
  } else {
    try {
      const [layoutSource, pageSource] = await Promise.all([
        readFile(layoutPath, 'utf8'),
        readFile(pagePath, 'utf8'),
      ]);
      process.stdout.write(composeLayout(layoutSource, pageSource));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  }
}
