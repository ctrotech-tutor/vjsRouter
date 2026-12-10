import { createElement, type ComponentType } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { islands } from './islands';
import type { IslandProps } from '../lib/island';

type IslandName = keyof typeof islands;
type LoadedIsland = { default: unknown };
const islandModules = new Map<IslandName, Promise<LoadedIsland>>();

function reportIslandError(container: HTMLElement, name: string, error: unknown, recovery = false) {
  container.dataset.vjsHydration = recovery ? 'recovered' : 'failed';
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`[vjsRouter] Client island "${name}" ${recovery ? 'recovered from a hydration mismatch' : 'could not hydrate'}: ${detail}`);
}

function loadIsland(name: IslandName) {
  let pending = islandModules.get(name);
  if (!pending) {
    pending = islands[name]();
    islandModules.set(name, pending);
  }
  return pending;
}

for (const container of document.querySelectorAll<HTMLElement>('[data-vjs-island]')) {
  const name = container.dataset.vjsIsland as IslandName | undefined;
  if (!name || !Object.hasOwn(islands, name)) {
    reportIslandError(container, name ?? '', new Error('no component is registered for this name'));
    continue;
  }

  let props: IslandProps;
  try {
    props = JSON.parse(container.dataset.vjsProps ?? 'null') as IslandProps;
  } catch (cause) {
    reportIslandError(container, name, new Error('serialized props are invalid JSON', { cause }));
    continue;
  }
  if (!props || Array.isArray(props) || typeof props !== 'object') {
    reportIslandError(container, name, new Error('props must decode to a JSON object'));
    continue;
  }

  void loadIsland(name).then(({ default: loadedComponent }) => {
    if (!container.isConnected) return;
    try {
      const Component = loadedComponent as ComponentType<IslandProps>;
      hydrateRoot(container, createElement(Component, props), {
        onRecoverableError: (error) => reportIslandError(container, name, error, true),
      });
      container.dataset.vjsHydration = 'started';
    } catch (error) {
      reportIslandError(container, name, error);
    }
  }).catch((error) => reportIslandError(container, name, error));
}
