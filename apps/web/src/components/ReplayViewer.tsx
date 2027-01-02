import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Film,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Trophy,
} from 'lucide-react';
import type { MatchReplayData } from '@metropolis/shared';
import { calculateNetWorth } from '@metropolis/engine';
import { BoardCanvas } from './BoardCanvas';
import { TileInspector } from './Modals';
import {
  advancePlaybackIndex,
  clampReplayIndex,
  formatReplayStepLabel,
  stepReplayIndex,
} from '../utils/replayControls';
import { triggerHaptic } from '../utils/haptics';

interface ReplayViewerProps {
  replayData: MatchReplayData;
  onClose: () => void;
}

export function ReplayViewer({ replayData, onClose }: ReplayViewerProps) {
  const frames = replayData.frames;
  const totalFrames = frames.length;
  const [stepIndex, setStepIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState<1000 | 500>(1000);
  const [selectedTile, setSelectedTile] = useState<number | null>(null);

  const safeIndex = clampReplayIndex(stepIndex, totalFrames);
  const currentFrame = frames[safeIndex];

  useEffect(() => {
    setStepIndex(0);
    setPlaying(false);
    setSelectedTile(null);
  }, [replayData.matchId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedTile(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!playing || totalFrames <= 1) return;
    const timer = window.setInterval(() => {
      setStepIndex((prev) => advancePlaybackIndex(prev, totalFrames).nextIndex);
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [playing, speedMs, totalFrames]);

  useEffect(() => {
    if (playing && safeIndex >= totalFrames - 1) {
      setPlaying(false);
    }
  }, [playing, safeIndex, totalFrames]);

  if (!currentFrame) {
    return (
      <div className="lobby-shell">
        <div className="lobby-card">
          <p className="muted-sm">No hay fotogramas disponibles para este replay.</p>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Volver
          </button>
        </div>
      </div>
    );
  }

  const state = currentFrame.state;
  const activeId = state.playerOrder[state.activePlayerIndex];
  const winnerName = replayData.winnerId ? state.players[replayData.winnerId]?.name : null;

  return (
    <main className="game-layout">
      <section className="board-stage">
        <BoardCanvas
          state={state}
          selectedTileIndex={selectedTile}
          onSelectTile={setSelectedTile}
        />
      </section>

      <aside className="hud-panel" aria-label="Visor de Replay">
        <div className="hud-topbar">
          <div className="hud-conn">
            <span className="pill pill-replay">
              <Film size={12} /> REPLAY · {replayData.roomCode}
            </span>
            <span className="turn-indicator">
              {formatReplayStepLabel(safeIndex, totalFrames, state.round)}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setPlaying(false);
              onClose();
            }}
          >
            <ArrowLeft size={15} />
            Salir
          </button>
        </div>

        {/* Playback Controls */}
        <div className="replay-controls-card">
          <div className="replay-controls-row">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-label="Ir al inicio"
              disabled={safeIndex === 0}
              onClick={() => {
                triggerHaptic('tap');
                setPlaying(false);
                setStepIndex(0);
              }}
            >
              <RotateCcw size={14} />
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-label="Paso anterior"
              disabled={safeIndex === 0}
              onClick={() => {
                triggerHaptic('tap');
                setPlaying(false);
                setStepIndex((prev) => stepReplayIndex(prev, -1, totalFrames));
              }}
            >
              <SkipBack size={14} />
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm grow"
              disabled={totalFrames <= 1}
              onClick={() => {
                triggerHaptic('tap');
                if (safeIndex >= totalFrames - 1 && !playing) {
                  setStepIndex(0);
                  setPlaying(true);
                  return;
                }
                setPlaying((v) => !v);
              }}
            >
              {playing ? <Pause size={15} /> : <Play size={15} />}
              {playing ? 'Pausar' : safeIndex >= totalFrames - 1 ? 'Repetir' : 'Reproducir'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-label="Paso siguiente"
              disabled={safeIndex >= totalFrames - 1}
              onClick={() => {
                triggerHaptic('tap');
                setPlaying(false);
                setStepIndex((prev) => stepReplayIndex(prev, 1, totalFrames));
              }}
            >
              <SkipForward size={14} />
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-label="Cambiar velocidad de reproducción"
              onClick={() => setSpeedMs((prev) => (prev === 1000 ? 500 : 1000))}
            >
              {speedMs === 1000 ? '1x' : '2x'}
            </button>
          </div>

          <input
            type="range"
            className="replay-scrubber"
            min={0}
            max={Math.max(0, totalFrames - 1)}
            value={safeIndex}
            aria-label="Línea de tiempo del replay"
            onChange={(e) => {
              setPlaying(false);
              setStepIndex(clampReplayIndex(Number(e.target.value), totalFrames));
            }}
          />
        </div>

        {/* Player Standings at current step */}
        <div className="players-grid">
          {state.playerOrder.map((id) => {
            const p = state.players[id];
            if (!p) return null;
            const isActive = id === activeId && state.phase !== 'game_over';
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
                    <span className="player-name">{p.name}</span>
                  </div>
                  <div className="player-badges">
                    {p.isBot && <span className="badge badge-bot">BOT</span>}
                    {state.phase === 'game_over' && state.winnerId === id && (
                      <span className="badge badge-host">
                        <Trophy size={10} /> GANADOR
                      </span>
                    )}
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

        {/* Step Event Log */}
        <div className="events-box">
          <div className="events-title">
            {safeIndex === 0 ? 'Inicio de partida' : `Eventos del paso #${safeIndex}`}
            {state.phase === 'game_over' && winnerName ? ` · Ganó ${winnerName}` : ''}
          </div>
          {currentFrame.events.length === 0 ? (
            <div className="event-item muted">Sin eventos emitidos en este paso.</div>
          ) : (
            currentFrame.events.map((ev) => (
              <div key={ev.id} className="event-item">
                {ev.message}
              </div>
            ))
          )}
        </div>
      </aside>

      <TileInspector
        state={state}
        tileIndex={selectedTile}
        playerId={null}
        onClose={() => setSelectedTile(null)}
        onAction={() => {}}
      />
    </main>
  );
}
