import { useState } from 'react';
import {
  Bot,
  Copy,
  Check,
  Film,
  Globe,
  Play,
  Plus,
  RefreshCw,
  Trophy,
  Users,
  X,
  Wifi,
  Sparkles,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import {
  ASYNC_TURN_TIMEOUT_MS,
  type GameState,
  type LeaderboardEntry,
  type MatchmakingQueueStatus,
  type RecentMatchSummary,
} from '@metropolis/shared';
import type { CreateRoomParams, StoredSession } from '../services/gameClient';
import { triggerHaptic } from '../utils/haptics';

interface LobbyProps {
  state: GameState | null;
  playerId: string | null;
  hostPlayerId: string | null;
  roomCode: string | null;
  connecting: boolean;
  matchmaking: MatchmakingQueueStatus | null;
  error: string | null;
  storedSession: StoredSession | null;
  onCreateRoom: (params: CreateRoomParams) => void;
  onJoinRoom: (roomCode: string, playerName: string) => void;
  onJoinMatchmaking: (playerName: string, targetPlayers: number) => void;
  onLeaveMatchmaking: () => void;
  onFetchLeaderboard: () => Promise<LeaderboardEntry[]>;
  onFetchRecentMatches: () => Promise<RecentMatchSummary[]>;
  onOpenReplay: (matchId: string) => Promise<void>;
  onStartOffline: (params: CreateRoomParams, botCount: number) => void;
  onReconnect: () => void;
  onAddBot: () => void;
  onKickPlayer: (targetId: string) => void;
  onStartGame: () => void;
  onLeaveRoom: () => void;
  onClearError: () => void;
}

export function Lobby({
  state,
  playerId,
  hostPlayerId,
  roomCode,
  connecting,
  matchmaking,
  error,
  storedSession,
  onCreateRoom,
  onJoinRoom,
  onJoinMatchmaking,
  onLeaveMatchmaking,
  onFetchLeaderboard,
  onFetchRecentMatches,
  onOpenReplay,
  onStartOffline,
  onReconnect,
  onAddBot,
  onKickPlayer,
  onStartGame,
  onLeaveRoom,
  onClearError,
}: LobbyProps) {
  const [playerName, setPlayerName] = useState(storedSession?.playerName ?? 'Arquitecto');
  const [joinCode, setJoinCode] = useState('');
  const [fastMode, setFastMode] = useState(false);
  const [asyncMode, setAsyncMode] = useState(false);
  const [maxPlayers, setMaxPlayers] = useState(4);
  const [maxRounds, setMaxRounds] = useState<string>('25');
  const [inflationEnabled, setInflationEnabled] = useState(true);
  const [globalEventsEvery, setGlobalEventsEvery] = useState<string>('off');
  const [tournamentMode, setTournamentMode] = useState(false);
  const [offlineBots, setOfflineBots] = useState(3);
  const [publicPlayers, setPublicPlayers] = useState(2);
  const [copied, setCopied] = useState(false);
  const [showGoogleNotice, setShowGoogleNotice] = useState(false);
  const [rankingOpen, setRankingOpen] = useState(false);
  const [rankingLoading, setRankingLoading] = useState(false);
  const [rankingError, setRankingError] = useState<string | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [replaysOpen, setReplaysOpen] = useState(false);
  const [replaysLoading, setReplaysLoading] = useState(false);
  const [replaysError, setReplaysError] = useState<string | null>(null);
  const [recentMatches, setRecentMatches] = useState<RecentMatchSummary[]>([]);
  const [openingMatchId, setOpeningMatchId] = useState<string | null>(null);

  const loadRanking = async () => {
    setRankingLoading(true);
    setRankingError(null);
    try {
      const entries = await onFetchLeaderboard();
      setLeaderboard(entries);
    } catch (err) {
      setRankingError(
        err instanceof Error ? err.message : 'No se pudo cargar el ranking ELO.',
      );
    } finally {
      setRankingLoading(false);
    }
  };

  const toggleRanking = () => {
    const next = !rankingOpen;
    setRankingOpen(next);
    if (next) {
      setReplaysOpen(false);
      void loadRanking();
    }
  };

  const loadRecentMatches = async () => {
    setReplaysLoading(true);
    setReplaysError(null);
    try {
      const matches = await onFetchRecentMatches();
      setRecentMatches(matches);
    } catch (err) {
      setReplaysError(
        err instanceof Error ? err.message : 'No se pudieron cargar las partidas recientes.',
      );
    } finally {
      setReplaysLoading(false);
    }
  };

  const toggleReplays = () => {
    const next = !replaysOpen;
    setReplaysOpen(next);
    if (next) {
      setRankingOpen(false);
      void loadRecentMatches();
    }
  };

  const handleOpenReplay = async (matchId: string) => {
    setOpeningMatchId(matchId);
    setReplaysError(null);
    try {
      await onOpenReplay(matchId);
    } catch (err) {
      setReplaysError(
        err instanceof Error ? err.message : 'No se pudo abrir el replay.',
      );
    } finally {
      setOpeningMatchId(null);
    }
  };

  const buildParams = (): CreateRoomParams => ({
    playerName: playerName.trim() || 'Jugador',
    fastMode,
    asyncMode,
    maxPlayers,
    maxRounds: maxRounds === 'none' ? null : Number(maxRounds) || 25,
    inflationEnabled,
    globalEventsEveryRounds:
      globalEventsEvery === 'off' ? null : Number(globalEventsEvery) || 4,
    tournamentMode,
  });

  const handleCopyCode = async () => {
    if (!roomCode) return;
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      triggerHaptic('success');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored
    }
  };

  // Waiting room view
  if (state && state.phase === 'lobby' && roomCode) {
    const isHost = hostPlayerId === playerId;
    const canStart = state.playerOrder.length >= 2;
    const canAddBot = state.playerOrder.length < state.config.maxPlayers;

    return (
      <div className="lobby-shell">
        <div className="lobby-card">
          <div className="lobby-header">
            <div>
              <span className="eyebrow">SALA PRIVADA</span>
              <h1 className="brand-title">METRÓPOLIS</h1>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onLeaveRoom}>
              <LogOut size={16} />
              Salir
            </button>
          </div>

          <div className="room-code-banner">
            <div>
              <span className="label-xs">CÓDIGO DE SALA</span>
              <div className="room-code-value">{roomCode}</div>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyCode}>
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>

          <div className="room-meta-chips">
            <span className="chip">{state.config.fastMode ? 'Modo Rápido' : 'Estándar'}</span>
            <span className="chip">
              {state.config.maxRounds ? `${state.config.maxRounds} rondas` : 'Sin límite'}
            </span>
            <span className="chip">
              {state.config.inflationEveryRounds ? 'Inflación activa' : 'Sin inflación'}
            </span>
            {Boolean(state.config.globalEventsEveryRounds) && (
              <span className="chip">
                Eventos c/{state.config.globalEventsEveryRounds}r
              </span>
            )}
            {state.config.tournamentMode && (
              <span className="chip chip-tournament">
                Modo Torneo (elim. c/{state.config.tournamentEliminationEveryRounds ?? 5}r)
              </span>
            )}
            {(state.config.asyncMode || state.config.turnTimeoutMs >= ASYNC_TURN_TIMEOUT_MS) && (
              <span className="chip chip-async">Asíncrono (24h/turno)</span>
            )}
          </div>

          <div className="slots-list">
            <div className="slots-header">
              <Users size={16} />
              <span>
                Jugadores ({state.playerOrder.length}/{state.config.maxPlayers})
              </span>
            </div>
            {state.playerOrder.map((id) => {
              const p = state.players[id];
              if (!p) return null;
              return (
                <div key={id} className="slot-row">
                  <div className="slot-left">
                    <span className="player-dot" style={{ backgroundColor: p.color }} />
                    <span className="slot-name">{p.name}</span>
                    {p.isBot && (
                      <span className="badge badge-bot">
                        <Bot size={12} /> BOT
                      </span>
                    )}
                    {id === hostPlayerId && <span className="badge badge-host">HOST</span>}
                  </div>
                  {isHost && id !== playerId && (
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={`Quitar a ${p.name}`}
                      onClick={() => onKickPlayer(id)}
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {error && (
            <div className="alert-error" role="alert">
              <span>{error}</span>
              <button type="button" className="btn-icon" onClick={onClearError}>
                <X size={14} />
              </button>
            </div>
          )}

          <div className="lobby-actions">
            {isHost && canAddBot && (
              <button type="button" className="btn btn-secondary" onClick={onAddBot}>
                <Plus size={16} />
                Añadir Bot IA
              </button>
            )}
            {isHost ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!canStart}
                onClick={() => {
                  triggerHaptic('success');
                  onStartGame();
                }}
              >
                <Play size={16} />
                Iniciar Partida
              </button>
            ) : (
              <div className="waiting-hint">Esperando a que el anfitrión inicie la partida…</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Landing view
  return (
    <div className="lobby-shell">
      <div className="lobby-card lobby-landing">
        <div className="lobby-header">
          <div className="brand-hero">
            <img src="/icon.svg" alt="Metrópolis" className="brand-logo" width={48} height={48} />
            <div>
              <h1 className="brand-title">METRÓPOLIS</h1>
              <p className="brand-subtitle">Estrategia urbana y economía cívica · 32 casillas</p>
            </div>
          </div>
          <div className="lobby-header-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-expanded={replaysOpen}
              onClick={() => {
                triggerHaptic('tap');
                toggleReplays();
              }}
            >
              <Film size={15} />
              Replays
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-expanded={rankingOpen}
              onClick={() => {
                triggerHaptic('tap');
                toggleRanking();
              }}
            >
              <Trophy size={15} />
              Ranking
            </button>
          </div>
        </div>

        {replaysOpen && (
          <div className="section-card ranking-card" aria-label="Partidas recientes">
            <div className="lobby-header">
              <div className="section-head">
                <Film size={16} className="accent-sky" />
                <span>Partidas Recientes (Replays)</span>
              </div>
              <div className="row-btns">
                <button
                  type="button"
                  className="btn-icon"
                  aria-label="Actualizar partidas"
                  disabled={replaysLoading}
                  onClick={() => void loadRecentMatches()}
                >
                  <RefreshCw size={14} />
                </button>
                <button
                  type="button"
                  className="btn-icon"
                  aria-label="Cerrar replays"
                  onClick={() => setReplaysOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            {replaysLoading && <p className="muted-sm">Cargando historial…</p>}
            {replaysError && <p className="muted-sm">{replaysError}</p>}
            {!replaysLoading && !replaysError && recentMatches.length === 0 && (
              <p className="muted-sm">
                Todavía no hay partidas finalizadas en el servidor.
              </p>
            )}
            {!replaysLoading && !replaysError && recentMatches.length > 0 && (
              <div className="ranking-list">
                {recentMatches.map((m) => {
                  const winner = m.players.find((p) => p.playerId === m.winnerId);
                  return (
                    <div key={m.matchId} className="ranking-row">
                      <div className="replay-match-meta">
                        <strong className="slot-name">Sala {m.roomCode}</strong>
                        <span className="muted-xs">
                          {winner ? `Ganó ${winner.displayName}` : 'Finalizada'} · {m.rounds}r · {m.turns}t
                        </span>
                      </div>
                      {m.hasReplay ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-xs"
                          disabled={openingMatchId === m.matchId}
                          onClick={() => void handleOpenReplay(m.matchId)}
                        >
                          <Play size={12} />
                          {openingMatchId === m.matchId ? 'Cargando…' : 'Ver Replay'}
                        </button>
                      ) : (
                        <span className="muted-xs">Sin log</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {rankingOpen && (
          <div className="section-card ranking-card" aria-label="Ranking ELO">
            <div className="lobby-header">
              <div className="section-head">
                <Trophy size={16} className="accent-sky" />
                <span>Ranking ELO (Partidas Públicas)</span>
              </div>
              <div className="row-btns">
                <button
                  type="button"
                  className="btn-icon"
                  aria-label="Actualizar ranking"
                  disabled={rankingLoading}
                  onClick={() => void loadRanking()}
                >
                  <RefreshCw size={14} />
                </button>
                <button
                  type="button"
                  className="btn-icon"
                  aria-label="Cerrar ranking"
                  onClick={() => setRankingOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            {rankingLoading && <p className="muted-sm">Cargando clasificación…</p>}
            {rankingError && <p className="muted-sm">{rankingError}</p>}
            {!rankingLoading && !rankingError && leaderboard.length === 0 && (
              <p className="muted-sm">
                Todavía no hay partidas públicas registradas. ¡Sé el primero en competir!
              </p>
            )}
            {!rankingLoading && !rankingError && leaderboard.length > 0 && (
              <div className="ranking-list">
                {leaderboard.map((entry, idx) => (
                  <div key={entry.playerKey} className={`ranking-row ${idx === 0 ? 'top-rank' : ''}`}>
                    <div className="slot-left">
                      <span className="rank-num">#{idx + 1}</span>
                      <span className="slot-name">{entry.displayName}</span>
                    </div>
                    <div className="ranking-stats">
                      <span className="ranking-elo">{entry.elo} ELO</span>
                      <span className="muted-xs">
                        {entry.wins}V / {entry.matchesPlayed}P
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {storedSession && (
          <div className="reconnect-banner">
            <div>
              <strong>Partida activa detectada</strong>
              <span className="muted-xs">Sala {storedSession.roomCode} · {storedSession.playerName}</span>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={onReconnect}>
              <Wifi size={14} />
              Reconectar
            </button>
          </div>
        )}

        <div className="form-group">
          <label htmlFor="player-name" className="field-label">
            Tu nombre de jugador
          </label>
          <input
            id="player-name"
            type="text"
            className="input"
            maxLength={20}
            value={playerName}
            onChange={(e) => setPlayerName(e.target.value)}
            placeholder="Ej. Elena, Marcos…"
          />
        </div>

        <button
          type="button"
          className="btn btn-google"
          onClick={() => setShowGoogleNotice((v) => !v)}
        >
          <ShieldCheck size={16} />
          Continuar con Google (Fase 2 · Invitado activo)
        </button>
        {showGoogleNotice && (
          <div className="info-note">
            El inicio de sesión federado con Google se activará en Fase 2. Por ahora juegas en modo
            invitado con recuperación automática de sesión durante 120 s.
          </div>
        )}

        {error && (
          <div className="alert-error" role="alert">
            <span>{error}</span>
            <button type="button" className="btn-icon" onClick={onClearError}>
              <X size={14} />
            </button>
          </div>
        )}

        {/* Instant offline demo section */}
        <div className="section-card offline-highlight">
          <div className="section-head">
            <Sparkles size={16} className="accent-sky" />
            <span>Partida rápida sin servidor</span>
          </div>
          <div className="inline-controls">
            <label htmlFor="offline-bots" className="label-xs">
              Bots IA:
            </label>
            <select
              id="offline-bots"
              className="select-sm"
              value={offlineBots}
              onChange={(e) => setOfflineBots(Number(e.target.value))}
            >
              <option value={1}>1 bot</option>
              <option value={2}>2 bots</option>
              <option value={3}>3 bots</option>
              <option value={4}>4 bots</option>
              <option value={5}>5 bots</option>
            </select>
            <button
              type="button"
              className="btn btn-primary grow"
              onClick={() => {
                triggerHaptic('success');
                onStartOffline(buildParams(), offlineBots);
              }}
            >
              <Play size={16} />
              Jugar Offline vs Bots
            </button>
          </div>
        </div>

        {/* Public matchmaking + Private room */}
        <div className="section-card">
          <div className="section-head">
            <Wifi size={16} className="accent-emerald" />
            <span>Multijugador en línea</span>
          </div>

          <div className="matchmaking-box">
            <div className="matchmaking-head">
              <span className="row-center">
                <Globe size={15} className="accent-sky" />
                <strong>Matchmaking público (ELO · Modo Rápido)</strong>
              </span>
            </div>
            {matchmaking?.queued ? (
              <div className="matchmaking-queued">
                <div>
                  <strong>Buscando rivales…</strong>
                  <span className="muted-xs">
                    En cola ({matchmaking.queueSize}/{matchmaking.targetPlayers} jugadores · Posición #{matchmaking.position})
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-warning btn-sm"
                  onClick={() => {
                    triggerHaptic('tap');
                    onLeaveMatchmaking();
                  }}
                >
                  Cancelar
                </button>
              </div>
            ) : (
              <div className="inline-controls">
                <label htmlFor="public-players" className="label-xs">
                  Sala:
                </label>
                <select
                  id="public-players"
                  className="select-sm"
                  value={publicPlayers}
                  onChange={(e) => setPublicPlayers(Number(e.target.value))}
                >
                  <option value={2}>2 jug.</option>
                  <option value={3}>3 jug.</option>
                  <option value={4}>4 jug.</option>
                </select>
                <button
                  type="button"
                  className="btn btn-primary grow"
                  disabled={connecting}
                  onClick={() => {
                    triggerHaptic('tap');
                    onJoinMatchmaking(playerName, publicPlayers);
                  }}
                >
                  <Globe size={15} />
                  {connecting ? 'Conectando…' : 'Buscar Partida Pública'}
                </button>
              </div>
            )}
          </div>

          <div className="divider-row">o configura una sala privada</div>

          <div className="config-grid">
            <div className="form-group">
              <label htmlFor="game-mode" className="label-xs">
                Ritmo
              </label>
              <select
                id="game-mode"
                className="select"
                value={fastMode ? 'fast' : 'standard'}
                onChange={(e) => setFastMode(e.target.value === 'fast')}
              >
                <option value="standard">Estándar</option>
                <option value="fast">Rápido</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="max-players" className="label-xs">
                Capacidad
              </label>
              <select
                id="max-players"
                className="select"
                value={maxPlayers}
                onChange={(e) => setMaxPlayers(Number(e.target.value))}
              >
                <option value={2}>2 jugadores</option>
                <option value={3}>3 jugadores</option>
                <option value={4}>4 jugadores</option>
                <option value={5}>5 jugadores</option>
                <option value={6}>6 jugadores</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="max-rounds" className="label-xs">
                Rondas máx.
              </label>
              <select
                id="max-rounds"
                className="select"
                value={maxRounds}
                onChange={(e) => setMaxRounds(e.target.value)}
              >
                <option value="15">15</option>
                <option value="20">20</option>
                <option value="25">25</option>
                <option value="40">40</option>
                <option value="none">Ilimitadas</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="global-events" className="label-xs">
                Eventos globales
              </label>
              <select
                id="global-events"
                className="select"
                value={globalEventsEvery}
                onChange={(e) => setGlobalEventsEvery(e.target.value)}
              >
                <option value="off">Desactivados</option>
                <option value="3">Cada 3 rondas</option>
                <option value="4">Cada 4 rondas</option>
                <option value="5">Cada 5 rondas</option>
              </select>
            </div>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={inflationEnabled}
              onChange={(e) => setInflationEnabled(e.target.checked)}
            />
            <span>Inflación progresiva en alquileres</span>
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={tournamentMode}
              onChange={(e) => {
                const checked = e.target.checked;
                setTournamentMode(checked);
                if (checked && globalEventsEvery === 'off') {
                  setGlobalEventsEvery('4');
                }
              }}
            />
            <span>Modo Torneo (eliminación cada 5 rondas)</span>
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={asyncMode}
              onChange={(e) => setAsyncMode(e.target.checked)}
            />
            <span>Modo Asíncrono (turnos de 24h)</span>
          </label>

          <button
            type="button"
            className="btn btn-secondary w-full"
            disabled={connecting}
            onClick={() => {
              triggerHaptic('tap');
              onCreateRoom(buildParams());
            }}
          >
            {connecting ? 'Conectando…' : 'Crear sala privada'}
          </button>

          <div className="divider-row">o únete con código</div>

          <div className="join-row">
            <input
              type="text"
              className="input input-code"
              maxLength={6}
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="ABC123"
              aria-label="Código de sala de 6 caracteres"
            />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={connecting || joinCode.trim().length < 4}
              onClick={() => {
                triggerHaptic('tap');
                onJoinRoom(joinCode, playerName);
              }}
            >
              Unirse
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
