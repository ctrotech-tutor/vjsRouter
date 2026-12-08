import type { APIRoute } from 'astro';
import packageManifest from '../../../package.json';
import { documentation, docsHref, documentHref, homeHref } from '../data/docs';

export const GET: APIRoute = ({ site }) => {
  if (!site) throw new Error('Set the canonical site URL in astro.config.mjs before generating llms.txt.');
  const absolute = (path: string) => new URL(path, site).toString();
  const lines = [
    '# vjsRouter',
    '',
    '> Static-first file-based routes, local development, and static builds for ordinary HTML sites.',
    '',
    `vjsRouter ${packageManifest.version} maps each \`index.html\` in a pages directory to a clean URL. It checks projects, serves routes during development, and builds portable static files. It does not require a browser-side router or framework.`,
    '',
    '## Project facts',
    '',
    '- Package: `vjsrouter` on npm.',
    '- Requires Node.js 22.18 or newer.',
    '- Main commands: `npx vjsrouter init`, `vjsrouter check`, `vjsrouter dev`, and `vjsrouter build`.',
    '- Builds are static files; production hosting does not need vjsRouter or a running Node.js process.',
    '- Dynamic routes, catch-all routes, client-side navigation, server rendering, and framework integrations are not current features.',
    '',
    '## Documentation',
    '',
    `- [Documentation index](${absolute(docsHref)}): browse the published guides.`,
    ...documentation.map((doc) => `- [${doc.title}](${absolute(documentHref(doc.id))}): ${doc.summary}`),
    '',
    '## Project links',
    '',
    `- [Website](${absolute(homeHref)})`,
    '- [Source repository](https://github.com/ctrotech-tutor/vjsRouter)',
    '- [npm package](https://www.npmjs.com/package/vjsrouter)',
    '',
    'Use the linked documentation as the source of truth for supported behavior. For implementation details, consult the source repository.',
    '',
  ];
  return new Response(lines.join('\n'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
