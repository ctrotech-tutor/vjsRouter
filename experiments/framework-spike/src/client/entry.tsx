import { createElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { islands } from './islands';
import type { IslandProps } from '../lib/island';

for (const container of document.querySelectorAll<HTMLElement>('[data-vjs-island]')) {
  const name = container.dataset.vjsIsland as keyof typeof islands | undefined;
  if (!name || !(name in islands)) throw new Error(`No browser component is registered for client island "${name ?? ''}".`);
  let props: IslandProps;
  try {
    props = JSON.parse(container.dataset.vjsProps ?? 'null') as IslandProps;
  } catch (cause) {
    throw new Error(`Invalid serialized props for client island "${name}".`, { cause });
  }
  if (!props || Array.isArray(props) || typeof props !== 'object') {
    throw new Error(`Client island "${name}" props must decode to a JSON object.`);
  }
  hydrateRoot(container, createElement(islands[name], props as never));
}
