import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { defineHandler } from 'h3';

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

const isFile = async (path: string) => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

/**
 * Serves the built web app: files from `distDir`, and index.html for every other
 * non-API path so that client-side routes survive a reload. Requests under /api
 * are left to the API handlers.
 */
export const createStaticFilesMiddleware = (distDir: string) => {
  const root = resolve(distDir);

  return defineHandler(async event => {
    const method = event.req.method;
    if (method !== 'GET' && method !== 'HEAD') return undefined;

    let pathname: string;
    try {
      pathname = decodeURIComponent(event.url.pathname);
    } catch {
      return undefined;
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) return undefined;

    const candidate = normalize(join(root, pathname));
    const insideRoot = candidate === root || candidate.startsWith(root + sep);
    const hasExtension = extname(pathname) !== '';

    let file: string | undefined;
    if (insideRoot && (await isFile(candidate))) file = candidate;
    // A missing asset is a 404, not the app shell
    else if (hasExtension) return undefined;
    else file = join(root, 'index.html');

    if (!(await isFile(file))) return undefined;

    const headers = new Headers({
      'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream'
    });
    // Vite fingerprints everything under /assets; the shell must always be revalidated
    headers.set(
      'Cache-Control',
      pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
    );
    return new Response(method === 'HEAD' ? null : new Uint8Array(await readFile(file)), {
      headers
    });
  });
};
