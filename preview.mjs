import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';

const mime = {'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript',
  '.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.txt':'text/plain'};
const dist = new URL('./dist/', import.meta.url);
export function startPreview(port = 4173) {
  const server = createServer(async (req,res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (!['GET','HEAD'].includes(req.method) || !/^(?:[\w-]+\/)*[\w.-]+$/.test(file) ||
        file.split('/').some(part => part.startsWith('.')) || !mime[extname(file)]) {
      res.writeHead(404).end();
      return;
    }
    try {
      const bytes = await readFile(new URL(file, dist));
      res.writeHead(200, { 'Content-Type': mime[extname(file)], 'X-Content-Type-Options':'nosniff' });
      res.end(req.method === 'GET' ? bytes : undefined);
    } catch { res.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)));
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const server = await startPreview(Number(process.env.LEIVERN_PORT ?? 4173));
  console.log('Leivern preview: http://127.0.0.1:' + server.address().port);
}
