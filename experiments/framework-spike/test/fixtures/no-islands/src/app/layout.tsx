import type { ReactNode } from 'react';

export const metadata = {
  title: 'No-island fixture',
  description: 'A static build with no rendered client islands.',
};

export default function RootLayout({ children, metadata: pageMetadata, stylesheets }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <title>{pageMetadata.title}</title>
        {pageMetadata.description && <meta name="description" content={pageMetadata.description} />}
        {stylesheets.map((href) => <link key={href} rel="stylesheet" href={href} />)}
      </head>
      <body><main>{children}</main></body>
    </html>
  );
}
