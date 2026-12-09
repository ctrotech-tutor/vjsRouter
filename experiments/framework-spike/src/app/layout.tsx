import type { ReactNode } from 'react';

export interface RootLayoutProps {
  children: ReactNode;
  title: string;
  stylesheets: readonly string[];
}

export default function RootLayout({ children, title, stylesheets }: RootLayoutProps) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="description" content="A small TSX app generated as static HTML." />
        <title>{title}</title>
        {stylesheets.map((href) => <link key={href} rel="stylesheet" href={href} />)}
      </head>
      <body>
        <div className="site-shell">{children}</div>
      </body>
    </html>
  );
}
