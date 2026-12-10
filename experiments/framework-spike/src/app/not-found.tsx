import { appPath } from '../lib/app-path';

export const metadata = { title: 'Page not found' };

export default function NotFoundPage() {
  return (
    <main>
      <p className="eyebrow">404 · Not found</p>
      <h1>This page isn’t here.</h1>
      <p>The address may be out of date, or the page may have moved.</p>
      <a href={appPath('/')}>Return to the home page</a>
    </main>
  );
}
