export function clampReplayIndex(index: number, totalFrames: number): number {
  if (!Number.isFinite(totalFrames) || totalFrames <= 0) return 0;
  const safeIndex = Number.isFinite(index) ? Math.floor(index) : 0;
  return Math.max(0, Math.min(totalFrames - 1, safeIndex));
}

export function stepReplayIndex(
  currentIndex: number,
  delta: number,
  totalFrames: number,
): number {
  return clampReplayIndex(currentIndex + delta, totalFrames);
}

export function advancePlaybackIndex(
  currentIndex: number,
  totalFrames: number,
): { nextIndex: number; finished: boolean } {
  if (!Number.isFinite(totalFrames) || totalFrames <= 1) {
    return { nextIndex: 0, finished: true };
  }
  const lastIndex = totalFrames - 1;
  const clamped = clampReplayIndex(currentIndex, totalFrames);
  if (clamped >= lastIndex) {
    return { nextIndex: lastIndex, finished: true };
  }
  const nextIndex = clamped + 1;
  return {
    nextIndex,
    finished: nextIndex >= lastIndex,
  };
}

export function formatReplayStepLabel(
  stepIndex: number,
  totalFrames: number,
  round: number,
): string {
  const maxStep = Math.max(0, totalFrames - 1);
  const clamped = clampReplayIndex(stepIndex, totalFrames);
  return `Paso ${clamped}/${maxStep} · Ronda ${Math.max(1, round)}`;
}
