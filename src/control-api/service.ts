import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

import { resolveBotsConfigFile } from '../core/config-dir.js';
import { readBotsJsonOrEmpty } from '../setup/bots-store.js';
import type { ScriptedSetupRunner } from './contracts.js';

export type SetupSessionStatus = 'starting' | 'awaiting_scan' | 'scan_confirmed' | 'completed' | 'failed' | 'cancelled';

export interface SetupSessionView {
  id: string;
  status: SetupSessionStatus;
  detail?: string;
  qrPayload?: string;
  qrText?: string;
  appId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBotRequest {
  owner: string;
  appName: string;
  cli: string;
  defaultWorkingDirectory: string;
}

interface SetupSession extends SetupSessionView {
  controller: AbortController;
  beforeAppIds: Set<string>;
}

export class ControlApiService extends EventEmitter {
  private readonly sessions = new Map<string, SetupSession>();
  private readonly botsFile: string;

  constructor(private readonly runSetup: ScriptedSetupRunner, botsFile = resolveBotsConfigFile()) {
    super();
    this.botsFile = botsFile;
  }

  health() {
    return { status: 'ok', configuredBots: this.readBots().length };
  }

  listBots() {
    return this.readBots().map((bot, index) => ({
      appId: typeof bot.larkAppId === 'string' ? bot.larkAppId : undefined,
      name: typeof bot.name === 'string' ? bot.name : undefined,
      processName: `botmux-${index}`,
      cli: typeof bot.cliId === 'string' ? bot.cliId : undefined,
      model: typeof bot.model === 'string' ? bot.model : undefined,
      defaultWorkingDirectory: typeof bot.defaultWorkingDir === 'string' ? bot.defaultWorkingDir : undefined,
      allowedUsers: Array.isArray(bot.allowedUsers) ? bot.allowedUsers.filter((value: unknown): value is string => typeof value === 'string') : [],
    }));
  }

  createBot(input: CreateBotRequest): SetupSessionView {
    const owner = input.owner?.trim();
    const appName = input.appName?.trim();
    const cli = input.cli?.trim();
    const defaultWorkingDirectory = input.defaultWorkingDirectory?.trim();
    if (!owner || !appName || !cli || !defaultWorkingDirectory) throw new Error('owner, appName, cli, and defaultWorkingDirectory are required');
    if ([...this.sessions.values()].some(session => ['starting', 'awaiting_scan', 'scan_confirmed'].includes(session.status))) {
      throw new Error('another setup session is already active');
    }

    const now = new Date().toISOString();
    const session: SetupSession = {
      id: `setup_${randomUUID()}`,
      status: 'starting',
      detail: 'preparing botmux setup',
      createdAt: now,
      updatedAt: now,
      controller: new AbortController(),
      beforeAppIds: new Set(this.readBots().map(bot => bot.larkAppId).filter((id): id is string => typeof id === 'string')),
    };
    this.sessions.set(session.id, session);
    this.emitUpdate(session);
    void this.runCreate(session, { owner, appName, cli, defaultWorkingDirectory });
    return this.view(session);
  }

  getSession(id: string): SetupSessionView | undefined {
    const session = this.sessions.get(id);
    return session ? this.view(session) : undefined;
  }

  cancelSession(id: string): SetupSessionView | undefined {
    const session = this.sessions.get(id);
    if (!session) return undefined;
    if (['completed', 'failed', 'cancelled'].includes(session.status)) return this.view(session);
    session.controller.abort();
    this.update(session, { status: 'cancelled', detail: 'cancel requested' });
    return this.view(session);
  }

  private async runCreate(session: SetupSession, input: Required<CreateBotRequest>): Promise<void> {
    try {
      await this.runSetup([
        'add', '--create-app', '--switch-account', '--allowed-users', input.owner,
        '--app-name', input.appName, '--cli', input.cli,
        '--default-working-dir', input.defaultWorkingDirectory,
      ], undefined, {
        signal: session.controller.signal,
        onQrCode: info => this.update(session, { status: 'awaiting_scan', detail: 'scan the Feishu QR code', qrPayload: info.qrPayload, qrText: info.qrText }),
        onQrScanConfirmed: () => this.update(session, { status: 'scan_confirmed', detail: 'QR code scanned; waiting for Feishu confirmation' }),
        onStatus: message => this.update(session, { detail: message }),
      });
      if (session.status === 'cancelled') return;
      const created = this.readBots().find(bot => typeof bot.larkAppId === 'string' && !session.beforeAppIds.has(bot.larkAppId));
      if (created?.larkAppId) this.update(session, { status: 'completed', detail: 'bot created and configured', appId: created.larkAppId });
      else this.update(session, { status: 'failed', detail: 'botmux setup did not create a bot; inspect botmux logs for the operation details' });
    } catch (error) {
      if (session.status !== 'cancelled') this.update(session, { status: 'failed', detail: error instanceof Error ? error.message : String(error) });
    }
  }

  private readBots(): Record<string, any>[] {
    return readBotsJsonOrEmpty(this.botsFile).filter((value): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value));
  }

  private update(session: SetupSession, patch: Partial<SetupSessionView>): void {
    Object.assign(session, patch, { updatedAt: new Date().toISOString() });
    this.emitUpdate(session);
  }

  private emitUpdate(session: SetupSession): void {
    this.emit('event', { type: 'setup.updated', data: this.view(session) });
  }

  private view(session: SetupSession): SetupSessionView {
    return {
      id: session.id,
      status: session.status,
      ...(session.detail ? { detail: session.detail } : {}),
      ...(session.qrPayload ? { qrPayload: session.qrPayload } : {}),
      ...(session.qrText ? { qrText: session.qrText } : {}),
      ...(session.appId ? { appId: session.appId } : {}),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
  }
}
