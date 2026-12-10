/** Prefix an app-owned path with Vite's normalized base URL. */
export function appPath(pathname: string): string {
  if (!pathname.startsWith('/') || pathname.startsWith('//') || /[%?#\\\u0000-\u001f\u007f]/.test(pathname)) {
    throw new Error('App paths must be root-relative URL paths without escapes, query, fragment, or backslashes.');
  }
  const segments = pathname.slice(1).split('/');
  if (segments.at(-1) === '') segments.pop();
  if (segments.some((segment) => !/^[a-z0-9][a-z0-9._~-]*$/i.test(segment) || segment === '.' || segment === '..')) {
    throw new Error('App paths must contain safe, non-empty URL segments.');
  }
  return `${import.meta.env.BASE_URL}${pathname.slice(1)}`;
}

export function appUrl(pathname: string, origin: string): string {
  return new URL(appPath(pathname), origin).href;
}
