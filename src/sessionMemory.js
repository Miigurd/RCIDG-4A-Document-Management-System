// Keep the port alive while this page is open. Browsers supporting extended
// lifetime can also bridge a normal refresh without writing a token to disk.
let worker;

function getPort() {
  try {
    if (!worker) {
      worker = new window.SharedWorker('/dms-session.js', { name: 'dms', extendedLifetime: true });
      worker.port.start();
    }
    return worker.port;
  } catch {
    return null;
  }
}

export function saveSession(id, token) {
  getPort()?.postMessage({ type: 'save', id, token });
}

export function forgetSession(id) {
  worker?.port.postMessage({ type: 'clear', id });
}

export async function readSession(id) {
  const port = getPort();
  if (!port) return undefined;
  return new Promise(resolve => {
    const finish = token => {
      clearTimeout(timeout);
      port.onmessage = null;
      resolve(token);
    };
    // Only a positive reply from an empty worker means a cold start. A slow or
    // unsupported worker must never revoke a session in another open tab.
    const timeout = setTimeout(() => finish(undefined), 3000);
    port.onmessage = event => finish(event.data);
    port.postMessage({ type: 'read', id });
  });
}
