/** Keep a copy of the built app in the browser, so that it also opens without a connection. */
export function enableOffline(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  // The app works without it, for example where storage is forbidden.
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
