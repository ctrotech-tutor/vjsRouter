const metadataFields = new Set(['title', 'titleTemplate', 'description', 'canonical', 'lang', 'openGraph']);
const openGraphFields = new Set(['title', 'description', 'type', 'url', 'siteName']);

function isRecord(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function text(value, field, source) {
  if (typeof value !== 'string' || value.trim() === '' || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`${source}: metadata field "${field}" must be a non-empty string without control characters.`);
  }
  return value;
}

function httpUrl(value, field, source) {
  const string = text(value, field, source);
  let parsed;
  try {
    parsed = new URL(string);
  } catch (cause) {
    throw new Error(`${source}: metadata field "${field}" must be an absolute HTTP(S) URL.`, { cause });
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash) {
    throw new Error(`${source}: metadata field "${field}" must be an absolute HTTP(S) URL without credentials or fragments.`);
  }
  return string;
}

function validateContribution(value, source, kind) {
  if (!isRecord(value)) throw new Error(`${source}: metadata must be a plain object.`);
  const unknownFields = Object.keys(value).filter((key) => !metadataFields.has(key)).sort();
  if (unknownFields.length > 0) {
    throw new Error(`${source}: unsupported metadata field(s): ${unknownFields.join(', ')}.`);
  }

  const result = {};
  if (Object.hasOwn(value, 'title')) result.title = text(value.title, 'title', source);
  if (Object.hasOwn(value, 'titleTemplate')) {
    if (kind !== 'layout') throw new Error(`${source}: titleTemplate is only supported in layout metadata.`);
    const template = text(value.titleTemplate, 'titleTemplate', source);
    if (template.split('%s').length !== 2) {
      throw new Error(`${source}: titleTemplate must contain exactly one %s placeholder.`);
    }
    result.titleTemplate = template;
  }
  if (Object.hasOwn(value, 'description')) result.description = text(value.description, 'description', source);
  if (Object.hasOwn(value, 'canonical')) result.canonical = httpUrl(value.canonical, 'canonical', source);
  if (Object.hasOwn(value, 'lang')) {
    const language = text(value.lang, 'lang', source);
    try {
      const [canonicalLanguage] = Intl.getCanonicalLocales(language);
      if (!canonicalLanguage) throw new RangeError('No language tag was produced.');
      result.lang = canonicalLanguage;
    } catch (cause) {
      throw new Error(`${source}: metadata field "lang" must use supported BCP 47 language-tag syntax.`, { cause });
    }
  }
  if (Object.hasOwn(value, 'openGraph')) {
    if (!isRecord(value.openGraph)) throw new Error(`${source}: metadata field "openGraph" must be a plain object.`);
    const unknownOpenGraphFields = Object.keys(value.openGraph).filter((key) => !openGraphFields.has(key)).sort();
    if (unknownOpenGraphFields.length > 0) {
      throw new Error(`${source}: unsupported openGraph field(s): ${unknownOpenGraphFields.join(', ')}.`);
    }
    result.openGraph = {};
    for (const key of Object.keys(value.openGraph).sort()) {
      const field = `openGraph.${key}`;
      result.openGraph[key] = key === 'url'
        ? httpUrl(value.openGraph[key], field, source)
        : text(value.openGraph[key], field, source);
    }
  }
  return result;
}

/** Resolve metadata from the root layout through nested layouts and the page. */
export async function resolveMetadata(contributions, { params = {}, fallbackTitle = 'vjsRouter app spike' } = {}) {
  let title = { value: fallbackTitle, sourceIndex: -1 };
  let description;
  let canonical;
  let lang;
  const templates = [];
  const openGraph = {};

  for (let index = 0; index < contributions.length; index += 1) {
    const { module, source = '<module>', kind = 'page' } = contributions[index];
    if (!isRecord(module)) throw new Error(`${source}: route/layout module must be an object.`);
    const hasStaticMetadata = Object.hasOwn(module, 'metadata');
    const hasGenerator = Object.hasOwn(module, 'generateMetadata');
    if (hasStaticMetadata && hasGenerator) {
      throw new Error(`${source}: export either metadata or generateMetadata(), not both.`);
    }
    if (hasGenerator && kind !== 'page') {
      throw new Error(`${source}: generateMetadata() is only supported in page modules; layout metadata must be static.`);
    }
    if (hasGenerator && typeof module.generateMetadata !== 'function') {
      throw new Error(`${source}: generateMetadata must be a function.`);
    }
    if (!hasStaticMetadata && !hasGenerator) continue;

    let rawMetadata;
    if (hasGenerator) {
      try {
        rawMetadata = await module.generateMetadata({ params });
      } catch (cause) {
        throw new Error(`${source}: generateMetadata() failed.`, { cause });
      }
    } else {
      rawMetadata = module.metadata;
    }
    const contribution = validateContribution(rawMetadata, source, kind);
    if (Object.hasOwn(contribution, 'title')) title = { value: contribution.title, sourceIndex: index };
    if (Object.hasOwn(contribution, 'titleTemplate')) templates.push({ value: contribution.titleTemplate, sourceIndex: index });
    if (Object.hasOwn(contribution, 'description')) description = contribution.description;
    if (Object.hasOwn(contribution, 'canonical')) canonical = contribution.canonical;
    if (Object.hasOwn(contribution, 'lang')) lang = contribution.lang;
    if (contribution.openGraph) Object.assign(openGraph, contribution.openGraph);
  }

  const applicableTemplate = templates.filter(({ sourceIndex }) => sourceIndex < title.sourceIndex).at(-1);
  const resolvedTitle = applicableTemplate
    ? applicableTemplate.value.replace('%s', title.value)
    : title.value;
  const resolvedOpenGraph = { ...openGraph };
  if (!Object.hasOwn(resolvedOpenGraph, 'title')) resolvedOpenGraph.title = resolvedTitle;
  if (description && !Object.hasOwn(resolvedOpenGraph, 'description')) resolvedOpenGraph.description = description;
  if (canonical && !Object.hasOwn(resolvedOpenGraph, 'url')) resolvedOpenGraph.url = canonical;

  return {
    title: resolvedTitle,
    description,
    canonical,
    lang: lang ?? 'en',
    openGraph: resolvedOpenGraph,
  };
}
