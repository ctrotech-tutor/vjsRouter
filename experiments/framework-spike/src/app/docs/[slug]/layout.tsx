import type { ReactNode } from 'react';

export default function GuideLayout({ children }: { children: ReactNode }) {
  return <article className="guide-frame" data-route-layout="guide">{children}</article>;
}
