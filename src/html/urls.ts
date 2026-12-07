import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import postcss from 'postcss';
import valueParser from 'postcss-value-parser';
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

function rewriteCssValue(value: string, basePath: string): string {
  const parsed = valueParser(value);
  parsed.walk((node) => {
    if (node.type !== 'function' || node.value.toLowerCase() !== 'url') return;
    const urlNode = node.nodes?.find((child) => child.type === 'word' || child.type === 'string');
    if (urlNode) urlNode.value = rewriteRootRelativeUrl(urlNode.value, basePath);
  });
  return parsed.toString();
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
      params.walk((node) => {
        if (node.type === 'function' && node.value.toLowerCase() === 'url') {
          const urlNode = node.nodes?.find((child) => child.type === 'word' || child.type === 'string');
          if (urlNode) urlNode.value = rewriteRootRelativeUrl(urlNode.value, basePath);
        }
      });
      const directUrl = params.nodes.find((node) => node.type === 'word' || node.type === 'string');
      if (directUrl) directUrl.value = rewriteRootRelativeUrl(directUrl.value, basePath);
      rule.params = params.toString();
    });
    return stylesheet.toString();
  } catch (error) {
    throw new UserError(`Could not process CSS for base path ${basePath}: ${error instanceof Error ? error.message : String(error)}.`, { cause: error });
  }
}

interface TextReplacement {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

function escapeAttributeValue(value: string, quote: string): string {
  let escaped = value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  if (quote === '"') escaped = escaped.replaceAll('"', '&quot;');
  else if (quote === "'") escaped = escaped.replaceAll("'", '&#39;');
  else escaped = escaped.replace(/[\t\n\f\r "'`=]/g, (character) => `&#${character.charCodeAt(0)};`);
  return escaped;
}

function replaceAttributeValue(source: string, start: number, end: number, value: string): TextReplacement | undefined {
  const raw = source.slice(start, end);
  const equals = raw.indexOf('=');
  if (equals < 0) return undefined;
  let valueStart = equals + 1;
  while (/\s/.test(raw[valueStart] ?? '')) valueStart++;
  const quote = raw[valueStart] === '"' || raw[valueStart] === "'" ? raw[valueStart]! : '';
  const contentStart = valueStart + (quote ? 1 : 0);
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
  callback(node);
  if ('childNodes' in node) {
    for (const child of node.childNodes) visit(child, callback);
  }
  if (isElement(node) && node.tagName === 'template' && 'content' in node) {
    visit(node.content as DefaultTreeAdapterTypes.Node, callback);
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
      const location = attributeLocations?.[attribute.name];
      if (!location) continue;
      const rewritten = rewriteAttributeValue(attribute.name, attribute.value, basePath);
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

  replacements.sort((left, right) => right.start - left.start);
  let output = source;
  for (const replacement of replacements) {
    output = `${output.slice(0, replacement.start)}${replacement.value}${output.slice(replacement.end)}`;
  }
  return output;
}
