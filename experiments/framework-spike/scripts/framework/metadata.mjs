const defaultMetadata = Object.freeze({
  title: 'vjsRouter app spike',
  description: 'A small TSX app generated as static HTML.',
});
const metadataKeys = new Set(['title', 'description']);

function validateMetadata(value, source, exportName) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(`${source}: ${exportName} must be a plain object.`);
  }
  const result = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !metadataKeys.has(key)) {
      const fieldName = typeof key === 'symbol' ? `Symbol(${key.description ?? ''})` : key;
      throw new Error(`${source}: unsupported metadata field "${fieldName}"; supported fields are title and description.`);
    }
    const field = value[key];
    if (typeof field !== 'string' || field.trim().length === 0) {
      throw new TypeError(`${source}: metadata field "${key}" must be a non-empty string.`);
    }
    result[key] = field;
  }
  return result;
}

/** Resolve root-to-leaf metadata. Descendants override per field; generated metadata
 * overlays static metadata from the same module. */
export async function resolveRouteMetadata(entries, params) {
  if (!Array.isArray(entries)) throw new TypeError('Metadata entries must be an array.');
  let result = { ...defaultMetadata };
  for (const { source, module } of entries) {
    if (typeof source !== 'string' || typeof module !== 'object' || module === null) {
      throw new TypeError('Each metadata entry needs a source path and loaded module.');
    }

    const staticMetadata = Object.hasOwn(module, 'metadata')
      ? validateMetadata(module.metadata, source, 'metadata')
      : {};
    let generatedMetadata = {};
    if (Object.hasOwn(module, 'generateMetadata')) {
      if (typeof module.generateMetadata !== 'function') {
        throw new TypeError(`${source}: generateMetadata must be a function when exported.`);
      }
      let generated;
      try {
        generated = await module.generateMetadata({ params });
      } catch (cause) {
        throw new Error(`${source}: generateMetadata() failed.`, { cause });
      }
      generatedMetadata = validateMetadata(generated, source, 'generateMetadata() result');
    }
    result = { ...result, ...staticMetadata, ...generatedMetadata };
  }
  return result;
}
