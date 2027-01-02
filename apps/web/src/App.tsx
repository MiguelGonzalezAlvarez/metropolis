import { useEffect, useState, useMemo } from 'react';
import type { GameAction, MatchReplayData } from '@metropolis/shared';
import {
  gameClient,
  loadStoredSession,
  type GameClientSnapshot,
} from './services/gameClient';
import { BoardCanvas } from './components/BoardCanvas';
import { Lobby } from './components/Lobby';
import { Hud } from './components/Hud';
import { ReplayViewer } from './components/ReplayViewer';
import {
  AssetsModal,
  AuctionModal,
  DebtModal,
  GameOverModal,
  PurchaseModal,
  TileInspector,
  TradeModal,
} from './components/Modals';

export function App() {
  const [snap, setSnap] = useState<GameClientSnapshot>(() => gameClient.getSnapshot());
  const [selectedTile, setSelectedTile] = useState<number | null>(null);
  const [tradeOpen, setTradeOpen] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const [activeReplay, setActiveReplay] = useState<MatchReplayData | null>(null);
  const [replayLoading, setReplayLoading] = useState(false);
  const [replayError, setReplayError] = useState<string | null>(null);

  const storedSession = useMemo(() => loadStoredSession(), [snap.state]);

  useEffect(() => {
    const unsubscribe = gameClient.subscribe(setSnap);
    return () => {
      unsubscribe();
    };
  }, []);

  // Keyboard Escape closes secondary overlays cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedTile(null);
        setTradeOpen(false);
        setAssetsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    setReplayError(null);
  }, [snap.state?.roomId, snap.state?.phase]);

  const handleAction = (action: GameAction) => {
    void gameClient.sendAction(action);
  };

  const openReplayFromLobby = async (matchId: string): Promise<void> => {
    setReplayLoading(true);
    try {
      const data = await gameClient.fetchMatchReplay(matchId);
      setActiveReplay(data);
    } finally {
      setReplayLoading(false);
    }
  };

  const openReplayFromGameOver = async (matchId: string): Promise<void> => {
    setReplayLoading(true);
    setReplayError(null);
    try {
      const data = await gameClient.fetchMatchReplay(matchId);
      setActiveReplay(data);
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : 'No se pudo cargar el replay.');
    } finally {
      setReplayLoading(false);
    }
  };

  if (activeReplay) {
    return (
      <ReplayViewer
        replayData={activeReplay}
        onClose={() => setActiveReplay(null)}
      />
    );
  }

  if (!snap.state || snap.state.phase === 'lobby') {
    return (
      <Lobby
        state={snap.state}
        playerId={snap.playerId}
        hostPlayerId={snap.hostPlayerId}
        roomCode={snap.roomCode}
        connecting={snap.connecting}
        matchmaking={snap.matchmaking}
        error={snap.error}
        storedSession={storedSession}
        onCreateRoom={(params) => void gameClient.createRoom(params)}
        onJoinRoom={(code, name) => void gameClient.joinRoom(code, name)}
        onJoinMatchmaking={(name, targetPlayers) =>
          void gameClient.joinMatchmaking(name, targetPlayers)
        }
        onLeaveMatchmaking={() => void gameClient.leaveMatchmaking()}
        onFetchLeaderboard={() => gameClient.fetchLeaderboard()}
        onFetchRecentMatches={() => gameClient.fetchRecentMatches()}
        onOpenReplay={openReplayFromLobby}
        onStartOffline={(params, bots) => gameClient.startOfflineDemo(params, bots)}
        onReconnect={() => void gameClient.reconnectStored()}
        onAddBot={() => void gameClient.addBot()}
        onKickPlayer={(id) => void gameClient.kickPlayer(id)}
        onStartGame={() => void gameClient.startGame()}
        onLeaveRoom={() => gameClient.leaveRoom()}
        onClearError={() => gameClient.clearError()}
      />
    );
  }

  return (
    <main className="game-layout">
      <section className="board-stage">
        <BoardCanvas
          state={snap.state}
          selectedTileIndex={selectedTile}
          onSelectTile={setSelectedTile}
        />
      </section>

      <Hud
        state={snap.state}
        playerId={snap.playerId}
        mode={snap.mode}
        connected={snap.connected}
        remainingMs={snap.remainingMs}
        emotes={snap.emotes}
        onAction={handleAction}
        onOpenTrade={() => setTradeOpen(true)}
        onOpenAssets={() => setAssetsOpen(true)}
        onLeave={() => {
          setSelectedTile(null);
          setTradeOpen(false);
          setAssetsOpen(false);
          setReplayError(null);
          gameClient.leaveRoom();
        }}
      />

      {(snap.error || replayError) && (
        <div
          className="toast-error"
          role="alert"
          onClick={() => {
            gameClient.clearError();
            setReplayError(null);
          }}
        >
          {snap.error ?? replayError}
        </div>
      )}

      {snap.playerId && (
        <>
          <PurchaseModal
            state={snap.state}
            playerId={snap.playerId}
            onAction={handleAction}
          />
          <AuctionModal
            state={snap.state}
            playerId={snap.playerId}
            remainingMs={snap.remainingMs}
            onAction={handleAction}
          />
          <DebtModal
            state={snap.state}
            playerId={snap.playerId}
            onAction={handleAction}
          />
        </>
      )}

      <TileInspector
        state={snap.state}
        tileIndex={selectedTile}
        playerId={snap.playerId}
        onClose={() => setSelectedTile(null)}
        onAction={handleAction}
      />

      <AssetsModal
        open={assetsOpen}
        state={snap.state}
        playerId={snap.playerId}
        onClose={() => setAssetsOpen(false)}
        onAction={handleAction}
      />

      <TradeModal
        open={tradeOpen}
        state={snap.state}
        playerId={snap.playerId}
        onClose={() => setTradeOpen(false)}
        onAction={handleAction}
      />

      <GameOverModal
        state={snap.state}
        replayLoading={replayLoading}
        onWatchReplay={
          snap.mode === 'online'
            ? () => {
                const matchId = snap.state?.roomId;
                if (matchId) {
                  void openReplayFromGameOver(matchId);
                }
              }
            : undefined
        }
        onPlayAgain={() => {
          setSelectedTile(null);
          setTradeOpen(false);
          setAssetsOpen(false);
          setReplayError(null);
          gameClient.leaveRoom();
        }}
      />
    </main>
  );
}
export default App;
