import { useEffect, useRef, useCallback } from 'react';
import {
  BOARD_TILES,
  getTileByIndex,
  type GamePhase,
  type GameState,
  type TileDefinition,
} from '@metropolis/shared';

interface BoardCanvasProps {
  state: GameState;
  selectedTileIndex: number | null;
  onSelectTile: (tileIndex: number) => void;
}

interface TileRect {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  side: 'bottom' | 'left' | 'top' | 'right' | 'corner';
}

const PHASE_LABELS: Record<GamePhase, string> = {
  lobby: 'SALA DE ESPERA',
  awaiting_roll: 'LANZAR DADOS',
  awaiting_purchase: 'DECISIÓN DE COMPRA',
  auction: 'SUBASTA EN VIVO',
  resolving_debt: 'LIQUIDACIÓN DE DEUDA',
  free_action: 'GESTIÓN / TURNO',
  game_over: 'PARTIDA FINALIZADA',
};

function computeTileRects(boardSize: number): TileRect[] {
  const unit = boardSize / 9.4;
  const corner = unit * 1.2;
  const rects: TileRect[] = new Array(32);

  // Corner 0: Bottom-right (Punto Cero)
  rects[0] = { index: 0, x: boardSize - corner, y: boardSize - corner, w: corner, h: corner, side: 'corner' };
  // Bottom edge: 1..7 (right to left)
  for (let i = 1; i <= 7; i++) {
    rects[i] = {
      index: i,
      x: boardSize - corner - i * unit,
      y: boardSize - corner,
      w: unit,
      h: corner,
      side: 'bottom',
    };
  }
  // Corner 8: Bottom-left (Auditoría Fiscal)
  rects[8] = { index: 8, x: 0, y: boardSize - corner, w: corner, h: corner, side: 'corner' };
  // Left edge: 9..15 (bottom to top)
  for (let i = 9; i <= 15; i++) {
    const step = i - 8;
    rects[i] = {
      index: i,
      x: 0,
      y: boardSize - corner - step * unit,
      w: corner,
      h: unit,
      side: 'left',
    };
  }
  // Corner 16: Top-left (Plaza Cívica)
  rects[16] = { index: 16, x: 0, y: 0, w: corner, h: corner, side: 'corner' };
  // Top edge: 17..23 (left to right)
  for (let i = 17; i <= 23; i++) {
    const step = i - 16;
    rects[i] = {
      index: i,
      x: corner + (step - 1) * unit,
      y: 0,
      w: unit,
      h: corner,
      side: 'top',
    };
  }
  // Corner 24: Top-right (Citación Fiscal)
  rects[24] = { index: 24, x: boardSize - corner, y: 0, w: corner, h: corner, side: 'corner' };
  // Right edge: 25..31 (top to bottom)
  for (let i = 25; i <= 31; i++) {
    const step = i - 24;
    rects[i] = {
      index: i,
      x: boardSize - corner,
      y: corner + (step - 1) * unit,
      w: corner,
      h: unit,
      side: 'right',
    };
  }

  return rects;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawDie(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  value: number,
): void {
  ctx.save();
  roundRect(ctx, x, y, size, size, size * 0.22);
  ctx.fillStyle = '#f5f1e8';
  ctx.fill();
  ctx.lineWidth = Math.max(1, size * 0.05);
  ctx.strokeStyle = '#cbd5e1';
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  const r = size * 0.095;
  const cx = x + size / 2;
  const cy = y + size / 2;
  const off = size * 0.26;

  const pip = (px: number, py: number) => {
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  };

  if (value === 1 || value === 3 || value === 5) pip(cx, cy);
  if (value >= 2) {
    pip(cx - off, cy - off);
    pip(cx + off, cy + off);
  }
  if (value >= 4) {
    pip(cx + off, cy - off);
    pip(cx - off, cy + off);
  }
  if (value === 6) {
    pip(cx - off, cy);
    pip(cx + off, cy);
  }
  ctx.restore();
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 2,
): void {
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  const totalHeight = lines.length * lineHeight;
  const startY = y - totalHeight / 2 + lineHeight / 2;
  lines.forEach((line, idx) => {
    ctx.fillText(line, x, startY + idx * lineHeight, maxWidth);
  });
}

function drawTileIcon(
  ctx: CanvasRenderingContext2D,
  tile: TileDefinition,
  cx: number,
  cy: number,
  r: number,
): void {
  ctx.save();
  if (tile.type === 'start') {
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = Math.max(1.5, r * 0.22);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.36, cy);
    ctx.lineTo(cx - r * 0.22, cy - r * 0.32);
    ctx.lineTo(cx - r * 0.22, cy + r * 0.32);
    ctx.closePath();
    ctx.fill();
  } else if (tile.type === 'audit') {
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = Math.max(1.5, r * 0.18);
    ctx.strokeRect(cx - r * 0.6, cy - r * 0.6, r * 1.2, r * 1.2);
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.2, cy - r * 0.6);
    ctx.lineTo(cx - r * 0.2, cy + r * 0.6);
    ctx.moveTo(cx + r * 0.2, cy - r * 0.6);
    ctx.lineTo(cx + r * 0.2, cy + r * 0.6);
    ctx.stroke();
  } else if (tile.type === 'plaza') {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = Math.max(1.5, r * 0.2);
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.7);
    ctx.lineTo(cx + r * 0.7, cy);
    ctx.lineTo(cx, cy + r * 0.7);
    ctx.lineTo(cx - r * 0.7, cy);
    ctx.closePath();
    ctx.stroke();
  } else if (tile.type === 'go_to_audit') {
    ctx.fillStyle = '#f43f5e';
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.72);
    ctx.lineTo(cx + r * 0.72, cy + r * 0.56);
    ctx.lineTo(cx - r * 0.72, cy + r * 0.56);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(cx - r * 0.11, cy - r * 0.24, r * 0.22, r * 0.44);
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.34, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
  } else if (tile.type === 'market_event') {
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.6, cy + r * 0.4);
    ctx.lineTo(cx - r * 0.15, cy - r * 0.1);
    ctx.lineTo(cx + r * 0.15, cy + r * 0.2);
    ctx.lineTo(cx + r * 0.6, cy - r * 0.45);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = Math.max(1.5, r * 0.22);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  } else if (tile.type === 'civic_fund') {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = Math.max(1.5, r * 0.18);
    ctx.strokeRect(cx - r * 0.55, cy - r * 0.4, r * 1.1, r * 0.8);
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.55, cy - r * 0.4);
    ctx.lineTo(cx, cy + r * 0.12);
    ctx.lineTo(cx + r * 0.55, cy - r * 0.4);
    ctx.stroke();
  } else if (tile.type === 'transit') {
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.56, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f5f1e8';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
  } else if (tile.type === 'utility') {
    ctx.fillStyle = '#06b6d4';
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.15, cy - r * 0.65);
    ctx.lineTo(cx - r * 0.4, cy + r * 0.05);
    ctx.lineTo(cx + r * 0.05, cy + r * 0.05);
    ctx.lineTo(cx - r * 0.15, cy + r * 0.65);
    ctx.lineTo(cx + r * 0.4, cy - r * 0.05);
    ctx.lineTo(cx - r * 0.05, cy - r * 0.05);
    ctx.closePath();
    ctx.fill();
  } else if (tile.type === 'tax') {
    ctx.strokeStyle = '#e11d48';
    ctx.lineWidth = Math.max(1.5, r * 0.2);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.55, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.35, cy);
    ctx.lineTo(cx + r * 0.35, cy);
    ctx.stroke();
  }
  ctx.restore();
}

export function BoardCanvas({
  state,
  selectedTileIndex,
  onSelectTile,
}: BoardCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rectsRef = useRef<TileRect[]>([]);
  const boardSizeRef = useRef<number>(600);
  const animatedPosRef = useRef<Record<string, number>>({});
  const stateRef = useRef<GameState>(state);
  const selectedRef = useRef<number | null>(selectedTileIndex);
  const rafRef = useRef<number | null>(null);
  const drawRef = useRef<() => void>(() => undefined);

  stateRef.current = state;
  selectedRef.current = selectedTileIndex;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const currentState = stateRef.current;
    const size = boardSizeRef.current;
    const rects = rectsRef.current;
    const unit = size / 9.4;
    const corner = unit * 1.2;

    ctx.clearRect(0, 0, size, size);

    // Outer architectural frame
    roundRect(ctx, 0, 0, size, size, Math.max(8, size * 0.018));
    ctx.fillStyle = '#0f172a';
    ctx.fill();

    // Inner warm-alabaster board backing
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(1, 1, size - 2, size - 2);

    // Draw all 32 tiles
    for (const tile of BOARD_TILES) {
      const rect = rects[tile.index];
      if (!rect) continue;
      const prop = currentState.properties[tile.index];
      const owner = prop?.ownerId ? currentState.players[prop.ownerId] : undefined;
      const isSelected = selectedRef.current === tile.index;
      const isAuctionTarget =
        currentState.phase === 'auction' && currentState.auction?.tileIndex === tile.index;

      // Tile surface (warm alabaster)
      ctx.fillStyle = tile.type === 'start' || tile.type === 'plaza'
        ? '#efe9dc'
        : tile.type === 'audit' || tile.type === 'go_to_audit'
          ? '#ece4d8'
          : '#f5f1e8';
      ctx.fillRect(rect.x + 0.75, rect.y + 0.75, rect.w - 1.5, rect.h - 1.5);

      // Subtle district color bar facing center
      const barThick = Math.max(5, Math.min(rect.w, rect.h) * 0.22);
      if (tile.color) {
        ctx.fillStyle = tile.color;
        if (rect.side === 'bottom') {
          ctx.fillRect(rect.x + 0.75, rect.y + 0.75, rect.w - 1.5, barThick);
        } else if (rect.side === 'top') {
          ctx.fillRect(rect.x + 0.75, rect.y + rect.h - barThick - 0.75, rect.w - 1.5, barThick);
        } else if (rect.side === 'left') {
          ctx.fillRect(rect.x + rect.w - barThick - 0.75, rect.y + 0.75, barThick, rect.h - 1.5);
        } else if (rect.side === 'right') {
          ctx.fillRect(rect.x + 0.75, rect.y + 0.75, barThick, rect.h - 1.5);
        }
      }

      // Draw Módulos (1-4) or Torre (5) on the district bar
      if (prop && prop.level > 0 && tile.color) {
        const isTower = prop.level >= 5;
        const count = isTower ? 1 : prop.level;
        ctx.save();
        if (isTower) {
          // Tall accented beacon
          const bw = Math.max(8, barThick * 1.45);
          const bh = Math.max(7, barThick * 0.9);
          let bx = rect.x + rect.w / 2 - bw / 2;
          let by = rect.y + barThick / 2 - bh / 2;
          if (rect.side === 'top') by = rect.y + rect.h - barThick / 2 - bh / 2;
          if (rect.side === 'left') {
            bx = rect.x + rect.w - barThick / 2 - bh / 2;
            by = rect.y + rect.h / 2 - bw / 2;
          }
          if (rect.side === 'right') {
            bx = rect.x + barThick / 2 - bh / 2;
            by = rect.y + rect.h / 2 - bw / 2;
          }
          ctx.fillStyle = '#0f172a';
          if (rect.side === 'left' || rect.side === 'right') {
            roundRect(ctx, bx, by, bh, bw, 2);
          } else {
            roundRect(ctx, bx, by, bw, bh, 2);
          }
          ctx.fill();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        } else {
          const modSize = Math.max(4, barThick * 0.56);
          const gap = Math.max(1.5, modSize * 0.35);
          const totalSpan = count * modSize + (count - 1) * gap;
          ctx.fillStyle = '#f8fafc';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1;
          for (let m = 0; m < count; m++) {
            let mx = 0;
            let my = 0;
            if (rect.side === 'bottom') {
              mx = rect.x + rect.w / 2 - totalSpan / 2 + m * (modSize + gap);
              my = rect.y + (barThick - modSize) / 2 + 0.5;
            } else if (rect.side === 'top') {
              mx = rect.x + rect.w / 2 - totalSpan / 2 + m * (modSize + gap);
              my = rect.y + rect.h - barThick + (barThick - modSize) / 2 - 0.5;
            } else if (rect.side === 'left') {
              mx = rect.x + rect.w - barThick + (barThick - modSize) / 2 - 0.5;
              my = rect.y + rect.h / 2 - totalSpan / 2 + m * (modSize + gap);
            } else if (rect.side === 'right') {
              mx = rect.x + (barThick - modSize) / 2 + 0.5;
              my = rect.y + rect.h / 2 - totalSpan / 2 + m * (modSize + gap);
            }
            ctx.fillRect(mx, my, modSize, modSize);
            ctx.strokeRect(mx, my, modSize, modSize);
          }
        }
        ctx.restore();
      }

      // Ownership marker strip on outer edge
      if (owner) {
        const markThick = Math.max(3, size * 0.008);
        ctx.fillStyle = owner.color;
        if (rect.side === 'bottom') {
          ctx.fillRect(rect.x + 1, rect.y + rect.h - markThick - 1, rect.w - 2, markThick);
        } else if (rect.side === 'top') {
          ctx.fillRect(rect.x + 1, rect.y + 1, rect.w - 2, markThick);
        } else if (rect.side === 'left') {
          ctx.fillRect(rect.x + 1, rect.y + 1, markThick, rect.h - 2);
        } else if (rect.side === 'right') {
          ctx.fillRect(rect.x + rect.w - markThick - 1, rect.y + 1, markThick, rect.h - 2);
        }
      }

      // Mortgaged hatch overlay
      if (prop?.mortgaged) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2);
        ctx.clip();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.36)';
        ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.55)';
        ctx.lineWidth = 1.25;
        const step = Math.max(6, size * 0.015);
        for (let d = -rect.h; d < rect.w + rect.h; d += step) {
          ctx.beginPath();
          ctx.moveTo(rect.x + d, rect.y);
          ctx.lineTo(rect.x + d - rect.h, rect.y + rect.h);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Tile typography & icon
      const fontBase = Math.max(6.5, size * 0.0155);
      ctx.fillStyle = prop?.mortgaged ? '#f8fafc' : '#0f172a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;

      if (rect.side === 'corner') {
        drawTileIcon(ctx, tile, cx, cy - rect.h * 0.14, Math.min(rect.w, rect.h) * 0.22);
        ctx.font = `700 ${fontBase * 0.98}px Inter, system-ui, sans-serif`;
        drawWrappedText(ctx, tile.shortName.toUpperCase(), cx, cy + rect.h * 0.25, rect.w - 8, fontBase * 1.15, 2);
      } else {
        const hasBar = Boolean(tile.color);
        const shift = hasBar ? barThick * 0.48 : 0;
        let textX = cx;
        let textY = cy;
        let maxW = rect.w - 6;

        if (rect.side === 'bottom') {
          textY = cy + shift - (tile.price ? fontBase * 0.45 : 0);
        } else if (rect.side === 'top') {
          textY = cy - shift - (tile.price ? fontBase * 0.45 : 0);
        } else if (rect.side === 'left') {
          textX = cx - shift;
          maxW = rect.w - barThick - 6;
          textY = cy - (tile.price ? fontBase * 0.45 : 0);
        } else if (rect.side === 'right') {
          textX = cx + shift;
          maxW = rect.w - barThick - 6;
          textY = cy - (tile.price ? fontBase * 0.45 : 0);
        }

        if (!hasBar) {
          drawTileIcon(ctx, tile, textX, textY - fontBase * 1.25, fontBase * 0.9);
          textY += fontBase * 0.65;
        }

        ctx.font = `600 ${fontBase * 0.9}px Inter, system-ui, sans-serif`;
        drawWrappedText(ctx, tile.shortName, textX, textY, maxW, fontBase * 1.08, 2);

        if (tile.price !== undefined || tile.taxAmount !== undefined) {
          const label = tile.price !== undefined ? `${tile.price} CR` : `-${tile.taxAmount} CR`;
          ctx.font = `700 ${fontBase * 0.85}px ui-monospace, monospace`;
          ctx.fillStyle = tile.taxAmount ? '#be123c' : prop?.mortgaged ? '#fbbf24' : '#334155';
          const priceY =
            rect.side === 'bottom'
              ? rect.y + rect.h - fontBase * 1.05
              : rect.side === 'top'
                ? rect.y + fontBase * 1.05
                : cy + fontBase * 1.55;
          ctx.fillText(label, textX, priceY, maxW);
        }
      }

      // Highlight selected or auction target tile
      if (isSelected || isAuctionTarget) {
        ctx.save();
        ctx.strokeStyle = isAuctionTarget ? '#f59e0b' : '#38bdf8';
        ctx.lineWidth = Math.max(2, size * 0.005);
        ctx.strokeRect(rect.x + 2, rect.y + 2, rect.w - 4, rect.h - 4);
        ctx.restore();
      }
    }

    // Center Hub (modern dark-slate architectural command deck)
    const hubX = corner;
    const hubY = corner;
    const hubSize = size - corner * 2;
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(hubX, hubY, hubSize, hubSize);

    // Subtle architectural grid lines in center hub
    ctx.save();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
    ctx.lineWidth = 1;
    const gridStep = hubSize / 6;
    for (let i = 1; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(hubX + i * gridStep, hubY);
      ctx.lineTo(hubX + i * gridStep, hubY + hubSize);
      ctx.moveTo(hubX, hubY + i * gridStep);
      ctx.lineTo(hubX + hubSize, hubY + i * gridStep);
      ctx.stroke();
    }
    ctx.restore();

    const hubCx = hubX + hubSize / 2;

    // Hub Brand Header
    const titleSize = Math.max(12, hubSize * 0.088);
    ctx.fillStyle = '#f5f1e8';
    ctx.font = `800 ${titleSize}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('METRÓPOLIS', hubCx, hubY + hubSize * 0.16);

    // Subtle sky-to-indigo accent line
    const lineW = hubSize * 0.34;
    const grad = ctx.createLinearGradient(hubCx - lineW / 2, 0, hubCx + lineW / 2, 0);
    grad.addColorStop(0, '#38bdf8');
    grad.addColorStop(1, '#6366f1');
    ctx.fillStyle = grad;
    ctx.fillRect(hubCx - lineW / 2, hubY + hubSize * 0.225, lineW, Math.max(2, hubSize * 0.008));

    // Round & Inflation Badge Row
    const badgeFont = Math.max(8, hubSize * 0.032);
    const roundText = currentState.config.maxRounds
      ? `RONDA ${currentState.round}/${currentState.config.maxRounds}`
      : `RONDA ${currentState.round}`;
    const infPct = Math.round((currentState.inflationRate - 1) * 100);
    const metaText = infPct > 0 ? `${roundText}  •  INFL. +${infPct}%` : roundText;
    ctx.fillStyle = infPct > 0 ? '#fbbf24' : '#94a3b8';
    ctx.font = `700 ${badgeFont}px ui-monospace, monospace`;
    ctx.fillText(metaText, hubCx, hubY + hubSize * 0.29);

    // Active Phase Pill
    const phaseLabel = PHASE_LABELS[currentState.phase];
    const pillW = Math.min(hubSize * 0.68, ctx.measureText(phaseLabel).width + hubSize * 0.16);
    const pillH = Math.max(18, hubSize * 0.072);
    const pillY = hubY + hubSize * 0.35;
    roundRect(ctx, hubCx - pillW / 2, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle =
      currentState.phase === 'auction'
        ? 'rgba(245, 158, 11, 0.2)'
        : currentState.phase === 'resolving_debt'
          ? 'rgba(244, 63, 94, 0.2)'
          : 'rgba(56, 189, 248, 0.16)';
    ctx.fill();
    ctx.strokeStyle =
      currentState.phase === 'auction'
        ? '#f59e0b'
        : currentState.phase === 'resolving_debt'
          ? '#f43f5e'
          : '#38bdf8';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = `700 ${Math.max(7.5, hubSize * 0.029)}px Inter, system-ui, sans-serif`;
    ctx.fillText(phaseLabel, hubCx, pillY + pillH / 2 + 0.5);

    // Last Dice display
    if (currentState.lastDice) {
      const dieSize = Math.max(22, hubSize * 0.115);
      const dieGap = dieSize * 0.28;
      const dieY = hubY + hubSize * 0.47;
      drawDie(ctx, hubCx - dieSize - dieGap / 2, dieY, dieSize, currentState.lastDice.die1);
      drawDie(ctx, hubCx + dieGap / 2, dieY, dieSize, currentState.lastDice.die2);

      if (currentState.lastDice.isDoubles) {
        ctx.fillStyle = '#38bdf8';
        ctx.font = `700 ${Math.max(7, hubSize * 0.028)}px Inter, system-ui, sans-serif`;
        ctx.fillText('DOBLES', hubCx, dieY + dieSize + hubSize * 0.038);
      }
    }

    // Recent event log (up to 3 clean lines)
    if (hubSize >= 170) {
      const recent = currentState.events.slice(-3);
      const logFont = Math.max(7, hubSize * 0.028);
      const boxW = hubSize * 0.84;
      const boxH = hubSize * 0.24;
      const boxX = hubCx - boxW / 2;
      const boxY = hubY + hubSize * 0.69;

      roundRect(ctx, boxX, boxY, boxW, boxH, Math.max(6, hubSize * 0.02));
      ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(71, 85, 105, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `500 ${logFont}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      recent.forEach((ev, idx) => {
        const isLatest = idx === recent.length - 1;
        ctx.fillStyle = isLatest ? '#f1f5f9' : '#94a3b8';
        const text = ev.message.length > 42 ? `${ev.message.slice(0, 41)}…` : ev.message;
        ctx.fillText(text, hubCx, boxY + boxH * (0.24 + idx * 0.27), boxW - 14);
      });
    }

    // Draw player tokens (grouped cleanly per tile)
    const tokensByTile = new Map<number, string[]>();
    for (const id of currentState.playerOrder) {
      const p = currentState.players[id];
      if (!p || p.isBankrupt) continue;
      const animIdx = animatedPosRef.current[id];
      const displayIdx = Math.round(animIdx ?? p.position) % 32;
      const list = tokensByTile.get(displayIdx) ?? [];
      list.push(id);
      tokensByTile.set(displayIdx, list);
    }

    const tokenRadius = Math.max(5.5, size * 0.0145);
    for (const [tileIdx, playerIds] of tokensByTile.entries()) {
      const rect = rects[(tileIdx + 32) % 32];
      if (!rect) continue;
      const count = playerIds.length;
      const cols = Math.min(3, count);
      const rows = Math.ceil(count / cols);

      playerIds.forEach((id, i) => {
        const p = currentState.players[id]!;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const spacing = tokenRadius * 2.15;
        const tx = rect.x + rect.w / 2 + (col - (cols - 1) / 2) * spacing;
        const ty = rect.y + rect.h / 2 + (row - (rows - 1) / 2) * spacing;

        const isActive = currentState.playerOrder[currentState.activePlayerIndex] === id;

        ctx.save();
        if (isActive) {
          ctx.beginPath();
          ctx.arc(tx, ty, tokenRadius + 3.5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(248, 250, 252, 0.35)';
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(tx, ty, tokenRadius, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.fill();
        ctx.lineWidth = Math.max(1.5, tokenRadius * 0.28);
        ctx.strokeStyle = isActive ? '#ffffff' : '#0f172a';
        ctx.stroke();

        // Initial letter
        ctx.fillStyle = '#0f172a';
        ctx.font = `800 ${tokenRadius * 1.15}px Inter, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.name.charAt(0).toUpperCase(), tx, ty + 0.5);
        ctx.restore();
      });
    }
  }, []);

  drawRef.current = draw;

  // Smooth animation loop when tokens change position
  useEffect(() => {
    let needsAnim = false;
    for (const id of state.playerOrder) {
      const p = state.players[id];
      if (!p || p.isBankrupt) continue;
      if (animatedPosRef.current[id] === undefined) {
        animatedPosRef.current[id] = p.position;
      } else if (Math.abs(animatedPosRef.current[id]! - p.position) > 0.02) {
        needsAnim = true;
      }
    }

    if (!needsAnim) {
      drawRef.current();
      return;
    }

    const step = () => {
      let moving = false;
      const current = stateRef.current;
      for (const id of current.playerOrder) {
        const p = current.players[id];
        if (!p || p.isBankrupt) continue;
        const cur = animatedPosRef.current[id] ?? p.position;
        let diff = p.position - cur;
        if (diff < -16) diff += 32;
        if (diff > 16) diff -= 32;
        if (Math.abs(diff) <= 0.08) {
          animatedPosRef.current[id] = p.position;
        } else {
          animatedPosRef.current[id] = ((cur + diff * 0.28) % 32 + 32) % 32;
          moving = true;
        }
      }
      drawRef.current();
      if (moving) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = window.requestAnimationFrame(step);

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [state]);

  // Redraw when selected tile changes
  useEffect(() => {
    drawRef.current();
  }, [selectedTileIndex]);

  // High-DPI ResizeObserver (capped at DPR 2 for memory safety)
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const size = Math.max(240, Math.floor(Math.min(rect.width, rect.height || rect.width)));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      boardSizeRef.current = size;
      rectsRef.current = computeTileRects(size);
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      drawRef.current();
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    return () => {
      observer.disconnect();
    };
  }, []);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const bounds = canvas.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;

      for (const rect of rectsRef.current) {
        if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
          onSelectTile(rect.index);
          return;
        }
      }
      // Also allow clicking the tile currently under inspection? Ignore center clicks.
      const tile = getTileByIndex(stateRef.current.pendingTileIndex ?? 0);
      if (tile && stateRef.current.phase === 'awaiting_purchase') {
        // Center hub click ignored gracefully
      }
    },
    [onSelectTile],
  );

  return (
    <div ref={containerRef} className="board-canvas-wrap">
      <canvas
        ref={canvasRef}
        className="board-canvas"
        onPointerDown={handlePointerDown}
        aria-label="Tablero de Metrópolis de 32 casillas"
        role="img"
      />
    </div>
  );
}
