export const metadata = {
  title: 'Not found · vjsRouter app spike',
  description: 'The requested page is not present in this static build.',
};

export default function NotFoundPage() {
  return (
    <main>
      <p className="eyebrow">404 · Not found</p>
      <h1>This page is not here.</h1>
      <p>The requested path is not part of this static build.</p>
      <a href="/">Return to the home page</a>
    </main>
  );
}
