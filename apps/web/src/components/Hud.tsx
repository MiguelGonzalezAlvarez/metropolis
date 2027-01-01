import {
  Bot,
  Building2,
  Dices,
  ArrowRightLeft,
  Shield,
  SkipForward,
  Wifi,
  WifiOff,
  LogOut,
  KeyRound,
  Landmark,
  Sparkles,
  Trophy,
  Clock,
} from 'lucide-react';
import {
  ASYNC_TURN_TIMEOUT_MS,
  QUICK_EMOTES,
  type GameAction,
  type GameState,
  type QuickEmote,
} from '@metropolis/shared';
import { calculateNetWorth, getAvailableActions } from '@metropolis/engine';
import type { ClientMode, EmoteNotification } from '../services/gameClient';
import { triggerHaptic } from '../utils/haptics';
import { formatRemainingTime } from '../utils/timeFormat';

interface HudProps {
  state: GameState;
  playerId: string | null;
  mode: ClientMode;
  connected: boolean;
  remainingMs: number | null;
  emotes: EmoteNotification[];
  onAction: (action: GameAction) => void;
  onOpenTrade: () => void;
  onOpenAssets: () => void;
  onLeave: () => void;
}

export function Hud({
  state,
  playerId,
  mode,
  connected,
  remainingMs,
  emotes,
  onAction,
  onOpenTrade,
  onOpenAssets,
  onLeave,
}: HudProps) {
  const me = playerId ? state.players[playerId] : undefined;
  const activeId = state.playerOrder[state.activePlayerIndex];
  const activePlayer = activeId ? state.players[activeId] : undefined;
  const available = playerId ? getAvailableActions(state, playerId) : [];

  const isAsyncMode = Boolean(
    state.config.asyncMode || state.config.turnTimeoutMs >= ASYNC_TURN_TIMEOUT_MS,
  );
  const totalTimeout =
    state.phase === 'auction'
      ? state.config.auctionTimeoutMs
      : state.config.turnTimeoutMs;
  const pct =
    remainingMs !== null && totalTimeout > 0
      ? Math.max(0, Math.min(100, (remainingMs / totalTimeout) * 100))
      : 0;
  const formattedTime = remainingMs !== null ? formatRemainingTime(remainingMs) : null;

  const canRoll = available.includes('ROLL_DICE');
  const canEnd = available.includes('END_TURN');
  const canPayBail = available.includes('PAY_AUDIT_BAIL');
  const canUsePass = available.includes('USE_AUDIT_PASS');
  const canManage =
    available.includes('BUILD_MODULE') ||
    available.includes('SELL_MODULE') ||
    available.includes('MORTGAGE_PROPERTY') ||
    available.includes('UNMORTGAGE_PROPERTY');
  const canTrade = available.includes('PROPOSE_TRADE');

  const handleEmote = (emote: QuickEmote) => {
    triggerHaptic('tap');
    onAction({ type: 'SEND_EMOTE', emote });
  };

  return (
    <aside className="hud-panel">
      {/* Top status bar */}
      <div className="hud-topbar">
        <div className="hud-conn">
          {mode === 'offline' ? (
            <span className="pill pill-offline">
              <Bot size={13} /> OFFLINE
            </span>
          ) : connected ? (
            <span className="pill pill-online">
              <Wifi size={13} /> {state.roomCode}
            </span>
          ) : (
            <span className="pill pill-warn">
              <WifiOff size={13} /> RECONECTANDO
            </span>
          )}
          {state.config.tournamentMode && (
            <span className="pill pill-tournament" title="Modo Torneo con eliminación">
              <Trophy size={12} /> TORNEO
            </span>
          )}
          {isAsyncMode && (
            <span className="pill pill-async" title="Modo asíncrono con turnos de 24h">
              <Clock size={12} /> 24H ASYNC
            </span>
          )}
          <span className="turn-indicator">
            Turno: <strong>{activePlayer?.name ?? '—'}</strong>
          </span>
        </div>
        <button type="button" className="btn-icon" title="Salir de la partida" onClick={onLeave}>
          <LogOut size={16} />
        </button>
      </div>

      {/* Turn timer bar */}
      {formattedTime !== null && state.phase !== 'game_over' && (
        <div className="timer-wrap" aria-label={`Tiempo restante: ${formattedTime}`}>
          <div className="timer-track">
            <div
              className={`timer-fill ${pct < 28 ? 'timer-danger' : ''}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="timer-text">{formattedTime}</span>
        </div>
      )}

      {/* Active Global Market Event Banner */}
      {state.activeGlobalEvent && state.phase !== 'game_over' && (
        <div className="global-event-banner" role="status">
          <div className="global-event-head">
            <span className="global-event-title">
              <Sparkles size={13} />
              {state.activeGlobalEvent.title}
            </span>
            <span className="muted-xs">Hasta r.{state.activeGlobalEvent.expiresAtRound}</span>
          </div>
          <p className="global-event-desc">{state.activeGlobalEvent.description}</p>
        </div>
      )}

      {/* Player cards */}
      <div className="players-grid">
        {state.playerOrder.map((id) => {
          const p = state.players[id];
          if (!p) return null;
          const isActive = id === activeId;
          const isMe = id === playerId;
          const netWorth = calculateNetWorth(state, id);

          return (
            <div
              key={id}
              className={`player-card ${isActive ? 'player-active' : ''} ${
                p.isBankrupt ? 'player-bankrupt' : ''
              }`}
            >
              <div className="player-card-head">
                <div className="player-name-row">
                  <span className="player-dot" style={{ backgroundColor: p.color }} />
                  <span className="player-name">
                    {p.name}
                    {isMe && <span className="me-tag"> (tú)</span>}
                  </span>
                </div>
                <div className="player-badges">
                  {p.isBot && <span className="badge badge-bot">BOT</span>}
                  {p.auditPasses > 0 && (
                    <span className="badge badge-pass" title="Salvoconducto de Auditoría">
                      <KeyRound size={11} /> {p.auditPasses}
                    </span>
                  )}
                  {p.inAudit && (
                    <span className="badge badge-audit" title="En Detención">
                      <Shield size={11} /> DET.
                    </span>
                  )}
                  <span
                    className={`conn-dot ${p.isConnected ? 'conn-on' : 'conn-off'}`}
                    title={p.isConnected ? 'Conectado' : 'Desconectado'}
                  />
                </div>
              </div>
              <div className="player-card-stats">
                <span className="balance-val">{p.balance.toLocaleString('es-ES')} CR</span>
                <span className="networth-val">Patr. {netWorth.toLocaleString('es-ES')}</span>
              </div>
              {p.isBankrupt && <div className="bankrupt-label">En bancarrota</div>}
            </div>
          );
        })}
      </div>

      {/* Primary Action Bar */}
      <div className="action-bar">
        {canRoll && (
          <button
            type="button"
            className="btn btn-primary action-main"
            onClick={() => {
              triggerHaptic('dice');
              onAction({ type: 'ROLL_DICE' });
            }}
          >
            <Dices size={18} />
            Lanzar dados
          </button>
        )}

        {canPayBail && (
          <button
            type="button"
            className="btn btn-warning"
            onClick={() => {
              triggerHaptic('tap');
              onAction({ type: 'PAY_AUDIT_BAIL' });
            }}
          >
            <Landmark size={16} />
            Fianza ({state.config.auditBailAmount} CR)
          </button>
        )}

        {canUsePass && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              triggerHaptic('success');
              onAction({ type: 'USE_AUDIT_PASS' });
            }}
          >
            <KeyRound size={16} />
            Usar salvoconducto
          </button>
        )}

        {canEnd && (
          <button
            type="button"
            className="btn btn-secondary action-main"
            onClick={() => {
              triggerHaptic('tap');
              onAction({ type: 'END_TURN' });
            }}
          >
            <SkipForward size={17} />
            Finalizar turno
          </button>
        )}

        <div className="action-secondary-row">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!me || me.isBankrupt || (!canManage && Object.values(state.properties).every((pr) => pr.ownerId !== playerId))}
            onClick={onOpenAssets}
          >
            <Building2 size={15} />
            Activos
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!canTrade}
            onClick={onOpenTrade}
          >
            <ArrowRightLeft size={15} />
            Intercambio
          </button>
        </div>
      </div>

      {/* Quick Emotes Bar */}
      <div className="emotes-bar" aria-label="Reacciones rápidas">
        {QUICK_EMOTES.map((em) => (
          <button
            key={em.id}
            type="button"
            className="emote-btn"
            title={em.label}
            aria-label={em.label}
            onClick={() => handleEmote(em.id)}
          >
            {em.symbol}
          </button>
        ))}
      </div>

      {/* Floating emote toast notifications */}
      {emotes.length > 0 && (
        <div className="emote-toasts" aria-live="polite">
          {emotes.map((item) => {
            const def = QUICK_EMOTES.find((e) => e.id === item.emote);
            return (
              <div key={item.id} className="emote-toast">
                <span className="emote-symbol">{def?.symbol ?? '✨'}</span>
                <span className="emote-author">{item.playerName}</span>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
