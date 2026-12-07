import { watch, type FSWatcher } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { loadProjectConfig } from '../config.ts';
import { checkSite } from '../build/build.ts';
import type { SiteManifest } from '../types.ts';

export class DevSiteState {
  private readonly listeners = new Set<() => void>();
  manifest: SiteManifest;
  basePath: string;
  error: string | null;
  version = 0;

  constructor(manifest: SiteManifest) {
    this.manifest = manifest;
    this.basePath = manifest.basePath;
    this.error = null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  update(manifest: SiteManifest, error: string | null, basePath = manifest.basePath): void {
    this.manifest = manifest;
    this.basePath = basePath;
    this.error = error;
    this.version++;

    const listenerErrors: unknown[] = [];
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        listenerErrors.push(error);
      }
    }
    if (listenerErrors.length > 0) {
      throw new AggregateError(listenerErrors, 'One or more development-state listeners failed.');
    }
  }
}

export interface SiteWatcherOptions {
  readonly onUpdate?: (state: DevSiteState) => void;
  readonly onError?: (message: string) => void;
  readonly debounceMs?: number;
}

export interface SiteWatcher {
  readonly state: DevSiteState;
  close(): void;
}

interface WatchRegistration {
  readonly watcher: FSWatcher;
  readonly recursive: boolean;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isWithin(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

export async function startSiteWatcher(projectRoot: string, options: SiteWatcherOptions = {}): Promise<SiteWatcher> {
  const root = path.resolve(projectRoot);
  const state = new DevSiteState(await checkSite(root));
  let watchedDirectories = [state.manifest.pagesDirectory, state.manifest.publicDirectory];
  const watchers = new Map<string, WatchRegistration>();
  const debounceMs = options.debounceMs ?? 100;
  let timer: NodeJS.Timeout | undefined;
  let refreshRunning = false;
  let refreshAgain = false;
  let closed = false;

  const reportError = (message: string): void => {
    try {
      options.onError?.(message);
    } catch (error) {
      console.error(`Development watcher error callback failed: ${describeError(error)}`);
    }
  };

  const scheduleRefresh = (): void => {
    if (closed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void refresh().catch((error: unknown) => {
        reportError(`Could not refresh the project: ${describeError(error)}`);
      });
    }, debounceMs);
    timer.unref();
  };

  const rootDirectoryNames = (): Set<string> => new Set([
    path.relative(root, watchedDirectories[0] ?? root).split(path.sep)[0] ?? '',
    path.relative(root, watchedDirectories[1] ?? root).split(path.sep)[0] ?? '',
  ]);

  const addWatcher = (directory: string, recursive: boolean): void => {
    const existing = watchers.get(directory);
    if (existing?.recursive === recursive) return;
    if (existing) {
      existing.watcher.close();
      watchers.delete(directory);
    }

    try {
      const watcher = watch(directory, { recursive }, (_event, filename) => {
        if (directory !== root) {
          scheduleRefresh();
          return;
        }
        const name = filename?.toString();
        if (state.error || name === undefined || name === 'vjsrouter.config.json' || rootDirectoryNames().has(name)) {
          scheduleRefresh();
        }
      });
      watcher.on('error', (error) => {
        reportError(`Stopped watching ${path.relative(root, directory) || '.'}: ${error.message}`);
        watcher.close();
        if (watchers.get(directory)?.watcher === watcher) watchers.delete(directory);
        scheduleRefresh();
      });
      watchers.set(directory, { watcher, recursive });
    } catch (error) {
      reportError(`Could not watch ${path.relative(root, directory) || '.'}: ${describeError(error)}`);
    }
  };

  const ensureDirectoryWatchers = async (): Promise<void> => {
    const desired = new Map<string, boolean>([[root, false]]);
    for (const directory of watchedDirectories) {
      let parent = path.dirname(directory);
      while (isWithin(root, parent)) {
        desired.set(parent, false);
        if (parent === root) break;
        parent = path.dirname(parent);
      }
      desired.set(directory, true);
    }

    const active = new Set<string>();
    for (const [directory, recursive] of desired) {
      try {
        const info = await stat(directory);
        if (!info.isDirectory()) continue;
        addWatcher(directory, recursive);
        if (watchers.has(directory)) active.add(directory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          reportError(`Could not inspect ${path.relative(root, directory) || '.'}: ${describeError(error)}`);
        }
      }
    }

    for (const [directory, registration] of watchers) {
      if (!active.has(directory)) {
        registration.watcher.close();
        watchers.delete(directory);
      }
    }
  };

  const refresh = async (): Promise<void> => {
    if (closed) return;
    if (refreshRunning) {
      refreshAgain = true;
      return;
    }

    refreshRunning = true;
    try {
      do {
        refreshAgain = false;
        let nextManifest = state.manifest;
        let nextBasePath = state.basePath;
        let nextError: string | null = null;
        try {
          nextManifest = await checkSite(root);
          nextBasePath = nextManifest.basePath;
          watchedDirectories = [nextManifest.pagesDirectory, nextManifest.publicDirectory];
        } catch (error) {
          nextError = describeError(error);
          try {
            const candidate = await loadProjectConfig(root);
            nextBasePath = candidate.basePath;
            watchedDirectories = [candidate.pagesPath, candidate.publicPath];
          } catch {
            // Keep watching the last known paths so fixing the config can recover the server.
          }
          state.error = nextError;
        }
        await ensureDirectoryWatchers();
        try {
          state.update(nextManifest, nextError, nextBasePath);
        } catch (error) {
          reportError(`A development-state subscriber failed: ${describeError(error)}`);
        }
        try {
          options.onUpdate?.(state);
        } catch (error) {
          reportError(`The project-update callback failed: ${describeError(error)}`);
        }
      } while (refreshAgain && !closed);
    } finally {
      refreshRunning = false;
      if (refreshAgain && !closed) scheduleRefresh();
    }
  };

  await ensureDirectoryWatchers();

  return {
    state,
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      for (const { watcher } of watchers.values()) watcher.close();
      watchers.clear();
    },
  };
}
