export const documentation = [
  {
    id: 'getting-started',
    title: 'Getting started',
    section: 'Start here',
    summary: 'Create a site, install or pack the CLI, and run your first check, dev server, and build.',
    keywords: ['install', 'npm', 'first project', 'quickstart'],
  },
  {
    id: 'project-model',
    title: 'How vjsRouter works',
    section: 'Start here',
    summary: 'Understand the source tree, shared route manifest, development workflow, and static output.',
    keywords: ['mental model', 'static site', 'architecture', 'concepts'],
  },
  {
    id: 'layouts-and-html',
    title: 'HTML & layouts',
    section: 'Build your site',
    summary: 'Write complete documents, compose a shared layout, and create a custom not-found page.',
    keywords: ['doctype', 'title', 'head', 'body', '404', 'template'],
  },
  {
    id: 'design/route-contract',
    title: 'Routes & URLs',
    section: 'Build your site',
    summary: 'Map index files to canonical URLs and learn which route names and request paths are accepted.',
    keywords: ['routing', 'route segments', 'trailing slash', 'index.html', 'URL'],
  },
  {
    id: 'design/configuration-contract',
    title: 'Configuration',
    section: 'Build your site',
    summary: 'Set pages, public, output, and base-path options in vjsrouter.config.json.',
    keywords: ['directories', 'JSON', 'config', 'settings'],
  },
  {
    id: 'design/base-path-contract',
    title: 'Base paths',
    section: 'Build your site',
    summary: 'Build a site for a subpath such as /manual/ without changing the output tree.',
    keywords: ['prefix', 'subpath', 'GitHub Pages', 'mount path'],
  },
  {
    id: 'cli-reference',
    title: 'CLI reference',
    section: 'Run & ship',
    summary: 'Look up check, dev, build, help, version, and the PORT and VJS_HOST environment variables.',
    keywords: ['commands', 'terminal', 'flags', 'environment variables'],
  },
  {
    id: 'development-server',
    title: 'Development server',
    section: 'Run & ship',
    summary: 'Understand local serving, live updates, host binding, ports, and Content Security Policy.',
    keywords: ['watcher', 'reload', 'localhost', 'CSP', 'PORT'],
  },
  {
    id: 'deployment',
    title: 'Deployment',
    section: 'Run & ship',
    summary: 'Publish the generated files and verify deep links, assets, base paths, and not-found behavior.',
    keywords: ['hosting', 'static files', 'Vercel', 'CDN', 'dist'],
  },
  {
    id: 'browser-runtime',
    title: 'Browser runtime (experimental)',
    section: 'Run & ship',
    summary: 'Compose complete HTML pages with a same-origin shared layout at runtime, without the CLI.',
    keywords: ['browser', 'runtime', 'layout', 'CDN', 'no build', 'experimental'],
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    section: 'Run & ship',
    summary: 'Resolve common installation, document, config, watcher, build, and deployment problems.',
    keywords: ['errors', '404', 'install', 'server', 'debug'],
  },
] as const;

export const documentationSections = [...new Set(documentation.map((doc) => doc.section))];

const base = import.meta.env.BASE_URL.replace(/\/$/, '');

export const homeHref = `${base}/`;
export const docsHref = `${base}/docs/`;
export const documentHref = (id: string) => `${base}/docs/${id}/`;
