import { randomUUID } from 'node:crypto';
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  PAGE_SOURCE,
  createHostMessage,
  isRecord,
  isWhimMessage,
  type WhimMessage,
  type WhimRequestType,
} from '../shared/protocol.js';

export class WhimTimeoutError extends Error {
  constructor(
    readonly stage: string,
    readonly requestId: string,
    readonly frame?: number,
  ) {
    super(
      `Timed out waiting for ${stage} response (${requestId})${frame === undefined ? '' : ` for frame ${frame}`}.`,
    );
    this.name = 'WhimTimeoutError';
  }
}

export class WhimProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WhimProtocolError';
  }
}

export class WhimPageError extends Error {
  constructor(
    message: string,
    readonly stage: string,
    readonly frame?: number,
    readonly fatal = false,
  ) {
    super(message);
    this.name = 'WhimPageError';
  }
}

interface PendingRequest {
  expectedType: string;
  resolve: (payload: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export interface RequestHandle<T> {
  message: WhimMessage;
  response: Promise<T>;
}

const RESPONSE_TYPES: Record<WhimRequestType, string> = {
  setup: 'ready',
  audio: 'audio',
  render: 'rendered',
};

/** Correlates postMessage responses with one outstanding request at a time. */
export class RequestCoordinator {
  readonly sessionId: string;
  private readonly pending = new Map<string, PendingRequest>();

  constructor(sessionId = randomUUID()) {
    this.sessionId = sessionId;
  }

  request<T>(
    type: WhimRequestType,
    payload: unknown,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  ): RequestHandle<T> {
    if (this.pending.size > 0) {
      throw new WhimProtocolError('Only one Whim request may be pending at a time.');
    }
    const requestId = randomUUID();
    let resolveResponse!: (payload: unknown) => void;
    let rejectResponse!: (error: Error) => void;
    const response = new Promise<T>((resolve, reject) => {
      resolveResponse = resolve as (payload: unknown) => void;
      rejectResponse = reject;
    });
    const timer = setTimeout(() => {
      this.pending.delete(requestId);
      const frame =
        type === 'render' && isRecord(payload) && typeof payload.frame === 'number'
          ? payload.frame
          : undefined;
      rejectResponse(new WhimTimeoutError(type, requestId, frame));
    }, timeoutMs);
    this.pending.set(requestId, {
      expectedType: RESPONSE_TYPES[type],
      resolve: resolveResponse,
      reject: rejectResponse,
      timer,
    });

    return {
      message: createHostMessage(this.sessionId, requestId, type, payload),
      response: response as Promise<T>,
    };
  }

  /** Returns true when the message belonged to this session and was consumed. */
  handleMessage(value: unknown): boolean {
    if (!isWhimMessage(value) || value.source !== PAGE_SOURCE) return false;
    if (value.sessionId !== this.sessionId) return false;
    const pending = this.pending.get(value.requestId);
    if (!pending) return false;

    if (value.type === 'error') {
      this.settle(value.requestId);
      const payload = isRecord(value.payload) ? value.payload : {};
      const message = typeof payload.message === 'string' ? payload.message : 'Page error';
      const stage = typeof payload.stage === 'string' ? payload.stage : 'page';
      const frame = typeof payload.frame === 'number' ? payload.frame : undefined;
      pending.reject(
        new WhimPageError(message, stage, frame, payload.fatal === true),
      );
      return true;
    }

    if (value.type !== pending.expectedType) {
      this.settle(value.requestId);
      pending.reject(
        new WhimProtocolError(
          `Expected ${pending.expectedType} response but received ${value.type}.`,
        ),
      );
      return true;
    }

    this.settle(value.requestId);
    pending.resolve(value.payload);
    return true;
  }

  cancelRequest(requestId: string, error = new Error('Whim request was cancelled.')): void {
    const pending = this.pending.get(requestId);
    if (!pending) return;
    this.settle(requestId);
    pending.reject(error);
  }

  cancel(error = new Error('Whim request session was cancelled.')): void {
    for (const [requestId, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(requestId);
    }
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  private settle(requestId: string): void {
    const pending = this.pending.get(requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(requestId);
  }
}
