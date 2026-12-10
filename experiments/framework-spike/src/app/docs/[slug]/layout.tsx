import type { ReactNode } from 'react';

export const metadata = {
  titleTemplate: '%s | Guide',
  openGraph: { type: 'article' },
};

export default function GuideLayout({ children }: { children: ReactNode }) {
  return <article className="guide-frame" data-route-layout="guide">{children}</article>;
}
