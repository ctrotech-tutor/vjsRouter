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
  readonly routes: readonly RouteEntry[];
  readonly assets: readonly AssetEntry[];
  readonly layout: string | null;
  readonly notFound: string | null;
}
