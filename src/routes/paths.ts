export function prefixBasePath(basePath: string, pathname: string): string {
  if (basePath === '/') return pathname;
  return pathname === '/' ? basePath : `${basePath.slice(0, -1)}${pathname}`;
}
