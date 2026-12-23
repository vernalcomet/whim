export const PROTOCOL_VERSION = 1 as const;
export const HOST_SOURCE = 'whim-host' as const;
export const PAGE_SOURCE = 'whim-page' as const;
export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

export type WhimRequestType = 'setup' | 'audio' | 'render';
export type WhimResponseType = 'ready' | 'audio' | 'rendered' | 'error';

export interface WhimMessage<T = unknown> {
  source: string;
  version: number;
  sessionId: string;
  requestId: string;
  type: string;
  payload: T;
}

export interface SetupPayload {
  frameRate: number;
  startFrame: number;
  endFrame: number;
  containerId: string;
}

export interface ContainerGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  scrollX?: number;
  scrollY?: number;
  devicePixelRatio?: number;
}

export interface ReadyPayload {
  geometry?: ContainerGeometry;
}

export type AudioResponsePayload =
  | { hasAudio: false }
  | {
      hasAudio: true;
      audio: {
        base64: string;
        format: string;
        mimeType?: string;
      };
    };

export interface RenderedPayload {
  frame: number;
  geometry?: ContainerGeometry;
}

export interface PageErrorPayload {
  stage: string;
  message: string;
  frame?: number;
  stack?: string;
  /** Fatal errors are not suppressible by --force. */
  fatal?: boolean;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isWhimMessage(value: unknown): value is WhimMessage {
  if (!isRecord(value)) return false;
  return (
    typeof value.source === 'string' &&
    value.version === PROTOCOL_VERSION &&
    typeof value.sessionId === 'string' &&
    value.sessionId.length > 0 &&
    typeof value.requestId === 'string' &&
    value.requestId.length > 0 &&
    typeof value.type === 'string' &&
    value.type.length > 0 &&
    'payload' in value
  );
}

export function createHostMessage<T>(
  sessionId: string,
  requestId: string,
  type: WhimRequestType,
  payload: T,
): WhimMessage<T> {
  return {
    source: HOST_SOURCE,
    version: PROTOCOL_VERSION,
    sessionId,
    requestId,
    type,
    payload,
  };
}
