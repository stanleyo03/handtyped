import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Decision } from './core/queue.ts';

const MAX_BODY = 10 * 1024 * 1024;

export type ServerOptions = {
  folders: string[];
  /** Where the hook script looks for running windows. */
  instanceDir: string;
  handle(raw: unknown, signal: AbortSignal): Promise<Decision>;
};

export type Server = { port: number; setFolders(folders: string[]): Promise<void>; dispose(): Promise<void> };

export async function startServer({ folders, instanceDir, handle }: ServerOptions): Promise<Server> {
  const token = randomBytes(32).toString('hex');
  const expected = Buffer.from(`Bearer ${token}`);

  const server = http.createServer(async (req, res) => {
    const reply = (status: number, body: object) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    try {
      const given = Buffer.from(req.headers.authorization ?? '');
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        req.resume();
        return reply(401, {});
      }
      const body = await readBody(req);
      if (body === null) return reply(413, {});
      let raw: unknown;
      try {
        raw = JSON.parse(body);
      } catch {
        return reply(400, {});
      }
      const gone = new AbortController();
      res.on('close', () => {
        if (!res.writableFinished) gone.abort();
      });
      reply(200, await handle(raw, gone.signal));
    } catch {
      if (!res.headersSent) reply(500, {});
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;

  const file = path.join(instanceDir, `${process.pid}.json`);
  await fs.mkdir(instanceDir, { recursive: true, mode: 0o700 });
  const setFolders = async (open: string[]) => {
    await fs.rm(file, { force: true }); // So that `mode` applies even if a crashed window left the file.
    await fs.writeFile(file, JSON.stringify({ port, token, folders: open }), { mode: 0o600 });
  };
  await setFolders(folders);

  return {
    port,
    setFolders,
    async dispose() {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await Promise.all([closed, fs.rm(file, { force: true })]);
    },
  };
}

/** Null when the body is too large. The rest is drained so the client can read the reply. */
async function readBody(req: http.IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
  }
  return size > MAX_BODY ? null : Buffer.concat(chunks).toString('utf8');
}
