const path = require('node:path');
const { randomUUID } = require('node:crypto');
const webpack = require('webpack');
const webpackMiddleware = require('webpack-dev-middleware');
const makeConfig = require('react-scripts/config/webpack.config');

module.exports = function mountLiveFrontend(app, express) {
  const publicDir = path.resolve(__dirname, '../public');
  const config = makeConfig('production');
  // Keep minification enabled without the worker protocol used by react-scripts.
  for (const minimizer of config.optimization.minimizer) {
    if (minimizer.options && 'parallel' in minimizer.options) {
      minimizer.options.parallel = false;
    }
  }
  const compiler = webpack(config);
  const clients = new Set();
  let revision;

  compiler.hooks.thisCompilation.tap('DmsPublicAssets', compilation => {
    compilation.contextDependencies.add(publicDir);
  });
  compiler.hooks.done.tap('DmsLiveReload', stats => {
    if (stats.hasErrors()) return;
    revision = randomUUID();
    for (const client of clients) client.write(`data: ${revision}\n\n`);
  });
  const assets = webpackMiddleware(compiler, { stats: 'errors-warnings' });

  app.get('/__dms/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    res.flushHeaders();
    clients.add(res);
    if (revision) res.write(`data: ${revision}\n\n`);
    res.on('close', () => clients.delete(res));
  });
  app.get('/__dms/reload.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'live-reload.js'));
  });
  function sendIndex(req, res, next) {
    assets.waitUntilValid(stats => {
      res.set('Cache-Control', 'no-store');
      const script = `<script src="/__dms/reload.js" data-revision="${revision || ''}"></script>`;
      if (stats.hasErrors()) {
        return res.status(503).send('Frontend compilation failed. Check the DMS server window for details.' + script);
      }
      const file = path.join(compiler.outputPath, 'index.html');
      assets.context.outputFileSystem.readFile(file, 'utf8', (error, html) => {
        if (error) return next(error);
        res.send(html.replace('</body>', script + '</body>'));
      });
    });
  }
  app.get(['/', '/index.html'], sendIndex);
  app.use(assets);
  app.use(express.static(publicDir, { index: false }));
  return sendIndex;
};
