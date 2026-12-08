import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

import type { ScriptedSetupRunner } from './contracts.js';
import { ControlApiService } from './service.js';
import { readSecureHostFileSync } from '../platform/secure-host-file.js';

const MAX_BODY_BYTES = 16 * 1024;

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function parseArgs(argv: string[]): { address: string; tokenFile: string } {
  let address = '127.0.0.1:7892';
  let tokenFile: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === 'serve') continue;
    if (argv[i] === '--address') address = argv[++i] ?? '';
    else if (argv[i] === '--token-file') tokenFile = argv[++i];
    else throw new Error(`unknown control-api argument: ${argv[i]}`);
  }
  if (!address || !tokenFile) throw new Error('Usage: botmux control-api serve [--address 127.0.0.1:7892] --token-file <0600 token file>');
  return { address, tokenFile };
}

function authorized(req: IncomingMessage, token: Buffer): boolean {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return false;
  const presented = Buffer.from(header.slice(7));
  return presented.length === token.length && timingSafeEqual(presented, token);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) throw new Error('request body too large');
  }
  if (!body) return {};
  const parsed: unknown = JSON.parse(body);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('JSON object required');
  return parsed as Record<string, unknown>;
}

export async function runControlApiCommand(argv: string[], runSetup: ScriptedSetupRunner): Promise<void> {
  const { address, tokenFile } = parseArgs(argv);
  const token = Buffer.from((readSecureHostFileSync(tokenFile, 256) ?? '').trim());
  if (token.length < 32) throw new Error('control API token must contain at least 32 bytes');
  const service = new ControlApiService(runSetup);
  const listeners = new Set<ServerResponse>();
  service.on('event', event => {
    const wire = `event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`;
    for (const listener of listeners) listener.write(wire);
  });
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (!authorized(req, token)) return json(res, 401, { error: 'unauthorized' });
      if (req.method === 'GET' && url.pathname === '/v1/health') return json(res, 200, service.health());
      if (req.method === 'GET' && url.pathname === '/v1/bots') return json(res, 200, { bots: service.listBots() });
      if (req.method === 'GET' && url.pathname === '/v1/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(': connected\n\n');
        listeners.add(res);
        req.on('close', () => listeners.delete(res));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/v1/setup-sessions') {
        const body = await readJson(req);
        const session = service.createBot({
          owner: String(body.owner ?? ''), appName: String(body.appName ?? ''), cli: String(body.cli ?? ''),
          defaultWorkingDirectory: String(body.defaultWorkingDirectory ?? ''),
        });
        return json(res, 202, session);
      }
      const match = /^\/v1\/setup-sessions\/([^/]+)$/.exec(url.pathname);
      if (match && req.method === 'GET') {
        const session = service.getSession(match[1]);
        return session ? json(res, 200, session) : json(res, 404, { error: 'not_found' });
      }
      if (match && req.method === 'DELETE') {
        const session = service.cancelSession(match[1]);
        return session ? json(res, 202, session) : json(res, 404, { error: 'not_found' });
      }
      return json(res, 404, { error: 'not_found' });
    } catch (error) {
      return json(res, 400, { error: error instanceof Error ? error.message : String(error) });
    }
  });
  const [host, portText] = address.lastIndexOf(':') === -1 ? ['127.0.0.1', address] : [address.slice(0, address.lastIndexOf(':')), address.slice(address.lastIndexOf(':') + 1)];
  const port = Number(portText);
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error('control API must bind to a loopback address');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('control API address must contain a valid TCP port');
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => resolve()); });
  process.stderr.write(`botmux Control API listening on ${address}\n`);
  await new Promise<void>(resolve => {
    const close = () => server.close(() => resolve());
    process.once('SIGINT', close); process.once('SIGTERM', close);
  });
}
