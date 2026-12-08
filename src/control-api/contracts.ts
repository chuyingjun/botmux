/** Structured setup callbacks shared by the CLI flow and the Control API. */
export interface ScriptedSetupHooks {
  signal?: AbortSignal;
  onQrCode?: (info: { qrText: string; qrPayload: string }) => void | Promise<void>;
  onQrScanConfirmed?: (info: { confirmedAt: number }) => void | Promise<void>;
  onStatus?: (message: string) => void | Promise<void>;
}

export type ScriptedSetupRunner = (argv: string[], cloneSource?: Record<string, any>, hooks?: ScriptedSetupHooks) => Promise<void>;
