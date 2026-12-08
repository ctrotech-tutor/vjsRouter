import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';

const docs = defineCollection({
  loader: glob({
    base: '../docs',
    pattern: '{getting-started.md,design/{route-contract,configuration-contract,base-path-contract}.md}',
  }),
});

export const collections = { docs };
