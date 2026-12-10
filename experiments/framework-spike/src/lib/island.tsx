import { createContext, createElement, useContext, type ComponentType, type ReactNode } from 'react';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type IslandProps = { [key: string]: JsonValue };

export interface IslandRuntimeState {
  entry?: string;
  registeredNames: readonly string[];
  names: Set<string>;
  serverOnly?: boolean;
}

const IslandRuntimeContext = createContext<IslandRuntimeState | null>(null);

export function IslandRuntimeProvider({ state, children }: { state: IslandRuntimeState; children: ReactNode }) {
  return createElement(IslandRuntimeContext.Provider, { value: state }, children);
}

export function IslandRuntimeScripts() {
  const state = useContext(IslandRuntimeContext);
  if (!state || state.names.size === 0 || state.serverOnly) return null;
  const unknown = [...state.names].filter((name) => !state.registeredNames.includes(name));
  if (unknown.length > 0) throw new Error(`Client island(s) missing from the browser registry: ${unknown.join(', ')}.`);
  if (!state.entry) throw new Error('A page renders client islands, but no browser entry was built.');
  return createElement('script', { type: 'module', src: state.entry });
}

function assertJsonValue(value: unknown, label: string, active = new Set<object>()): asserts value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object') throw new Error(`${label} must contain only JSON-compatible values.`);
  if (active.has(value)) throw new Error(`${label} cannot contain circular references.`);
  active.add(value);
  if (Array.isArray(value)) {
    for (const item of value) assertJsonValue(item, label, active);
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error(`${label} must contain only plain objects and arrays.`);
    }
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) throw new Error(`${label}.${key} cannot be undefined.`);
      assertJsonValue(item, label, active);
    }
  }
  active.delete(value);
}

export function defineIsland<Props extends IslandProps>(name: string, Component: ComponentType<Props>) {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`Invalid client island name: ${name}`);
  function ServerRenderedIsland(props: Props): ReactNode {
    useContext(IslandRuntimeContext)?.names.add(name);
    assertJsonValue(props, `Props for client island "${name}"`);
    const serialized = JSON.stringify(props);
    return createElement(
      'div',
      { 'data-vjs-island': name, 'data-vjs-props': serialized },
      createElement(Component, props),
    );
  }
  ServerRenderedIsland.displayName = `Island(${name})`;
  return ServerRenderedIsland;
}
