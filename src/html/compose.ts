import { parse, serialize, type DefaultTreeAdapterTypes } from 'parse5';
import { UserError } from '../errors.ts';

type Document = DefaultTreeAdapterTypes.Document;
type Element = DefaultTreeAdapterTypes.Element;
type CommentNode = DefaultTreeAdapterTypes.CommentNode;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type Node = DefaultTreeAdapterTypes.Node;

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

function isComment(node: Node): node is CommentNode {
  return node.nodeName === '#comment';
}

function visit(node: Node, callback: (node: Node) => void): void {
  callback(node);
  if ('childNodes' in node) {
    for (const child of node.childNodes) visit(child, callback);
  }
}

function findElement(document: Document, tagName: string): Element | undefined {
  let match: Element | undefined;
  visit(document, (node) => {
    if (!match && isElement(node) && node.tagName === tagName) match = node;
  });
  return match;
}

function parseDocument(source: string, label: string): {
  document: Document;
  html: Element;
  head: Element;
  body: Element;
} {
  const document = parse(source, { sourceCodeLocationInfo: true });
  const html = findElement(document, 'html');
  const head = findElement(document, 'head');
  const body = findElement(document, 'body');
  const hasDoctype = document.childNodes.some((node) => node.nodeName === '#documentType');

  if (!hasDoctype || !html?.sourceCodeLocation?.startTag ||
      !head?.sourceCodeLocation?.startTag || !body?.sourceCodeLocation?.startTag) {
    throw new UserError(`${label} must be a complete HTML document with a doctype, <html>, <head>, and <body>.`);
  }
  return { document, html, head, body };
}

function findSlot(document: Document, marker: string, expectedParent: 'head' | 'body'): CommentNode {
  const matches: CommentNode[] = [];
  visit(document, (node) => {
    if (isComment(node) && node.data.trim() === marker) matches.push(node);
  });

  if (matches.length !== 1) {
    throw new UserError(`Expected exactly one <!-- ${marker} --> marker; found ${matches.length}.`);
  }

  const slot = matches[0];
  if (!slot) throw new UserError(`Missing <!-- ${marker} --> marker.`);

  let ancestor: ParentNode | null = slot.parentNode;
  while (ancestor && (!isElement(ancestor) || ancestor.tagName !== expectedParent)) {
    ancestor = 'parentNode' in ancestor ? ancestor.parentNode : null;
  }
  if (!ancestor || (expectedParent === 'head' && slot.parentNode !== ancestor)) {
    throw new UserError(`The <!-- ${marker} --> marker must be inside <${expectedParent}>.`);
  }
  return slot;
}

function replaceNodeWithChildren(parent: ParentNode | null, target: CommentNode, children: ChildNode[]): void {
  if (!parent) throw new UserError('Could not find the layout insertion point.');
  const index = parent.childNodes.indexOf(target);
  if (index === -1) throw new UserError('Could not find the layout insertion point.');

  parent.childNodes.splice(index, 1, ...children);
  target.parentNode = null;
  for (const child of children) child.parentNode = parent;
}

function directElements(parent: Element, tagName: string): Element[] {
  return parent.childNodes.filter((node): node is Element => isElement(node) && node.tagName === tagName);
}

function replaceLayoutTitle(layoutHead: Element, pageHead: Element): void {
  const layoutTitles = directElements(layoutHead, 'title');
  const pageTitles = directElements(pageHead, 'title');
  if (pageTitles.length > 1 || layoutTitles.length > 1) {
    throw new UserError('A page and its layout can each contain at most one <title>.');
  }

  if (pageTitles.length === 1 && layoutTitles.length === 1) {
    const oldTitle = layoutTitles[0];
    if (oldTitle) {
      layoutHead.childNodes.splice(layoutHead.childNodes.indexOf(oldTitle), 1);
      oldTitle.parentNode = null;
    }
  }
}

function uniqueMeta(head: Element, selector: (node: Element) => boolean, label: string): Element | undefined {
  const matches = directElements(head, 'meta').filter(selector);
  if (matches.length > 1) throw new UserError(`${label} must not contain duplicate matching <meta> elements.`);
  return matches[0];
}

function mergeDocumentSettings(layoutHead: Element, pageHead: Element): void {
  const metadata = [
    ['charset', (node: Element) => node.attrs.some((attr) => attr.name === 'charset')],
    ['viewport', (node: Element) => node.attrs.some((attr) =>
      attr.name === 'name' && attr.value.toLowerCase() === 'viewport')],
  ] as const;

  for (const [name, selector] of metadata) {
    const layoutMeta = uniqueMeta(layoutHead, selector, 'Layout');
    const pageMeta = uniqueMeta(pageHead, selector, 'Page');
    if (!layoutMeta || !pageMeta) continue;

    const attribute = name === 'charset' ? 'charset' : 'content';
    const layoutValue = layoutMeta.attrs.find((attr) => attr.name === attribute)?.value;
    const pageValue = pageMeta.attrs.find((attr) => attr.name === attribute)?.value;
    if (layoutValue?.toLowerCase() !== pageValue?.toLowerCase()) {
      throw new UserError(`Layout and page specify conflicting <meta ${name}> values.`);
    }

    pageHead.childNodes.splice(pageHead.childNodes.indexOf(pageMeta), 1);
    pageMeta.parentNode = null;
  }
}

function mergeLanguage(layoutHtml: Element, pageHtml: Element): void {
  const pageLanguage = pageHtml.attrs.find((attr) => attr.name === 'lang');
  if (!pageLanguage) return;

  const layoutLanguage = layoutHtml.attrs.find((attr) => attr.name === 'lang');
  if (layoutLanguage) layoutLanguage.value = pageLanguage.value;
  else layoutHtml.attrs.push({ name: 'lang', value: pageLanguage.value });
}

export function validateHtmlPage(source: string, label: string): void {
  const { head } = parseDocument(source, label);
  if (directElements(head, 'title').length !== 1) {
    throw new UserError(`${label} must contain exactly one <title>.`);
  }
}

export function addDevClientScript(source: string, version: number, clientPath: string): string {
  const document = parse(source, { sourceCodeLocationInfo: true });
  const body = findElement(document, 'body');
  const location = body?.sourceCodeLocation;
  const insertionPoint = location?.endTag?.startOffset ?? location?.endOffset;
  if (insertionPoint === undefined) throw new UserError('Could not locate the end of <body> for the development client.');

  const script = `<script defer src="${clientPath}?v=${version}"></script>`;
  return `${source.slice(0, insertionPoint)}${script}${source.slice(insertionPoint)}`;
}

export function composeLayout(layoutSource: string, pageSource: string): string {
  const layoutParts = parseDocument(layoutSource, 'Layout');
  const pageParts = parseDocument(pageSource, 'Page');
  const { document: layout, html: layoutHtml, head: layoutHead } = layoutParts;
  const { html: pageHtml, head: pageHead, body: pageBody } = pageParts;

  const headSlot = findSlot(layout, 'vjs:head', 'head');
  const contentSlot = findSlot(layout, 'vjs:content', 'body');
  mergeDocumentSettings(layoutHead, pageHead);
  replaceLayoutTitle(layoutHead, pageHead);
  mergeLanguage(layoutHtml, pageHtml);
  replaceNodeWithChildren(headSlot.parentNode, headSlot, [...pageHead.childNodes]);
  replaceNodeWithChildren(contentSlot.parentNode, contentSlot, [...pageBody.childNodes]);

  const titles = directElements(layoutHead, 'title');
  if (titles.length !== 1) throw new UserError('The composed document must have exactly one <title>.');

  for (const [name, selector] of [
    ['charset', (node: Element) => node.attrs.some((attr) => attr.name === 'charset')],
    ['viewport', (node: Element) => node.attrs.some((attr) =>
      attr.name === 'name' && attr.value.toLowerCase() === 'viewport')],
  ] as const) uniqueMeta(layoutHead, selector, 'Composed document');

  visit(layout, (node) => {
    if (isComment(node) && /^vjs:/.test(node.data.trim())) {
      throw new UserError(`Unknown layout marker <!-- ${node.data.trim()} -->.`);
    }
  });

  return serialize(layout);
}
