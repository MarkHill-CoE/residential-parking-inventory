import React, { useEffect, useRef } from 'react';
import {
  prepareHiDpiCanvas,
  renderRetroLegendIcon,
  type SpriteIconKind,
} from '../lib/retroCurbRenderer';

interface RetroSpriteBadgeProps {
  kind: SpriteIconKind;
}

const BADGE_W = 36;
const BADGE_H = 22;

// Renders a crisp HiDPI miniature modern mobile-game street sprite badge for the legend
export const RetroSpriteBadge: React.FC<RetroSpriteBadgeProps> = ({ kind }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = prepareHiDpiCanvas(canvas, BADGE_W, BADGE_H);
    if (!ctx) return;
    renderRetroLegendIcon(ctx, kind, BADGE_W, BADGE_H);
  }, [kind]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="w-9 h-[22px] rounded-[4px] border border-[#839899] dark:border-[#1F4480] shrink-0 shadow-2xs"
    />
  );
};
