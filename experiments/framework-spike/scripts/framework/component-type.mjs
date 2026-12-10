const supportedExoticComponentTypes = new Set([
  Symbol.for('react.memo'),
  Symbol.for('react.forward_ref'),
  Symbol.for('react.lazy'),
]);

export function isComponentType(value) {
  if (typeof value === 'function') return true;
  return typeof value === 'object' && value !== null && supportedExoticComponentTypes.has(value.$$typeof);
}
