export interface RouteEntry {
  readonly pathname: string;
  readonly source: string;
  readonly output: string;
}

export interface AssetEntry {
  readonly urlPath: string;
  readonly source: string;
  readonly output: string;
}

export interface SiteManifest {
  readonly pagesDirectory: string;
  readonly publicDirectory: string;
  readonly outputDirectory: string;
  readonly basePath: string;
  readonly routes: readonly RouteEntry[];
  readonly assets: readonly AssetEntry[];
  readonly layout: string | null;
  readonly notFound: string | null;
}
