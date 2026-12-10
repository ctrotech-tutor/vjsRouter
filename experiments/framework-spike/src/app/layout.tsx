import type { ReactNode } from 'react';

export interface RootLayoutProps {
  children: ReactNode;
  title: string;
  description: string;
  stylesheets: readonly string[];
}

export const metadata = {
  title: 'vjsRouter app spike',
  description: 'A small TSX app generated as static HTML.',
};

export default function RootLayout({ children, title, description, stylesheets }: RootLayoutProps) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="description" content={description} />
        <title>{title}</title>
        {stylesheets.map((href) => <link key={href} rel="stylesheet" href={href} />)}
      </head>
      <body>
        <div className="site-shell">{children}</div>
      </body>
    </html>
  );
}
