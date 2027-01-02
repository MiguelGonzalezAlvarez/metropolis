import { useState } from 'react';
import {
  Gavel,
  X,
  Trophy,
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  Check,
  TrendingUp,
  RotateCcw,
  Film,
} from 'lucide-react';
import {
  DISTRICT_LABELS,
  OWNABLE_TILE_INDICES,
  getTileByIndex,
  type GameAction,
  type GameState,
} from '@metropolis/shared';
import {
  calculateNetWorth,
  canBuildModule,
  canSellModule,
  getUnmortgageCost,
} from '@metropolis/engine';
import { triggerHaptic } from '../utils/haptics';

interface PurchaseModalProps {
  state: GameState;
  playerId: string;
  onAction: (action: GameAction) => void;
}

export function PurchaseModal({ state, playerId, onAction }: PurchaseModalProps) {
  if (state.phase !== 'awaiting_purchase' || state.pendingTileIndex === null) return null;
  const activeId = state.playerOrder[state.activePlayerIndex];
  if (activeId !== playerId) return null;

  const tile = getTileByIndex(state.pendingTileIndex);
  const me = state.players[playerId];
  const price = tile.price ?? 0;
  const canAfford = (me?.balance ?? 0) >= price;

  return (
    <div className="modal-backdrop">
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="Decisión de compra">
        <div
          className="deed-banner"
          style={{ backgroundColor: tile.color ?? '#334155' }}
        >
          <span className="deed-district">
            {tile.district ? DISTRICT_LABELS[tile.district] : 'Activo'}
          </span>
          <h3>{tile.name}</h3>
        </div>
        <div className="modal-body">
          <div className="price-callout">
            <span>Precio de adquisición</span>
            <strong>{price} CR</strong>
          </div>
          {tile.rent && tile.type === 'property' && (
            <div className="rent-mini-grid">
              <span>Alquiler base</span><strong>{tile.rent[0]} CR</strong>
              <span>1–4 Módulos</span><strong>{tile.rent[1]}–{tile.rent[4]} CR</strong>
              <span>Torre</span><strong>{tile.rent[5]} CR</strong>
              <span>Coste Módulo</span><strong>{tile.moduleCost} CR</strong>
            </div>
          )}
          {tile.description && <p className="muted-sm">{tile.description}</p>}
          <p className="balance-hint">
            Tu saldo actual: <strong>{me?.balance ?? 0} CR</strong>
          </p>
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canAfford}
              onClick={() => {
                triggerHaptic('success');
                onAction({ type: 'BUY_PROPERTY' });
              }}
            >
              Comprar ({price} CR)
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                triggerHaptic('tap');
                onAction({ type: 'DECLINE_PROPERTY' });
              }}
            >
              <Gavel size={15} />
              Subastar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface AuctionModalProps {
  state: GameState;
  playerId: string;
  remainingMs: number | null;
  onAction: (action: GameAction) => void;
}

export function AuctionModal({ state, playerId, remainingMs, onAction }: AuctionModalProps) {
  if (state.phase !== 'auction' || !state.auction) return null;

  const auction = state.auction;
  const tile = getTileByIndex(auction.tileIndex);
  const me = state.players[playerId];
  const hasPassed = auction.passedPlayerIds.includes(playerId);
  const isLeader = auction.highestBidderId === playerId;
  const leaderName = auction.highestBidderId
    ? state.players[auction.highestBidderId]?.name ?? 'Jugador'
    : 'Sin pujas';
  const minBid = auction.highestBidderId
    ? auction.currentBid + auction.minIncrement
    : auction.minIncrement;
  const pct =
    remainingMs !== null && state.config.auctionTimeoutMs > 0
      ? Math.max(0, Math.min(100, (remainingMs / state.config.auctionTimeoutMs) * 100))
      : 0;

  const bid = (amount: number) => {
    triggerHaptic('tap');
    onAction({ type: 'PLACE_BID', amount });
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="Subasta en vivo">
        <div className="deed-banner" style={{ backgroundColor: tile.color ?? '#f59e0b' }}>
          <span className="deed-district">
            <Gavel size={13} /> SUBASTA EN VIVO
          </span>
          <h3>{tile.name}</h3>
        </div>
        <div className="modal-body">
          <div className="timer-track">
            <div
              className={`timer-fill ${pct < 30 ? 'timer-danger' : ''}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="price-callout">
            <span>Puja actual ({leaderName})</span>
            <strong>{auction.currentBid} CR</strong>
          </div>
          <p className="muted-sm">
            Valor lista: {tile.price ?? 0} CR · Mínima siguiente: <strong>{minBid} CR</strong>
          </p>

          {!me || me.isBankrupt || hasPassed ? (
            <div className="info-note">
              {hasPassed ? 'Has pasado en esta subasta. Esperando resolución…' : 'Observando subasta…'}
            </div>
          ) : isLeader ? (
            <div className="info-note">Lideras la subasta con {auction.currentBid} CR.</div>
          ) : (
            <>
              <div className="bid-buttons">
                {[10, 50, 100].map((inc) => {
                  const target = auction.highestBidderId ? auction.currentBid + inc : Math.max(inc, auction.minIncrement);
                  return (
                    <button
                      key={inc}
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={me.balance < target}
                      onClick={() => bid(target)}
                    >
                      +{inc} ({target})
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="btn btn-ghost w-full"
                onClick={() => {
                  triggerHaptic('tap');
                  onAction({ type: 'PASS_AUCTION' });
                }}
              >
                Pasar
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface DebtModalProps {
  state: GameState;
  playerId: string;
  onAction: (action: GameAction) => void;
}

export function DebtModal({ state, playerId, onAction }: DebtModalProps) {
  if (state.phase !== 'resolving_debt' || state.pendingDebt?.playerId !== playerId) return null;

  const debt = state.pendingDebt;
  const me = state.players[playerId];
  const creditor = debt.creditorId ? state.players[debt.creditorId]?.name ?? 'Acreedor' : 'Tesorería Cívica';

  const ownedIndices = OWNABLE_TILE_INDICES.filter(
    (idx) => state.properties[idx]?.ownerId === playerId,
  );

  return (
    <div className="modal-backdrop">
      <div className="modal-card modal-danger" role="dialog" aria-modal="true" aria-label="Resolución de deuda">
        <div className="modal-header-simple">
          <AlertTriangle size={20} className="accent-rose" />
          <h3>Liquidación de deuda</h3>
        </div>
        <div className="modal-body">
          <div className="price-callout">
            <span>Debes a {creditor}</span>
            <strong className="accent-rose">{debt.amount} CR</strong>
          </div>
          <p className="muted-sm">
            {debt.reason} · Tu saldo: <strong>{me?.balance ?? 0} CR</strong>
          </p>

          <div className="asset-mini-list">
            {ownedIndices.length === 0 && (
              <div className="muted-sm">No tienes activos para liquidar.</div>
            )}
            {ownedIndices.map((idx) => {
              const tile = getTileByIndex(idx);
              const prop = state.properties[idx]!;
              const sellCheck = canSellModule(state, playerId, idx);
              const canMort = !prop.mortgaged && prop.level === 0;
              return (
                <div key={idx} className="asset-row">
                  <div>
                    <strong>{tile.name}</strong>
                    <span className="muted-xs">
                      Nivel {prop.level === 5 ? 'Torre' : prop.level}
                      {prop.mortgaged ? ' · Hipotecada' : ''}
                    </span>
                  </div>
                  <div className="row-btns">
                    {sellCheck.ok && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={() => onAction({ type: 'SELL_MODULE', tileIndex: idx })}
                      >
                        Vender mód.
                      </button>
                    )}
                    {canMort && (
                      <button
                        type="button"
                        className="btn btn-warning btn-xs"
                        onClick={() => onAction({ type: 'MORTGAGE_PROPERTY', tileIndex: idx })}
                      >
                        Hipotecar (+{tile.mortgageValue ?? 0})
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="btn btn-danger w-full"
            onClick={() => {
              triggerHaptic('error');
              onAction({ type: 'DECLARE_BANKRUPTCY' });
            }}
          >
            Declarar bancarrota
          </button>
        </div>
      </div>
    </div>
  );
}

interface TileInspectorProps {
  state: GameState;
  tileIndex: number | null;
  playerId: string | null;
  onClose: () => void;
  onAction: (action: GameAction) => void;
}

export function TileInspector({ state, tileIndex, playerId, onClose, onAction }: TileInspectorProps) {
  if (tileIndex === null) return null;
  const tile = getTileByIndex(tileIndex);
  const prop = state.properties[tileIndex];
  const owner = prop?.ownerId ? state.players[prop.ownerId] : undefined;
  const isOwner = Boolean(playerId && prop?.ownerId === playerId);
  const buildCheck = playerId ? canBuildModule(state, playerId, tileIndex) : { ok: false };
  const sellCheck = playerId ? canSellModule(state, playerId, tileIndex) : { ok: false };

  return (
    <div className="modal-backdrop">
      <button
        type="button"
        className="modal-backdrop-dismiss"
        aria-label="Cerrar diálogo"
        onClick={onClose}
      />
      <div
        className="modal-card modal-compact"
        role="dialog"
        aria-modal="true"
        aria-label={`Detalles de ${tile.name}`}
      >
        <div className="deed-banner" style={{ backgroundColor: tile.color ?? '#334155' }}>
          <div className="deed-top">
            <span className="deed-district">
              {tile.district ? DISTRICT_LABELS[tile.district] : tile.type.toUpperCase()}
            </span>
            <button type="button" className="btn-icon-light" onClick={onClose} aria-label="Cerrar">
              <X size={16} />
            </button>
          </div>
          <h3>{tile.name}</h3>
        </div>
        <div className="modal-body">
          {tile.description && <p className="muted-sm">{tile.description}</p>}

          {tile.price !== undefined && (
            <div className="rent-mini-grid">
              <span>Propietario</span>
              <strong>{owner ? owner.name : 'Disponible'}</strong>
              <span>Precio</span>
              <strong>{tile.price} CR</strong>
              <span>Valor hipoteca</span>
              <strong>{tile.mortgageValue ?? 0} CR</strong>
              {prop && (
                <>
                  <span>Estado</span>
                  <strong>
                    {prop.mortgaged
                      ? 'Hipotecada'
                      : prop.level === 5
                        ? 'Torre'
                        : `${prop.level} Módulos`}
                  </strong>
                </>
              )}
            </div>
          )}

          {tile.type === 'property' && tile.rent && (
            <div className="rent-schedule">
              <div className="rent-row"><span>Alquiler base</span><strong>{tile.rent[0]} CR</strong></div>
              <div className="rent-row"><span>1 Módulo</span><strong>{tile.rent[1]} CR</strong></div>
              <div className="rent-row"><span>2 Módulos</span><strong>{tile.rent[2]} CR</strong></div>
              <div className="rent-row"><span>3 Módulos</span><strong>{tile.rent[3]} CR</strong></div>
              <div className="rent-row"><span>4 Módulos</span><strong>{tile.rent[4]} CR</strong></div>
              <div className="rent-row"><span>Torre</span><strong>{tile.rent[5]} CR</strong></div>
              <div className="rent-row highlight"><span>Coste Módulo</span><strong>{tile.moduleCost} CR</strong></div>
            </div>
          )}

          {isOwner && prop && (
            <div className="inspector-actions">
              {buildCheck.ok && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onAction({ type: 'BUILD_MODULE', tileIndex })}
                >
                  <TrendingUp size={14} /> Construir
                </button>
              )}
              {sellCheck.ok && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onAction({ type: 'SELL_MODULE', tileIndex })}
                >
                  Vender mód.
                </button>
              )}
              {!prop.mortgaged && prop.level === 0 && (
                <button
                  type="button"
                  className="btn btn-warning btn-sm"
                  onClick={() => onAction({ type: 'MORTGAGE_PROPERTY', tileIndex })}
                >
                  Hipotecar
                </button>
              )}
              {prop.mortgaged && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onAction({ type: 'UNMORTGAGE_PROPERTY', tileIndex })}
                >
                  Levantar ({getUnmortgageCost(tileIndex)} CR)
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface AssetsModalProps {
  open: boolean;
  state: GameState;
  playerId: string | null;
  onClose: () => void;
  onAction: (action: GameAction) => void;
}

export function AssetsModal({ open, state, playerId, onClose, onAction }: AssetsModalProps) {
  if (!open || !playerId) return null;
  const owned = OWNABLE_TILE_INDICES.filter((idx) => state.properties[idx]?.ownerId === playerId);

  return (
    <div className="modal-backdrop">
      <button
        type="button"
        className="modal-backdrop-dismiss"
        aria-label="Cerrar diálogo"
        onClick={onClose}
      />
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="Gestión de activos">
        <div className="modal-header-simple space-between">
          <span className="row-center"><Building2 size={18} /> <h3>Mis Activos ({owned.length})</h3></span>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="modal-body">
          <div className="asset-mini-list">
            {owned.length === 0 && <p className="muted-sm">Aún no posees propiedades.</p>}
            {owned.map((idx) => {
              const tile = getTileByIndex(idx);
              const prop = state.properties[idx]!;
              const canBuild = canBuildModule(state, playerId, idx).ok;
              const canSell = canSellModule(state, playerId, idx).ok;
              return (
                <div key={idx} className="asset-row">
                  <div className="slot-left">
                    <span className="player-dot" style={{ backgroundColor: tile.color ?? '#64748b' }} />
                    <div>
                      <strong>{tile.name}</strong>
                      <span className="muted-xs">
                        {prop.mortgaged
                          ? 'Hipotecada'
                          : prop.level === 5
                            ? 'Torre'
                            : prop.level > 0
                              ? `${prop.level} Mód.`
                              : 'Solar'}
                      </span>
                    </div>
                  </div>
                  <div className="row-btns">
                    {canBuild && (
                      <button type="button" className="btn btn-primary btn-xs" onClick={() => onAction({ type: 'BUILD_MODULE', tileIndex: idx })}>
                        +Mód.
                      </button>
                    )}
                    {canSell && (
                      <button type="button" className="btn btn-secondary btn-xs" onClick={() => onAction({ type: 'SELL_MODULE', tileIndex: idx })}>
                        -Mód.
                      </button>
                    )}
                    {!prop.mortgaged && prop.level === 0 && (
                      <button type="button" className="btn btn-warning btn-xs" onClick={() => onAction({ type: 'MORTGAGE_PROPERTY', tileIndex: idx })}>
                        Hipotecar
                      </button>
                    )}
                    {prop.mortgaged && (
                      <button type="button" className="btn btn-primary btn-xs" onClick={() => onAction({ type: 'UNMORTGAGE_PROPERTY', tileIndex: idx })}>
                        Lev. ({getUnmortgageCost(idx)})
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

interface TradeModalProps {
  open: boolean;
  state: GameState;
  playerId: string | null;
  onClose: () => void;
  onAction: (action: GameAction) => void;
}

export function TradeModal({ open, state, playerId, onClose, onAction }: TradeModalProps) {
  const targets = state.playerOrder.filter((id) => id !== playerId && !state.players[id]?.isBankrupt);
  const [targetId, setTargetId] = useState<string>(targets[0] ?? '');
  const [offeredCash, setOfferedCash] = useState(0);
  const [requestedCash, setRequestedCash] = useState(0);
  const [offeredTiles, setOfferedTiles] = useState<number[]>([]);
  const [requestedTiles, setRequestedTiles] = useState<number[]>([]);

  if (!open || !playerId) return null;

  const incomingTrades = state.trades.filter(
    (t) => t.status === 'pending' && t.toPlayerId === playerId,
  );
  const activeTarget = targets.includes(targetId) ? targetId : targets[0] ?? '';

  const myTiles = OWNABLE_TILE_INDICES.filter((idx) => state.properties[idx]?.ownerId === playerId);
  const theirTiles = OWNABLE_TILE_INDICES.filter(
    (idx) => activeTarget && state.properties[idx]?.ownerId === activeTarget,
  );

  const toggle = (list: number[], setList: (v: number[]) => void, idx: number) => {
    setList(list.includes(idx) ? list.filter((x) => x !== idx) : [...list, idx]);
  };

  const handleSubmit = () => {
    if (!activeTarget) return;
    triggerHaptic('success');
    onAction({
      type: 'PROPOSE_TRADE',
      toPlayerId: activeTarget,
      offeredCash: Math.max(0, offeredCash),
      requestedCash: Math.max(0, requestedCash),
      offeredTiles,
      requestedTiles,
    });
    setOfferedCash(0);
    setRequestedCash(0);
    setOfferedTiles([]);
    setRequestedTiles([]);
    onClose();
  };

  return (
    <div className="modal-backdrop">
      <button
        type="button"
        className="modal-backdrop-dismiss"
        aria-label="Cerrar diálogo"
        onClick={onClose}
      />
      <div className="modal-card modal-wide" role="dialog" aria-modal="true" aria-label="Intercambio">
        <div className="modal-header-simple space-between">
          <span className="row-center"><ArrowRightLeft size={18} /> <h3>Intercambio comercial</h3></span>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="modal-body">
          {incomingTrades.length > 0 && (
            <div className="incoming-trades">
              <span className="label-xs">OFERTAS RECIBIDAS</span>
              {incomingTrades.map((t) => {
                const from = state.players[t.fromPlayerId]?.name ?? 'Jugador';
                return (
                  <div key={t.id} className="trade-offer-box">
                    <div>
                      <strong>{from}</strong> ofrece {t.offeredCash} CR / {t.offeredTiles.length} prop.
                      por {t.requestedCash} CR / {t.requestedTiles.length} prop.
                    </div>
                    <div className="row-btns">
                      <button
                        type="button"
                        className="btn btn-primary btn-xs"
                        onClick={() => onAction({ type: 'RESPOND_TRADE', tradeId: t.id, accept: true })}
                      >
                        <Check size={12} /> Aceptar
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-xs"
                        onClick={() => onAction({ type: 'RESPOND_TRADE', tradeId: t.id, accept: false })}
                      >
                        Rechazar
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="form-group">
            <label htmlFor="trade-target" className="label-xs">Jugador destinatario</label>
            <select
              id="trade-target"
              className="select"
              value={activeTarget}
              onChange={(e) => {
                setTargetId(e.target.value);
                setRequestedTiles([]);
              }}
            >
              {targets.map((id) => (
                <option key={id} value={id}>
                  {state.players[id]?.name} ({state.players[id]?.balance} CR)
                </option>
              ))}
            </select>
          </div>

          <div className="trade-columns">
            <div className="trade-col">
              <span className="label-xs">TÚ OFRECES</span>
              <input
                type="number"
                className="input"
                min={0}
                value={offeredCash}
                onChange={(e) => setOfferedCash(Number(e.target.value) || 0)}
                placeholder="CR ofrecidos"
              />
              <div className="tile-chips">
                {myTiles.map((idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`tile-chip ${offeredTiles.includes(idx) ? 'selected' : ''}`}
                    onClick={() => toggle(offeredTiles, setOfferedTiles, idx)}
                  >
                    {getTileByIndex(idx).shortName}
                  </button>
                ))}
              </div>
            </div>
            <div className="trade-col">
              <span className="label-xs">TÚ PIDES</span>
              <input
                type="number"
                className="input"
                min={0}
                value={requestedCash}
                onChange={(e) => setRequestedCash(Number(e.target.value) || 0)}
                placeholder="CR solicitados"
              />
              <div className="tile-chips">
                {theirTiles.map((idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`tile-chip ${requestedTiles.includes(idx) ? 'selected' : ''}`}
                    onClick={() => toggle(requestedTiles, setRequestedTiles, idx)}
                  >
                    {getTileByIndex(idx).shortName}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary w-full"
            disabled={!activeTarget}
            onClick={handleSubmit}
          >
            Enviar oferta
          </button>
        </div>
      </div>
    </div>
  );
}

interface GameOverModalProps {
  state: GameState;
  onPlayAgain: () => void;
  onWatchReplay?: () => void;
  replayLoading?: boolean;
}

export function GameOverModal({
  state,
  onPlayAgain,
  onWatchReplay,
  replayLoading,
}: GameOverModalProps) {
  if (state.phase !== 'game_over') return null;

  const standings = [...state.playerOrder]
    .map((id) => ({
      player: state.players[id]!,
      netWorth: calculateNetWorth(state, id),
    }))
    .filter((entry) => Boolean(entry.player))
    .sort((a, b) => {
      if (a.player.id === state.winnerId) return -1;
      if (b.player.id === state.winnerId) return 1;
      if (a.player.isBankrupt !== b.player.isBankrupt) {
        return a.player.isBankrupt ? 1 : -1;
      }
      return b.netWorth - a.netWorth;
    });

  return (
    <div className="modal-backdrop">
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="Partida finalizada">
        <div className="gameover-banner">
          <Trophy size={32} />
          <h2>Partida finalizada</h2>
          <p>
            {state.winReason === 'max_rounds'
              ? 'Límite de rondas alcanzado'
              : 'Último participante solvente'}
          </p>
        </div>
        <div className="modal-body">
          <div className="standings-list">
            {standings.map((entry, idx) => (
              <div key={entry.player.id} className={`standing-row ${idx === 0 ? 'winner' : ''}`}>
                <div className="slot-left">
                  <span className="rank-num">#{idx + 1}</span>
                  <span className="player-dot" style={{ backgroundColor: entry.player.color }} />
                  <strong>{entry.player.name}</strong>
                </div>
                <span className="networth-total">{entry.netWorth.toLocaleString('es-ES')} CR</span>
              </div>
            ))}
          </div>
          {onWatchReplay && (
            <button
              type="button"
              className="btn btn-secondary w-full"
              disabled={replayLoading}
              onClick={onWatchReplay}
            >
              <Film size={16} />
              {replayLoading ? 'Cargando replay…' : 'Ver Replay'}
            </button>
          )}
          <button type="button" className="btn btn-primary w-full" onClick={onPlayAgain}>
            <RotateCcw size={16} />
            Jugar de nuevo
          </button>
        </div>
      </div>
    </div>
  );
}
