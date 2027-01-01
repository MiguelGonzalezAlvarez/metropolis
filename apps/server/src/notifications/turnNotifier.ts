export type TurnNotificationChannel = 'web_push' | 'fcm' | 'webhook' | 'noop';

export interface TurnNotificationPayload {
  roomId: string;
  roomCode: string;
  playerId: string;
  playerKey?: string;
  playerName: string;
  round: number;
  turnNumber: number;
  turnDeadlineAt: number | null;
  asyncMode: boolean;
  isPlayerConnected: boolean;
  reason: 'game_started' | 'turn_handoff';
  title: string;
  body: string;
}

/**
 * Pluggable turn-handoff notification hook (Web Push / Capacitor FCM / Webhook ready).
 * Implementations should deliver asynchronously without throwing fatal errors into gameplay.
 */
export interface TurnNotificationHook {
  readonly kind: TurnNotificationChannel;
  notifyTurnStarted(payload: TurnNotificationPayload): Promise<void> | void;
}

/**
 * Zero-infra no-op fallback used in local development and automated testing.
 */
export class NoopTurnNotificationHook implements TurnNotificationHook {
  readonly kind = 'noop' as const;

  notifyTurnStarted(_payload: TurnNotificationPayload): void {
    // Intentionally empty no-op fallback.
  }
}

/**
 * Optional HTTP webhook dispatcher for external Web Push / Capacitor FCM gateways.
 */
export class WebhookTurnNotificationHook implements TurnNotificationHook {
  readonly kind = 'webhook' as const;
  private readonly webhookUrl: string;

  constructor(webhookUrl: string) {
    const parsed = new URL(webhookUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported push webhook protocol: ${parsed.protocol}`);
    }
    this.webhookUrl = parsed.toString();
  }

  async notifyTurnStarted(payload: TurnNotificationPayload): Promise<void> {
    try {
      await fetch(this.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      // Best-effort delivery; notification failures must never stall authoritative game state.
    }
  }
}

export function createTurnNotificationHook(webhookUrl?: string): TurnNotificationHook {
  const trimmed = webhookUrl?.trim();
  if (!trimmed) {
    return new NoopTurnNotificationHook();
  }
  try {
    return new WebhookTurnNotificationHook(trimmed);
  } catch {
    return new NoopTurnNotificationHook();
  }
}
