const { readGraphic } = require('../electron/graphics.cjs');
const { isLoopbackAddress } = require('./vite-fonts.cjs');

function createViteGraphicsPlugin() {
  return { name: 'glyph-local-graphics', apply: 'serve', configureServer(server) {
    server.middlewares.use(async (request, response, next) => {
      if (String(request.url || '').split('?')[0] !== '/__glyph_graphics/read') return next();
      const send = (status, value) => {
        response.statusCode = status;
        response.setHeader('Content-Type', 'application/json; charset=utf-8');
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        response.end(JSON.stringify(value));
      };
      let origin;
      try {
        const url = new URL(`http://${request.headers.host}`);
        if (['localhost','127.0.0.1','[::1]'].includes(url.hostname)) origin = url.origin;
      } catch {}
      if (!origin || !isLoopbackAddress(request.socket?.remoteAddress) || request.headers.origin !== origin) {
        send(403, { error: 'Local image requests must use the same origin.' }); return;
      }
      if (request.method !== 'POST') { send(405, { error: 'POST required.' }); return; }
      if (!/^application\/json(?:;|$)/i.test(String(request.headers['content-type'] || ''))) {
        send(415, { error: 'JSON required.' }); request.resume(); return;
      }
      try {
        let size = 0; const chunks = [];
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 65536) { send(413, { error: 'Image request is too large.' }); return; }
          chunks.push(chunk);
        }
        send(200, await readGraphic(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
      } catch { send(400, { error: 'Image file could not be read. Select it again with the Image tool.' }); }
    });
  } };
}
module.exports = { createViteGraphicsPlugin };
