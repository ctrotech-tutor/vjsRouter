import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';

const docs = defineCollection({
  loader: glob({
    base: '../docs',
    pattern: '{getting-started.md,project-model.md,cli-reference.md,layouts-and-html.md,development-server.md,deployment.md,browser-runtime.md,troubleshooting.md,design/{route-contract.md,configuration-contract.md,base-path-contract.md}}',
  }),
});

export const collections = { docs };
