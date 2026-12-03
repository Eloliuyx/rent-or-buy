const checkInterval = 60_000;
const requestTimeout = 15_000;

export function watchForUpdates({ version, onUpdate }) {
  if (!Number.isFinite(version) || version <= 0) return () => {};

  let pending;
  let stopped = false;

  async function check() {
    if (stopped || pending) return;

    const request = new AbortController();
    pending = request;
    const timeout = setTimeout(() => request.abort(), requestTimeout);
    let remoteVersion;
    try {
      const url = new URL('./version.json', import.meta.url);
      url.searchParams.set('t', String(Date.now()));
      const response = await fetch(url, {
        cache: 'no-store',
        credentials: 'omit',
        signal: request.signal,
      });
      if (response.ok) remoteVersion = (await response.json())?.version;
    } catch {
      // Keep the calculator usable and try again on the next check.
    } finally {
      clearTimeout(timeout);
      pending = undefined;
    }

    if (!stopped && Number.isFinite(remoteVersion) && remoteVersion > version) {
      stop();
      onUpdate(remoteVersion);
    }
  }

  function checkWhenVisible() {
    if (document.visibilityState === 'visible') void check();
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(interval);
    document.removeEventListener('visibilitychange', checkWhenVisible);
    pending?.abort();
  }

  const interval = setInterval(checkWhenVisible, checkInterval);
  document.addEventListener('visibilitychange', checkWhenVisible);
  void check();
  return stop;
}
