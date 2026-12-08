import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import postcss from 'postcss';
import valueParser, { type Node as CssValueNode } from 'postcss-value-parser';
import { UserError } from '../errors.ts';
import { prefixBasePath } from '../routes/paths.ts';

const internalOrigin = 'http://vjs-router.invalid';
const urlAttributes = new Set([
  'action', 'background', 'cite', 'data', 'formaction', 'href', 'manifest', 'poster', 'src', 'xlink:href',
]);

function rewriteRootRelativeUrl(value: string, basePath: string): string {
  if (basePath === '/' || !value.startsWith('/') || value.startsWith('//')) return value;

  const pathPart = value.split(/[?#]/, 1)[0] ?? value;
  const baseWithoutTrailingSlash = basePath.slice(0, -1);
  if (pathPart === baseWithoutTrailingSlash) {
    return `${basePath}${value.slice(pathPart.length)}`;
  }
  if (pathPart.startsWith(basePath)) return value;

  const url = new URL(value, internalOrigin);
  if (url.origin !== internalOrigin) return value;
  return `${prefixBasePath(basePath, url.pathname)}${url.search}${url.hash}`;
}

function rewriteSrcset(value: string, basePath: string): string {
  const replacements: Array<{ start: number; end: number; value: string }> = [];
  let position = 0;

  while (position < value.length) {
    while (position < value.length && (/[\t\n\f\r ,]/.test(value[position] ?? ''))) position++;
    if (position >= value.length) break;

    const urlStart = position;
    while (position < value.length && !/[\t\n\f\r ]/.test(value[position] ?? '')) position++;
    const rawUrl = value.slice(urlStart, position);
    const trailingCommas = rawUrl.match(/,+$/)?.[0].length ?? 0;
    const urlEnd = position - trailingCommas;
    const url = rawUrl.slice(0, rawUrl.length - trailingCommas);
    const rewrittenUrl = rewriteRootRelativeUrl(url, basePath);
    if (rewrittenUrl !== url) replacements.push({ start: urlStart, end: urlEnd, value: rewrittenUrl });
    if (trailingCommas > 0) continue;

    let depth = 0;
    while (position < value.length) {
      const character = value[position] ?? '';
      position++;
      if (character === '(') depth++;
      else if (character === ')' && depth > 0) depth--;
      if (depth === 0 && character === ',') break;
    }
  }

  let rewritten = value;
  for (const replacement of replacements.sort((left, right) => right.start - left.start)) {
    rewritten = `${rewritten.slice(0, replacement.start)}${replacement.value}${rewritten.slice(replacement.end)}`;
  }
  return rewritten;
}

function decodeCssEscapes(value: string): string | undefined {
  let decoded = '';
  for (let index = 0; index < value.length;) {
    if (value[index] !== '\\') {
      decoded += value[index];
      index++;
      continue;
    }

    if (index + 1 >= value.length) return undefined;
    const next = value[index + 1] ?? '';
    if (/[0-9a-f]/i.test(next)) {
      let end = index + 1;
      while (end < value.length && end < index + 7 && /[0-9a-f]/i.test(value[end] ?? '')) end++;
      let codePoint = Number.parseInt(value.slice(index + 1, end), 16);
      if (codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) codePoint = 0xfffd;
      decoded += String.fromCodePoint(codePoint);
      index = end;
      if (/[\t\n\f\r ]/.test(value[index] ?? '')) {
        if (value[index] === '\r' && value[index + 1] === '\n') index += 2;
        else index++;
      }
      continue;
    }

    if (/[\n\r\f]/.test(next)) return undefined;
    decoded += next;
    index += 2;
  }
  return decoded;
}

function rewriteCssUrlValue(value: string, basePath: string): string {
  const decoded = decodeCssEscapes(value);
  if (decoded === undefined) return value;
  const rewritten = rewriteRootRelativeUrl(decoded, basePath);
  return rewritten === decoded ? value : rewritten;
}

function isValidUnquotedCssUrl(value: string): boolean {
  for (let index = 0; index < value.length;) {
    const character = value[index] ?? '';
    if (character === '\\') {
      const next = value[index + 1] ?? '';
      if (!next || /[\n\r\f]/.test(next)) return false;
      if (/[0-9a-f]/i.test(next)) {
        let end = index + 1;
        while (end < value.length && end < index + 7 && /[0-9a-f]/i.test(value[end] ?? '')) end++;
        index = end;
        if (/[\t\n\f\r ]/.test(value[index] ?? '')) {
          if (value[index] === '\r' && value[index + 1] === '\n') index += 2;
          else index++;
        }
      } else {
        index += 2;
      }
      continue;
    }
    if (/[\t\n\f\r '"()]/.test(character) || character.charCodeAt(0) < 0x20 || character.charCodeAt(0) === 0x7f ||
        value.startsWith('/*', index) || value.startsWith('*/', index)) return false;
    index++;
  }
  return true;
}

function stringifyCssValue(nodes: readonly CssValueNode[]): string {
  type Work =
    | { readonly kind: 'nodes'; readonly nodes: readonly CssValueNode[]; readonly index: number }
    | { readonly kind: 'text'; readonly value: string };
  const pending: Work[] = [{ kind: 'nodes', nodes, index: 0 }];
  const output: string[] = [];

  while (pending.length > 0) {
    const work = pending.pop();
    if (!work) continue;
    if (work.kind === 'text') {
      output.push(work.value);
      continue;
    }
    if (work.index >= work.nodes.length) continue;

    const node = work.nodes[work.index];
    pending.push({ kind: 'nodes', nodes: work.nodes, index: work.index + 1 });
    if (!node) continue;

    if (node.type === 'word' || node.type === 'space') {
      output.push(node.value);
    } else if (node.type === 'string') {
      output.push(node.quote || '', node.value, node.unclosed ? '' : node.quote || '');
    } else if (node.type === 'comment') {
      output.push('/*', node.value, node.unclosed ? '' : '*/');
    } else if (node.type === 'div') {
      output.push(node.before || '', node.value, node.after || '');
    } else if ('nodes' in node && Array.isArray(node.nodes)) {
      if (node.type === 'function') {
        output.push(node.value, '(', node.before || '');
        pending.push({
          kind: 'text',
          value: `${node.after || ''}${node.unclosed ? '' : ')'}`,
        });
      }
      pending.push({ kind: 'nodes', nodes: node.nodes, index: 0 });
    } else {
      output.push(node.value);
    }
  }
  return output.join('');
}

function walkCssValue(nodes: readonly CssValueNode[], callback: (node: CssValueNode) => void): void {
  const pending: CssValueNode[] = [];
  for (let index = nodes.length - 1; index >= 0; index--) {
    const node = nodes[index];
    if (node) pending.push(node);
  }
  while (pending.length > 0) {
    const node = pending.pop();
    if (!node) continue;
    callback(node);
    if ('nodes' in node) {
      for (let index = node.nodes.length - 1; index >= 0; index--) {
        const child = node.nodes[index];
        if (child) pending.push(child);
      }
    }
  }
}

function rewriteCssUrlFunction(node: CssValueNode, basePath: string): void {
  if (node.type !== 'function' || decodeCssEscapes(node.value)?.toLowerCase() !== 'url') return;

  // The value parser treats uppercase URL() as a generic function and splits
  // unquoted slashes into delimiter nodes. Parse its contents again as url()
  // so CSS's case-insensitive function name has the same path behavior.
  const contents = stringifyCssValue(node.nodes);
  const synthetic = `url(${contents})`;
  const normalized = valueParser(synthetic).nodes;
  if (normalized.length !== 1) return;
  const urlFunction = normalized[0];
  if (urlFunction?.type !== 'function' || urlFunction.value !== 'url' ||
      urlFunction.sourceEndIndex !== synthetic.length || urlFunction.nodes.length !== 1) return;

  const urlNode = urlFunction.nodes[0];
  if (!urlNode || (urlNode.type !== 'word' && urlNode.type !== 'string')) return;
  if (urlNode.type === 'word') {
    if (!isValidUnquotedCssUrl(urlNode.value)) return;
    const decoded = decodeCssEscapes(urlNode.value);
    // Unquoted URL tokens cannot safely serialize literal parentheses, even
    // when escaped in the source. Keep those unusual forms byte-for-byte.
    if (decoded === undefined || /[()]/.test(decoded)) return;
  }
  const rewritten = rewriteCssUrlValue(urlNode.value, basePath);
  if (rewritten !== urlNode.value) {
    urlNode.value = rewritten;
    node.nodes = urlFunction.nodes;
  }
}

function rewriteCssValue(value: string, basePath: string): string {
  const parsed = valueParser(value);
  walkCssValue(parsed.nodes, (node) => rewriteCssUrlFunction(node, basePath));
  return stringifyCssValue(parsed.nodes);
}

export function rewriteCssUrls(css: string, basePath: string): string {
  if (basePath === '/') return css;
  try {
    const stylesheet = postcss.parse(css);
    stylesheet.walkDecls((declaration) => {
      declaration.value = rewriteCssValue(declaration.value, basePath);
    });
    stylesheet.walkAtRules((rule) => {
      if (rule.name.toLowerCase() !== 'import') return;
      const params = valueParser(rule.params);
      walkCssValue(params.nodes, (node) => rewriteCssUrlFunction(node, basePath));
      const directUrl = params.nodes.find((node) => node.type === 'word' || node.type === 'string');
      if (directUrl) directUrl.value = rewriteCssUrlValue(directUrl.value, basePath);
      rule.params = stringifyCssValue(params.nodes);
    });
    return stylesheet.toString();
  } catch (error) {
    throw new UserError(`Could not process CSS for base path ${basePath}: ${error instanceof Error ? error.message : String(error)}.`, {
      cause: error,
      code: 'CSS_PROCESSING',
      context: { basePath },
    });
  }
}

interface TextReplacement {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

function escapeAttributeValue(value: string, quote: string): string {
  if (quote === '"') return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  if (quote === "'") return value.replaceAll('&', '&amp;').replaceAll("'", '&#39;');
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
    .replaceAll(' ', '&#32;').replaceAll('=', '&#61;').replaceAll('`', '&#96;');
}

function replaceAttributeValue(source: string, start: number, end: number, value: string): TextReplacement | undefined {
  const raw = source.slice(start, end);
  const equalsIndex = raw.indexOf('=');
  if (equalsIndex === -1) return undefined;

  let contentStart = equalsIndex + 1;
  while (/[\t\n\f\r ]/.test(raw[contentStart] ?? '')) contentStart++;
  const quote = raw[contentStart] === '"' || raw[contentStart] === "'" ? raw[contentStart] ?? '' : '';
  if (quote) contentStart++;
  const contentEnd = quote ? raw.lastIndexOf(quote) : raw.length;
  if (contentEnd < contentStart) return undefined;

  return {
    start: start + contentStart,
    end: start + contentEnd,
    value: escapeAttributeValue(value, quote),
  };
}

function rewriteAttributeValue(name: string, value: string, basePath: string): string {
  if (urlAttributes.has(name)) return rewriteRootRelativeUrl(value, basePath);
  if (name === 'srcset' || name === 'imagesrcset') return rewriteSrcset(value, basePath);
  if (name === 'style') return rewriteCssUrls(value, basePath);
  return value;
}

function isElement(node: DefaultTreeAdapterTypes.Node): node is DefaultTreeAdapterTypes.Element {
  return 'tagName' in node;
}

function visit(node: DefaultTreeAdapterTypes.Node, callback: (node: DefaultTreeAdapterTypes.Node) => void): void {
  const pending: DefaultTreeAdapterTypes.Node[] = [node];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current) continue;
    callback(current);
    if (isElement(current) && current.tagName === 'template' && 'content' in current) {
      pending.push(current.content as DefaultTreeAdapterTypes.Node);
    }
    if ('childNodes' in current) {
      for (let index = current.childNodes.length - 1; index >= 0; index--) {
        const child = current.childNodes[index];
        if (child) pending.push(child);
      }
    }
  }
}

export function rewriteHtmlUrls(source: string, basePath: string): string {
  if (basePath === '/') return source;
  const document = parse(source, { sourceCodeLocationInfo: true });
  const replacements: TextReplacement[] = [];

  visit(document, (node) => {
    if (!isElement(node)) return;
    const attributeLocations = node.sourceCodeLocation?.attrs;
    for (const attribute of node.attrs) {
      const attributeName = attribute.prefix ? `${attribute.prefix}:${attribute.name}` : attribute.name;
      const location = attributeLocations?.[attributeName] ?? attributeLocations?.[attribute.name];
      if (!location) continue;
      const rewritten = rewriteAttributeValue(attributeName, attribute.value, basePath);
      if (rewritten === attribute.value) continue;
      const replacement = replaceAttributeValue(source, location.startOffset, location.endOffset, rewritten);
      if (replacement) replacements.push(replacement);
    }

    if (node.tagName === 'style') {
      for (const child of node.childNodes) {
        if (child.nodeName !== '#text' || !child.sourceCodeLocation) continue;
        const original = source.slice(child.sourceCodeLocation.startOffset, child.sourceCodeLocation.endOffset);
        const rewritten = rewriteCssUrls(original, basePath);
        if (rewritten !== original) {
          replacements.push({
            start: child.sourceCodeLocation.startOffset,
            end: child.sourceCodeLocation.endOffset,
            value: rewritten,
          });
        }
      }
    }
  });

  replacements.sort((left, right) => left.start - right.start);
  const output: string[] = [];
  let cursor = 0;
  for (const replacement of replacements) {
    if (replacement.start < cursor || replacement.end < replacement.start || replacement.end > source.length) {
      throw new UserError('Could not safely rewrite overlapping HTML source locations.', {
        code: 'INVALID_HTML',
        context: { reason: 'overlapping-source-replacements' },
      });
    }
    output.push(source.slice(cursor, replacement.start), replacement.value);
    cursor = replacement.end;
  }
  output.push(source.slice(cursor));
  return output.join('');
}
