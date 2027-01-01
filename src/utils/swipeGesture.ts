export const SWIPE_SLOP_PX = 10;
export const SWIPE_AXIS_LOCK_RATIO = 1.35;
export const SWIPE_REVEAL_WIDTH_PX = 88;
export const SWIPE_REVEAL_THRESHOLD_PX = 40;
export const SWIPE_AUTO_REMOVE_RATIO = 0.5;

export type SwipeAxis = 'undecided' | 'horizontal' | 'vertical';
export type SwipeReleaseAction = 'remove' | 'reveal' | 'close';

export function determineSwipeAxis(
  dx: number,
  dy: number,
  startOffset: number
): SwipeAxis {
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  if (absDx < SWIPE_SLOP_PX && absDy < SWIPE_SLOP_PX) {
    return 'undecided';
  }

  if (absDx > absDy * SWIPE_AXIS_LOCK_RATIO) {
    if (startOffset === 0 && dx > 0) {
      return 'vertical';
    }
    return 'horizontal';
  }

  return 'vertical';
}

export function clampSwipeOffset(rawOffset: number, rowWidth: number): number {
  if (rowWidth <= 0 || rawOffset >= 0) return 0;
  const maxNegative = -rowWidth;
  if (rawOffset < maxNegative) return maxNegative;
  return rawOffset;
}

export function shouldTriggerAutoRemove(
  offsetX: number,
  rowWidth: number
): boolean {
  return rowWidth > 0 && Math.abs(offsetX) >= rowWidth * SWIPE_AUTO_REMOVE_RATIO;
}

export function resolveSwipeRelease(params: {
  offsetX: number;
  startOffset: number;
  rowWidth: number;
}): SwipeReleaseAction {
  const { offsetX, startOffset, rowWidth } = params;
  if (shouldTriggerAutoRemove(offsetX, rowWidth)) {
    return 'remove';
  }

  const absOffset = Math.abs(offsetX);
  if (startOffset < 0 && absOffset < SWIPE_REVEAL_WIDTH_PX * 0.65) {
    return 'close';
  }

  if (absOffset >= SWIPE_REVEAL_THRESHOLD_PX) {
    return 'reveal';
  }

  return 'close';
}
