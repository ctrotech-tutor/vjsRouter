type RuntimeOptions = Readonly<{
  fetcher?: typeof fetch;
  warn?: (message: string, detail?: unknown) => void;
}>;

const LAYOUT_HEAD_SLOT = 'vjs:head';
const LAYOUT_CONTENT_SLOT = 'vjs:content';
const LAYOUT_ATTRIBUTE = 'data-vjsrouter-layout';
const INERT_SCRIPT_TYPES = new Set(['application/json', 'application/ld+json']);

function isComment(node: Node): node is Comment {
  return node.nodeType === 8;
}

function visitDocument(node: Node, callback: (node: Node) => void): void {
  const pending: Node[] = [node];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current) continue;
    callback(current);

    if (current.nodeType === 1 && (current as Element).tagName.toLowerCase() === 'template') {
      const template = current as HTMLTemplateElement;
      for (let index = template.content.childNodes.length - 1; index >= 0; index -= 1) {
        const child = template.content.childNodes[index];
        if (child) pending.push(child);
      }
    }

    for (let index = current.childNodes.length - 1; index >= 0; index -= 1) {
      const child = current.childNodes[index];
      if (child) pending.push(child);
    }
  }
}

function markerComments(root: Node): Comment[] {
  const comments: Comment[] = [];
  visitDocument(root, (node) => {
    if (isComment(node)) comments.push(node);
  });
  return comments;
}

function findMarker(root: Node, name: string, allowedParent: Element): Comment {
  const matches = markerComments(root).filter((comment) => comment.data.trim() === name);
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one <!-- ${name} --> marker; found ${matches.length}.`);
  }
  const marker = matches[0];
  if (!marker) throw new Error(`Missing <!-- ${name} --> marker.`);

  let ancestor: Node | null = marker.parentNode;
  while (ancestor && ancestor !== allowedParent) ancestor = ancestor.parentNode;
  if (ancestor !== allowedParent || (name === LAYOUT_HEAD_SLOT && marker.parentNode !== allowedParent)) {
    throw new Error(`The <!-- ${name} --> marker must be inside <${allowedParent.tagName.toLowerCase()}>.`);
  }
  return marker;
}

function validateLayoutMarkers(root: Node): void {
  for (const comment of markerComments(root)) {
    const marker = comment.data.trim();
    if (marker.startsWith('vjs:') && marker !== LAYOUT_HEAD_SLOT && marker !== LAYOUT_CONTENT_SLOT) {
      throw new Error(`Unknown layout marker <!-- ${marker} -->.`);
    }
  }
}

function directElements(parent: Element, tagName: string): Element[] {
  return Array.from(parent.children).filter((element) => element.tagName.toLowerCase() === tagName);
}

function uniqueMetadata(head: Element, kind: 'charset' | 'viewport', label: string): HTMLMetaElement | undefined {
  const matches = Array.from(head.children).filter((element): element is HTMLMetaElement => {
    if (element.tagName.toLowerCase() !== 'meta') return false;
    if (kind === 'charset') return element.hasAttribute('charset');
    return element.getAttribute('name')?.toLowerCase() === 'viewport';
  });
  if (matches.length > 1) throw new Error(`${label} must not contain duplicate ${kind} metadata.`);
  return matches[0];
}

function metadataValue(meta: HTMLMetaElement, kind: 'charset' | 'viewport'): string {
  return (kind === 'charset' ? meta.getAttribute('charset') : meta.getAttribute('content'))?.toLowerCase() ?? '';
}

function removePageMetadataDuplicates(
  layoutHead: Element,
  pageHeadNodes: Node[],
  pageHead: Element,
): Node[] {
  const pageNodes = [...pageHeadNodes];
  for (const kind of ['charset', 'viewport'] as const) {
    const layoutMeta = uniqueMetadata(layoutHead, kind, 'Layout');
    const pageMeta = uniqueMetadata(pageHead, kind, 'Page');
    if (!layoutMeta || !pageMeta) continue;
    if (metadataValue(layoutMeta, kind) !== metadataValue(pageMeta, kind)) {
      throw new Error(`Layout and page specify conflicting ${kind} metadata.`);
    }
    const index = pageNodes.indexOf(pageMeta);
    if (index !== -1) pageNodes.splice(index, 1);
  }
  return pageNodes;
}

function hasAncestor(node: Node, expected: Node): boolean {
  let current: Node | null = node.parentNode;
  while (current) {
    if (current === expected) return true;
    current = current.parentNode;
  }
  return false;
}

function validatePageAndLayout(page: Document, layout: Document, runtimeScript: HTMLScriptElement): {
  pageHeadNodes: Node[];
  pageBodyNodes: Node[];
} {
  const pageHtml = page.documentElement;
  const pageHead = page.head;
  const pageBody = page.body;
  const layoutHtml = layout.documentElement;
  const layoutHead = layout.head;
  const layoutBody = layout.body;
  if (!pageHtml || !pageHead || !pageBody || !layoutHtml || !layoutHead || !layoutBody) {
    throw new Error('The page and layout must be complete HTML documents.');
  }
  if (!page.doctype || !layout.doctype) throw new Error('The page and layout must include an HTML doctype.');
  if (runtimeScript.parentElement !== pageHead && runtimeScript.parentElement !== pageBody) {
    throw new Error('Place the configured browser script directly inside <head> or <body>.');
  }

  const pageTitles = directElements(pageHead, 'title');
  const layoutTitles = directElements(layoutHead, 'title');
  if (pageTitles.length !== 1 || layoutTitles.length > 1) {
    throw new Error('The page must have exactly one <title>; the layout may have at most one.');
  }

  const headSlot = findMarker(layout, LAYOUT_HEAD_SLOT, layoutHead);
  const contentSlot = findMarker(layout, LAYOUT_CONTENT_SLOT, layoutBody);
  if (!hasAncestor(contentSlot, layoutBody)) {
    throw new Error(`The <!-- ${LAYOUT_CONTENT_SLOT} --> marker must be inside <body>.`);
  }
  validateLayoutMarkers(layout);

  for (const kind of ['charset', 'viewport'] as const) {
    const layoutMeta = uniqueMetadata(layoutHead, kind, 'Layout');
    const pageMeta = uniqueMetadata(pageHead, kind, 'Page');
    if (layoutMeta && pageMeta && metadataValue(layoutMeta, kind) !== metadataValue(pageMeta, kind)) {
      throw new Error(`Layout and page specify conflicting ${kind} metadata.`);
    }
  }

  const layoutScripts: Element[] = [];
  visitDocument(layout, (node) => {
    if (node.nodeType === 1 && (node as Element).tagName.toLowerCase() === 'script') {
      layoutScripts.push(node as Element);
    }
  });
  const unsupportedScripts = layoutScripts.filter((script) => {
    const type = script.getAttribute('type')?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
    return !INERT_SCRIPT_TYPES.has(type);
  });
  if (unsupportedScripts.length > 0) {
    throw new Error('Executable scripts in a browser-mode layout are not supported yet; keep scripts in the page documents. Only application/json and application/ld+json data blocks are allowed.');
  }

  const pageHeadNodes = Array.from(pageHead.childNodes).filter((node) => node !== runtimeScript);
  const pageBodyNodes = Array.from(pageBody.childNodes).filter((node) => node !== runtimeScript);
  return {
    pageHeadNodes: removePageMetadataDuplicates(layoutHead, pageHeadNodes, pageHead),
    pageBodyNodes,
  };
}

/**
 * Compose the current live document into a fetched full-document layout.
 * The live page nodes are moved rather than serialized and reparsed, preserving
 * page event listeners and avoiding a second execution of page scripts.
 */
export function composeBrowserLayout(page: Document, layoutSource: string, runtimeScript: HTMLScriptElement): void {
  const view = page.defaultView;
  if (!view) throw new Error('The current document has no window.');
  const parser = new view.DOMParser();
  const layout = parser.parseFromString(layoutSource, 'text/html');
  const { pageHeadNodes, pageBodyNodes } = validatePageAndLayout(page, layout, runtimeScript);
  const layoutHtml = page.importNode(layout.documentElement, true) as HTMLElement;
  const layoutHead = layoutHtml.querySelector('head');
  const layoutBody = layoutHtml.querySelector('body');
  if (!layoutHead || !layoutBody) throw new Error('The layout must contain <head> and <body>.');
  const layoutHeadSlot = findMarker(layoutHtml, LAYOUT_HEAD_SLOT, layoutHead);
  const layoutContentSlot = findMarker(layoutHtml, LAYOUT_CONTENT_SLOT, layoutBody);

  const pageTitle = directElements(page.head, 'title')[0];
  const layoutTitle = directElements(layoutHead, 'title')[0];
  if (pageTitle && layoutTitle) layoutTitle.remove();

  const pageLanguage = page.documentElement.getAttribute('lang');
  if (pageLanguage !== null) layoutHtml.setAttribute('lang', pageLanguage);

  layoutHeadSlot.replaceWith(...pageHeadNodes);
  layoutContentSlot.replaceWith(...pageBodyNodes);

  const liveHtml = page.documentElement;
  for (const attribute of Array.from(liveHtml.attributes)) liveHtml.removeAttribute(attribute.name);
  for (const attribute of Array.from(layoutHtml.attributes)) liveHtml.setAttribute(attribute.name, attribute.value);
  page.head.replaceChildren(...Array.from(layoutHead.childNodes));
  page.body.replaceChildren(...Array.from(layoutBody.childNodes));
}

/**
 * Start the optional runtime when the page includes exactly one configured script.
 * A failed fetch or invalid layout leaves the original page untouched.
 */
export async function startBrowserRuntime(document: Document, options: RuntimeOptions = {}): Promise<boolean> {
  const scripts = Array.from(document.querySelectorAll<HTMLScriptElement>(`script[${LAYOUT_ATTRIBUTE}]`));
  if (scripts.length === 0) return false;
  const warn = options.warn ?? ((message: string, detail?: unknown) => console.warn(`[vjsRouter] ${message}`, detail ?? ''));
  if (scripts.length !== 1) {
    warn(`Expected one configured browser script; found ${scripts.length}.`);
    return false;
  }

  const runtimeScript = scripts[0];
  if (!runtimeScript) return false;
  const layoutPath = runtimeScript.getAttribute(LAYOUT_ATTRIBUTE)?.trim();
  if (!layoutPath) {
    warn(`The ${LAYOUT_ATTRIBUTE} attribute must name a layout URL.`);
    return false;
  }

  const view = document.defaultView;
  if (!view) {
    warn('The current document has no window; browser layout composition was skipped.');
    return false;
  }

  try {
    const layoutUrl = new URL(layoutPath, document.baseURI);
    if (layoutUrl.origin !== view.location.origin || layoutUrl.username || layoutUrl.password) {
      throw new Error('The layout URL must be same-origin with the current page and must not contain credentials.');
    }
    layoutUrl.hash = '';
    const fetcher = options.fetcher ?? view.fetch.bind(view);
    const response = await fetcher(layoutUrl.href, { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`Could not fetch layout (${response.status} ${response.statusText}).`);
    if (response.url) {
      const finalUrl = new URL(response.url, layoutUrl);
      if (finalUrl.origin !== view.location.origin || finalUrl.username || finalUrl.password) {
        throw new Error('The fetched layout redirected to a different origin or a URL containing credentials.');
      }
    }
    const layoutSource = await response.text();
    composeBrowserLayout(document, layoutSource, runtimeScript);
    return true;
  } catch (error) {
    warn(error instanceof Error ? error.message : String(error));
    return false;
  }
}

if (typeof document !== 'undefined') {
  void startBrowserRuntime(document);
}
