import type { ReactNode } from 'react';
import { appPath } from '../lib/app-path';
import { IslandRuntimeScripts } from '../lib/island';

export const metadata = {
  title: 'vjsRouter',
  titleTemplate: '%s | vjsRouter',
  description: 'A small TSX app generated as static HTML.',
  lang: 'en',
  openGraph: { siteName: 'vjsRouter' },
};

export interface ResolvedMetadata {
  title: string;
  description?: string;
  canonical?: string;
  lang: string;
  openGraph: {
    title?: string;
    description?: string;
    type?: string;
    url?: string;
    siteName?: string;
  };
}

export interface ExternalStylesheet {
  href: string;
  integrity: string;
  crossOrigin: 'anonymous';
  referrerPolicy: 'no-referrer';
}

export type StylesheetLink = string | ExternalStylesheet;

export interface RootLayoutProps {
  children: ReactNode;
  metadata: ResolvedMetadata;
  stylesheets: readonly StylesheetLink[];
}

const openGraphProperties = [
  ['title', 'og:title'],
  ['description', 'og:description'],
  ['type', 'og:type'],
  ['url', 'og:url'],
  ['siteName', 'og:site_name'],
] as const;

export default function RootLayout({ children, metadata: pageMetadata, stylesheets }: RootLayoutProps) {
  return (
    <html lang={pageMetadata.lang}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href={appPath('/favicon.svg')} type="image/svg+xml" />
        {pageMetadata.description && <meta name="description" content={pageMetadata.description} />}
        {pageMetadata.canonical && <link rel="canonical" href={pageMetadata.canonical} />}
        <title>{pageMetadata.title}</title>
        {openGraphProperties.map(([key, property]) => {
          const content = pageMetadata.openGraph[key];
          return content ? <meta key={property} property={property} content={content} /> : null;
        })}
        {stylesheets.map((stylesheet) => typeof stylesheet === 'string'
          ? <link key={stylesheet} rel="stylesheet" href={stylesheet} />
          : <link
              key={stylesheet.href}
              rel="stylesheet"
              href={stylesheet.href}
              integrity={stylesheet.integrity}
              crossOrigin={stylesheet.crossOrigin}
              referrerPolicy={stylesheet.referrerPolicy}
            />,
        )}
      </head>
      <body>
        <div className="site-shell">{children}</div>
        <IslandRuntimeScripts />
      </body>
    </html>
  );
}
