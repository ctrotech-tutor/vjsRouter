import { appPath } from '../../../lib/app-path';

export const metadata = { title: 'Reference' };

export default function ReferenceIndexPage() {
  return (
    <main>
      <p className="eyebrow">Static route</p>
      <h1>Reference</h1>
      <p>A concrete route should outrank dynamic and catch-all patterns for the same URL.</p>
      <a href={appPath('/docs/reference/route-graph/')}>Route graph guide</a>
    </main>
  );
}
