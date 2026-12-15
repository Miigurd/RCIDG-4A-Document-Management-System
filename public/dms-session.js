// Shared by open DMS tabs. Nothing here is serialized for browser session restore.
let session;
self.onconnect = ({ ports: [port] }) => {
  port.onmessage = ({ data }) => {
    if (data.type === 'save') session = data;
    if (data.type === 'clear' && session?.id === data.id) session = undefined;
    if (data.type === 'read') port.postMessage(session?.id === data.id ? session.token : null);
  };
};
