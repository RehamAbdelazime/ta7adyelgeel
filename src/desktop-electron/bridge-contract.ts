/**
 * Shared, type-only contract between the Electron preload and React renderer.
 * The renderer must NEVER import the executable preload.cts module: that file
 * depends on Electron IPC and is emitted as preload.cjs by the desktop build.
 */
import type { TwitchAuthStatus } from './twitch/TwitchAuthService.js';
import type { TwitchIrcChatMessage } from './twitch/TwitchIrcClient.js';

export type DisplayMode = 'fullscreen' | 'windowed' | 'borderless';
export type ResolutionPreset = '1920x1080' | '1600x900' | '1366x768' | '1280x720';
export type DisplaySettings = { displayMode: DisplayMode; resolution: ResolutionPreset };

export type ElGeelTwitchApi = {
  startAuth: () => Promise<TwitchAuthStatus>;
  reconnect: () => Promise<TwitchAuthStatus>;
  disconnect: () => Promise<TwitchAuthStatus>;
  getStatus: () => Promise<TwitchAuthStatus>;
  onStatus: (listener: (status: TwitchAuthStatus) => void) => () => void;
  onChatMessage: (listener: (message: TwitchIrcChatMessage) => void) => () => void;
};

export type UpdatePhase = 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing' | 'error' | 'unsupported';
export type UpdateState = {
  currentVersion: string;
  appliedVersion?: string;
  failure?: { stage: string; message: string };
  phase: UpdatePhase;
  distribution?: 'portable' | 'setup';
  version?: string;
  notes?: string;
  percent?: number;
};
export type ElGeelUpdateApi = {
  getState: () => Promise<UpdateState>;
  check: () => Promise<UpdateState>;
  download: () => Promise<UpdateState>;
  install: () => Promise<UpdateState>;
  setSessionActive: (active: boolean) => void;
  onState: (listener: (state: UpdateState) => void) => () => void;
};

export type ElGeelDesktopApi = {
  updates: ElGeelUpdateApi;
  window: { minimize: () => void; close: () => void };
  storage: {
    readJson: <T>(fileName: string) => Promise<T | null>;
    writeJson: (fileName: string, data: unknown) => Promise<boolean>;
  };
  display: {
    getSettings: () => Promise<DisplaySettings>;
    setSettings: (settings: Partial<DisplaySettings>) => Promise<DisplaySettings>;
    onSettingsChanged: (listener: (settings: DisplaySettings) => void) => () => void;
  };
  twitch: ElGeelTwitchApi;
};
