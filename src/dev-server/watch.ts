import { createHash } from 'node:crypto';
import { watch, type BigIntStats, type FSWatcher } from 'node:fs';
import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { loadProjectConfig } from '../config.ts';
import { UserError } from '../errors.ts';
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
  readonly reconciliationIntervalMs?: number;
}

export interface SiteWatcher {
  readonly state: DevSiteState;
  close(): void;
}

interface WatchRegistration {
  readonly watcher: FSWatcher;
  readonly recursive: boolean;
  readonly identity: string;
}

function describeError(error: unknown): string {
  if (error instanceof UserError) {
    return `${error.code}: ${error.message} context=${JSON.stringify(error.context)}`;
  }
  return error instanceof Error ? error.message : String(error);
}

function isWithin(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function statSignature(info: BigIntStats): string {
  return [info.dev, info.ino, info.mode, info.size, info.mtimeNs, info.ctimeNs].join(':');
}

function appendSignature(hash: ReturnType<typeof createHash>, ...parts: readonly string[]): void {
  hash.update(JSON.stringify(parts)).update('\\n');
}

// Use metadata for potentially large public assets; hashing every asset on every poll would turn reconciliation into full-tree I/O.
async function captureProjectSignature(
  root: string,
  watchedDirectories: readonly string[],
  shouldStop: () => boolean = () => false,
): Promise<string> {
  const hash = createHash('sha256');
  const configPath = path.join(root, 'vjsrouter.config.json');
  try {
    const info = await lstat(configPath, { bigint: true });
    const contents = await readFile(configPath);
    appendSignature(hash, 'config', statSignature(info), createHash('sha256').update(contents).digest('hex'));
  } catch (error) {
    appendSignature(hash, 'config-error', (error as NodeJS.ErrnoException).code ?? 'UNKNOWN');
  }

  const scanDirectory = async (directory: string, label: string): Promise<void> => {
    if (shouldStop()) return;
    const relative = path.relative(root, directory) || '.';
    let rootInfo: BigIntStats;
    try {
      rootInfo = await lstat(directory, { bigint: true });
    } catch (error) {
      appendSignature(hash, label, relative, 'stat-error', (error as NodeJS.ErrnoException).code ?? 'UNKNOWN');
      return;
    }

    const visit = async (target: string, targetRelative: string, info: BigIntStats): Promise<void> => {
      if (shouldStop()) return;
      appendSignature(hash, label, targetRelative, statSignature(info));
      if (!info.isDirectory()) return;

      let entries;
      try {
        entries = await readdir(target, { withFileTypes: true });
      } catch (error) {
        appendSignature(hash, label, targetRelative, 'read-error', (error as NodeJS.ErrnoException).code ?? 'UNKNOWN');
        return;
      }
      entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
      for (const entry of entries) {
        if (shouldStop()) return;
        const child = path.join(target, entry.name);
        const childRelative = path.relative(root, child);
        try {
          const childInfo = await lstat(child, { bigint: true });
          await visit(child, childRelative, childInfo);
        } catch (error) {
          appendSignature(hash, label, childRelative, 'stat-error', (error as NodeJS.ErrnoException).code ?? 'UNKNOWN');
        }
      }
    };

    await visit(directory, relative, rootInfo);
  };

  const directories = [...new Set(watchedDirectories)].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
  for (const directory of directories) {
    if (shouldStop()) break;
    await scanDirectory(directory, path.relative(root, directory) || '.');
  }
  return hash.digest('hex');
}

export async function startSiteWatcher(projectRoot: string, options: SiteWatcherOptions = {}): Promise<SiteWatcher> {
  const root = path.resolve(projectRoot);
  const reconciliationIntervalMs = options.reconciliationIntervalMs ?? 10_000;
  if (!Number.isSafeInteger(reconciliationIntervalMs) || reconciliationIntervalMs < 1_000 || reconciliationIntervalMs > 60_000) {
    throw new RangeError('reconciliationIntervalMs must be an integer from 1000 to 60000.');
  }
  const initialConfig = await loadProjectConfig(root);
  let watchedDirectories = [initialConfig.pagesPath, initialConfig.publicPath];
  let projectSignature = await captureProjectSignature(root, watchedDirectories);
  const state = new DevSiteState(await checkSite(root));
  watchedDirectories = [state.manifest.pagesDirectory, state.manifest.publicDirectory];
  const watchers = new Map<string, WatchRegistration>();
  const debounceMs = options.debounceMs ?? 100;
  let timer: NodeJS.Timeout | undefined;
  let reconciliationTimer: NodeJS.Timeout | undefined;
  let watchRetryTimer: NodeJS.Timeout | undefined;
  let watchRetryDelayMs = 250;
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

  const readCurrentProjectSignature = async (): Promise<string> => {
    let directories = watchedDirectories;
    try {
      const config = await loadProjectConfig(root);
      directories = [config.pagesPath, config.publicPath];
    } catch {
      // Keep scanning the last configured paths while an invalid config is being repaired.
    }
    return captureProjectSignature(root, directories, () => closed);
  };

  const scheduleReconciliation = (): void => {
    if (closed) return;
    reconciliationTimer = setTimeout(() => {
      reconciliationTimer = undefined;
      void reconcileProject();
    }, reconciliationIntervalMs);
    reconciliationTimer.unref();
  };

  const reconcileProject = async (): Promise<void> => {
    try {
      const currentSignature = await readCurrentProjectSignature();
      if (closed) return;
      if (currentSignature !== projectSignature) {
        projectSignature = currentSignature;
        scheduleRefresh();
      }
    } catch (error) {
      reportError(`Could not reconcile project files: ${describeError(error)}`);
    } finally {
      if (!closed) scheduleReconciliation();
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

  const scheduleWatchRetry = (): void => {
    if (closed || watchRetryTimer) return;
    const delay = watchRetryDelayMs;
    watchRetryDelayMs = Math.min(watchRetryDelayMs * 2, 30_000);
    watchRetryTimer = setTimeout(() => {
      watchRetryTimer = undefined;
      void ensureDirectoryWatchers().then((restored) => {
        if (restored && !closed) scheduleRefresh();
      }).catch((error: unknown) => {
        reportError(`Could not restore project watchers: ${describeError(error)}`);
        scheduleWatchRetry();
      });
    }, delay);
    watchRetryTimer.unref();
  };

  const rootDirectoryNames = (): Set<string> => new Set([
    path.relative(root, watchedDirectories[0] ?? root).split(path.sep)[0] ?? '',
    path.relative(root, watchedDirectories[1] ?? root).split(path.sep)[0] ?? '',
  ]);

  const addWatcher = (directory: string, recursive: boolean, identity: string): boolean => {
    if (closed) return false;
    const existing = watchers.get(directory);
    if (existing?.recursive === recursive && existing.identity === identity) return true;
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
        scheduleWatchRetry();
      });
      watchers.set(directory, { watcher, recursive, identity });
      return true;
    } catch (error) {
      reportError(`Could not watch ${path.relative(root, directory) || '.'}: ${describeError(error)}`);
      return false;
    }
  };

  const ensureDirectoryWatchers = async (): Promise<boolean> => {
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
    let watchSetupFailed = false;
    for (const [directory, recursive] of desired) {
      if (closed) return false;
      try {
        const info = await stat(directory);
        if (closed) return false;
        if (!info.isDirectory()) continue;
        const identity = `${info.dev}:${info.ino}`;
        if (addWatcher(directory, recursive, identity)) active.add(directory);
        else if (!closed) watchSetupFailed = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          reportError(`Could not inspect ${path.relative(root, directory) || '.'}: ${describeError(error)}`);
          watchSetupFailed = true;
        }
      }
    }

    for (const [directory, registration] of watchers) {
      if (!active.has(directory)) {
        registration.watcher.close();
        watchers.delete(directory);
      }
    }

    const retryRequired = watchSetupFailed || [...active].some((directory) => !watchers.has(directory));
    if (retryRequired) {
      scheduleWatchRetry();
    } else {
      watchRetryDelayMs = 250;
      if (watchRetryTimer) clearTimeout(watchRetryTimer);
      watchRetryTimer = undefined;
    }
    return !retryRequired;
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
        try {
          projectSignature = await readCurrentProjectSignature();
        } catch (error) {
          reportError(`Could not snapshot project files before refresh: ${describeError(error)}`);
        }
        if (closed) return;
        let nextManifest = state.manifest;
        let nextBasePath = state.basePath;
        let nextError: string | null = null;
        try {
          nextManifest = await checkSite(root);
          if (closed) return;
          nextBasePath = nextManifest.basePath;
          watchedDirectories = [nextManifest.pagesDirectory, nextManifest.publicDirectory];
        } catch (error) {
          if (closed) return;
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
        if (closed) return;
        try {
          state.update(nextManifest, nextError, nextBasePath);
        } catch (error) {
          reportError(`A development-state subscriber failed: ${describeError(error)}`);
        }
        if (!closed) {
          try {
            options.onUpdate?.(state);
          } catch (error) {
            reportError(`The project-update callback failed: ${describeError(error)}`);
          }
        }
      } while (refreshAgain && !closed);
    } finally {
      refreshRunning = false;
      if (refreshAgain && !closed) scheduleRefresh();
    }
  };

  await ensureDirectoryWatchers();
  scheduleReconciliation();

  return {
    state,
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      if (reconciliationTimer) clearTimeout(reconciliationTimer);
      if (watchRetryTimer) clearTimeout(watchRetryTimer);
      watchRetryTimer = undefined;
      for (const { watcher } of watchers.values()) watcher.close();
      watchers.clear();
    },
  };
}
