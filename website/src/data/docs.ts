export const documentation = [
  {
    id: 'getting-started',
    title: 'Getting started',
    eyebrow: '01 / First site',
    summary: 'Install the CLI, map pages to routes, run locally, and build ordinary static files.',
  },
  {
    id: 'design/route-contract',
    title: 'Routes & paths',
    eyebrow: '02 / Routing',
    summary: 'How directories become canonical URLs, output files, and not-found responses.',
  },
  {
    id: 'design/configuration-contract',
    title: 'Configuration',
    eyebrow: '03 / Project shape',
    summary: 'Configure page, public, output, and deployment-prefix paths safely.',
  },
  {
    id: 'design/base-path-contract',
    title: 'Base paths',
    eyebrow: '04 / Deployment',
    summary: 'Mount the same static output at a repository path or another URL prefix.',
  },
] as const;

const base = import.meta.env.BASE_URL.replace(/\/$/, '');

export const homeHref = `${base}/`;
export const docsHref = `${base}/docs/`;
export const documentHref = (id: string) => `${base}/docs/${id}/`;
