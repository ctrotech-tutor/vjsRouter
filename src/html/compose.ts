import { parse, serialize, type DefaultTreeAdapterTypes, type ParserError } from 'parse5';
import { UserError } from '../errors.ts';

type Document = DefaultTreeAdapterTypes.Document;
type Element = DefaultTreeAdapterTypes.Element;
type CommentNode = DefaultTreeAdapterTypes.CommentNode;
type Template = DefaultTreeAdapterTypes.Template;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type Node = DefaultTreeAdapterTypes.Node;

function invalidHtml(message: string, context: Readonly<Record<string, string>>): UserError {
  return new UserError(message, { code: 'INVALID_HTML', context });
}

function layoutError(message: string, context: Readonly<Record<string, string>>): UserError {
  return new UserError(message, { code: 'LAYOUT_COMPOSITION', context });
}

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

function isComment(node: Node): node is CommentNode {
  return node.nodeName === '#comment';
}

function isTemplate(node: Node): node is Template {
  return node.nodeName === 'template';
}

function visit(node: Node, callback: (node: Node) => void): void {
  const pending: Node[] = [node];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current) continue;
    callback(current);
    if (isTemplate(current)) pending.push(current.content);
    if ('childNodes' in current) {
      for (let index = current.childNodes.length - 1; index >= 0; index--) {
        const child = current.childNodes[index];
        if (child) pending.push(child);
      }
    }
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
  const duplicateAttributeErrors: ParserError[] = [];
  const document = parse(source, {
    sourceCodeLocationInfo: true,
    onParseError: (error) => {
      if (error.code === 'duplicate-attribute') duplicateAttributeErrors.push(error);
    },
  });
  const duplicateAttribute = duplicateAttributeErrors[0];
  if (duplicateAttribute) {
    throw invalidHtml(
      `${label} has duplicate HTML attributes at line ${duplicateAttribute.startLine}, column ${duplicateAttribute.startCol}; remove duplicate attributes before composing.`,
      { document: label, line: String(duplicateAttribute.startLine), column: String(duplicateAttribute.startCol), reason: 'duplicate-attribute' },
    );
  }
  const html = findElement(document, 'html');
  const head = findElement(document, 'head');
  const body = findElement(document, 'body');
  const hasDoctype = document.childNodes.some((node) => node.nodeName === '#documentType');

  if (!hasDoctype || !html?.sourceCodeLocation?.startTag ||
      !head?.sourceCodeLocation?.startTag || !body?.sourceCodeLocation?.startTag) {
    throw invalidHtml(`${label} must be a complete HTML document with a doctype, <html>, <head>, and <body>.`, {
      document: label, reason: 'incomplete-document',
    });
  }
  return { document, html, head, body };
}

function findSlot(document: Document, marker: string, expectedParent: 'head' | 'body'): CommentNode {
  const matches: CommentNode[] = [];
  visit(document, (node) => {
    if (isComment(node) && node.data.trim() === marker) matches.push(node);
  });

  if (matches.length !== 1) {
    throw layoutError(`Expected exactly one <!-- ${marker} --> marker; found ${matches.length}.`, {
      marker, count: String(matches.length), reason: 'slot-count',
    });
  }

  const slot = matches[0];
  if (!slot) throw layoutError(`Missing <!-- ${marker} --> marker.`, { marker, reason: 'missing-slot' });

  let ancestor: ParentNode | null = slot.parentNode;
  while (ancestor && (!isElement(ancestor) || ancestor.tagName !== expectedParent)) {
    ancestor = 'parentNode' in ancestor ? ancestor.parentNode : null;
  }
  if (!ancestor || (expectedParent === 'head' && slot.parentNode !== ancestor)) {
    throw layoutError(`The <!-- ${marker} --> marker must be inside <${expectedParent}>.`, {
      marker, expectedParent, reason: 'misplaced-slot',
    });
  }
  return slot;
}

function validateLayoutMarkers(document: Document): void {
  visit(document, (node) => {
    if (isComment(node) && /^vjs:/.test(node.data.trim()) &&
        !['vjs:head', 'vjs:content'].includes(node.data.trim())) {
      throw layoutError(`Unknown layout marker <!-- ${node.data.trim()} -->.`, {
        marker: node.data.trim(), reason: 'unknown-marker',
      });
    }
  });
}

function replaceNodeWithChildren(parent: ParentNode | null, target: CommentNode, children: ChildNode[]): void {
  if (!parent) throw layoutError('Could not find the layout insertion point.', { reason: 'missing-parent' });
  const index = parent.childNodes.indexOf(target);
  if (index === -1) throw layoutError('Could not find the layout insertion point.', { reason: 'missing-slot-node' });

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
    throw layoutError('A page and its layout can each contain at most one <title>.', {
      reason: 'duplicate-title', pageTitleCount: String(pageTitles.length), layoutTitleCount: String(layoutTitles.length),
    });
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
  if (matches.length > 1) throw layoutError(`${label} must not contain duplicate matching <meta> elements.`, {
    document: label, reason: 'duplicate-meta', count: String(matches.length),
  });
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
      throw layoutError(`Layout and page specify conflicting <meta ${name}> values.`, {
        metadata: name, reason: 'conflicting-metadata',
      });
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
    throw invalidHtml(`${label} must contain exactly one <title>.`, {
      document: label, titleCount: String(directElements(head, 'title').length), reason: 'title-count',
    });
  }
}

export function addDevClientScript(source: string, version: number, clientPath: string): string {
  const document = parse(source, { sourceCodeLocationInfo: true });
  const body = findElement(document, 'body');
  const location = body?.sourceCodeLocation;
  const insertionPoint = location?.endTag?.startOffset ?? location?.endOffset;
  if (insertionPoint === undefined) throw invalidHtml('Could not locate the end of <body> for the development client.', {
    reason: 'missing-body-location',
  });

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
  validateLayoutMarkers(layout);
  mergeDocumentSettings(layoutHead, pageHead);
  replaceLayoutTitle(layoutHead, pageHead);
  mergeLanguage(layoutHtml, pageHtml);
  replaceNodeWithChildren(headSlot.parentNode, headSlot, [...pageHead.childNodes]);
  replaceNodeWithChildren(contentSlot.parentNode, contentSlot, [...pageBody.childNodes]);

  const titles = directElements(layoutHead, 'title');
  if (titles.length !== 1) throw layoutError('The composed document must have exactly one <title>.', {
    reason: 'composed-title-count', titleCount: String(titles.length),
  });

  for (const [name, selector] of [
    ['charset', (node: Element) => node.attrs.some((attr) => attr.name === 'charset')],
    ['viewport', (node: Element) => node.attrs.some((attr) =>
      attr.name === 'name' && attr.value.toLowerCase() === 'viewport')],
  ] as const) uniqueMeta(layoutHead, selector, 'Composed document');

  return serialize(layout);
}
