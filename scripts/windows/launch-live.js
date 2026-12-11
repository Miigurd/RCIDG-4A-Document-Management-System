const { randomUUID } = require('node:crypto');
const { execSync } = require('node:child_process');
const net = require('node:net');

// The listening server reports its URL once, including an OS-assigned port.
const pipe = '\\\\.\\pipe\\dms-start-' + randomUUID();
const listener = net.createServer(socket => {
  let url = '';
  socket.setEncoding('utf8');
  socket.on('data', chunk => { url += chunk; });
  socket.on('end', () => {
    if (url === 'startup-failed') process.exitCode = 1;
    else if (url === 'NO_ZEROTIER_URL' || /^https?:\/\/[a-z\d.-]+(?::\d+)?$/i.test(url)) console.log(url);
    clearTimeout(timeout);
    listener.close();
  });
});
const timeout = setTimeout(() => listener.close(), 120_000);
listener.listen(pipe, () => {
  execSync('start "DMS Production" cmd /d /k "npm run start:live"', {
    env: { ...process.env, DMS_LAUNCH_PIPE: pipe },
    stdio: 'ignore',
  });
});
