import { describe, expect, it } from 'vitest';

import { ControlApiService } from '../../src/control-api/service.js';

describe('ControlApiService', () => {
  it('surfaces a structured QR code and keeps cancellation terminal', async () => {
    let release: (() => void) | undefined;
    const service = new ControlApiService(async (_args, _clone, hooks) => {
      await hooks?.onQrCode?.({ qrPayload: 'payload', qrText: 'terminal qr' });
      await new Promise<void>(resolve => { release = resolve; });
    }, '/tmp/botmux-control-api-no-bots.json');

    const session = service.createBot({
      owner: 'owner@example.com', appName: 'Agent Resource', cli: 'codex', defaultWorkingDirectory: '/tmp',
    });
    await new Promise(resolve => setImmediate(resolve));

    expect(service.getSession(session.id)).toMatchObject({ status: 'awaiting_scan', qrPayload: 'payload' });
    expect(service.cancelSession(session.id)).toMatchObject({ status: 'cancelled' });
    release?.();
    await new Promise(resolve => setImmediate(resolve));
    expect(service.getSession(session.id)).toMatchObject({ status: 'cancelled' });
  });
});
