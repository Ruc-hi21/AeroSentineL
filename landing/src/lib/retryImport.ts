/**
 * Load a code-split chunk, retrying a few times if it fails.
 * A chunk can fail to load while the dev server is rebuilding it, or in
 * production when a deploy replaces the chunk a stale page asks for. A short
 * retry turns those into a brief wait instead of an error screen.
 */
export function retryImport<T>(load: () => Promise<T>, tries = 3, delayMs = 800): Promise<T> {
  return load().catch((err) => {
    if (tries <= 1) throw err;
    return new Promise<T>((resolve, reject) => {
      setTimeout(() => retryImport(load, tries - 1, delayMs * 1.5).then(resolve, reject), delayMs);
    });
  });
}
