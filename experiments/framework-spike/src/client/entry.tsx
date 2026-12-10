import { createElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { islands } from './islands';
import type { IslandProps } from '../lib/island';

function reportIslandError(container: HTMLElement, name: string, error: unknown, recovery = false) {
  container.dataset.vjsHydration = recovery ? 'recovered' : 'failed';
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`[vjsRouter] Client island "${name}" ${recovery ? 'recovered from a hydration mismatch' : 'could not hydrate'}: ${detail}`);
}

for (const container of document.querySelectorAll<HTMLElement>('[data-vjs-island]')) {
  const name = container.dataset.vjsIsland as keyof typeof islands | undefined;
  if (!name || !(name in islands)) {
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

  try {
    container.dataset.vjsHydration = 'started';
    hydrateRoot(container, createElement(islands[name], props as never), {
      onRecoverableError: (error) => reportIslandError(container, name, error, true),
    });
  } catch (error) {
    reportIslandError(container, name, error);
  }
}
