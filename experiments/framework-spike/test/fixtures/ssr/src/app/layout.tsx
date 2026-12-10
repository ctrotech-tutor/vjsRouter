import type { ReactNode } from 'react';

export const metadata = { titleTemplate: '%s | SSR fixture' };

export default function RootLayout({ children, metadata, stylesheets = [] }: {
  children: ReactNode;
  metadata: { title: string; description?: string; lang?: string };
  stylesheets?: Array<{ href: string; integrity?: string; crossOrigin?: string }>;
}) {
  return <html lang={metadata.lang ?? 'en'}><head><title>{metadata.title}</title>
    {metadata.description ? <meta name="description" content={metadata.description} /> : null}
    {stylesheets.map((sheet) => typeof sheet === 'string'
      ? <link key={sheet} rel="stylesheet" href={sheet} />
      : <link key={sheet.href} rel="stylesheet" href={sheet.href} />)}
  </head><body>{children}</body></html>;
}
