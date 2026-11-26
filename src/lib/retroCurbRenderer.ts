import type {
  CurbSideEvaluation,
  EvaluatedBlock,
  RestrictionInterval,
  RestrictionType,
  RuleConfig,
} from '../types/parking';
import type { FirstCarPlacementAnalysis } from './renyi';

export type CurbPackingMode = 'design_7m' | 'conservative_10_5m' | 'renyi_first_car';

export interface HoverHitRegion {
  x: number;
  y: number;
  w: number;
  h: number;
  side: 'left' | 'right';
  kind: 'island' | 'restriction' | 'car';
  islandIndex?: number; // 0-based index into curb.usableIslands
  title: string;
  subtitle: string;
}

// Configures an HTML5 2D canvas for crisp Retina/HiDPI anti-aliased vector game rendering
export function prepareHiDpiCanvas(
  canvas: HTMLCanvasElement,
  logicalW: number,
  logicalH: number
): CanvasRenderingContext2D | null {
  const dpr = Math.min(
    3,
    typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 2
  );
  const targetW = Math.max(1, Math.round(logicalW * dpr));
  const targetH = Math.max(1, Math.round(logicalH * dpr));

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, logicalW, logicalH);
  return ctx;
}

// Deterministic pseudo-random generator so procedural trees, textures, and car models never flicker
function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Safe rounded-rectangle path helper compatible with all modern browsers
function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function fillRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient
) {
  if (w <= 0 || h <= 0) return;
  roundedRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  stroke: string,
  lineWidth = 1
) {
  if (w <= 0 || h <= 0) return;
  roundedRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

interface ModernCarFinish {
  light: string;
  body: string;
  deep: string;
  roof: string;
  contour: string;
}

// Curated modern mobile-game vehicle finishes (tactile satin/metallic gradients)
const MODERN_CAR_FINISHES: ModernCarFinish[] = [
  {
    light: '#67C6FF',
    body: '#1D84D6',
    deep: '#104E87',
    roof: '#389AE8',
    contour: '#0B355C',
  }, // Cerulean Blue
  {
    light: '#6EE7B7',
    body: '#10B981',
    deep: '#047857',
    roof: '#34D399',
    contour: '#064E3B',
  }, // Mint Emerald
  {
    light: '#FCA5A5',
    body: '#EF4444',
    deep: '#991B1B',
    roof: '#F87171',
    contour: '#691212',
  }, // Coral Crimson
  {
    light: '#FFFFFF',
    body: '#E2E8F0',
    deep: '#94A3B8',
    roof: '#F8FAFC',
    contour: '#475569',
  }, // Pearl Glacier
  {
    light: '#FDE047',
    body: '#F59E0B',
    deep: '#B45309',
    roof: '#FBBF24',
    contour: '#78350F',
  }, // Sunburst Amber
  {
    light: '#A5B4FC',
    body: '#6366F1',
    deep: '#3730A3',
    roof: '#818CF8',
    contour: '#1E1B4B',
  }, // Indigo Sport
];

const HERO_CAR_FINISH: ModernCarFinish = {
  light: '#56CCF2',
  body: '#0081BC',
  deep: '#005087',
  roof: '#26A0DA',
  contour: '#062B49',
};

// Draws a sleek modern mobile-game top-down vehicle strictly inside [x, x + w]
export function drawRetroTopDownCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  facingRight: boolean,
  variantIdx: number,
  isHeroFirstCar = false
) {
  const rw = Math.max(2.5, w);
  const rh = Math.max(8, h);
  const finish = isHeroFirstCar
    ? HERO_CAR_FINISH
    : MODERN_CAR_FINISHES[Math.abs(variantIdx) % MODERN_CAR_FINISHES.length];

  const bodyType = isHeroFirstCar ? 0 : Math.abs(variantIdx) % 4; // 0=sedan, 1=pickup, 2=hatchback, 3=SUV

  ctx.save();

  // 1. Soft contact ambient occlusion drop shadow on asphalt
  fillRoundedRect(
    ctx,
    x + 0.8,
    y + 1.8,
    rw,
    rh,
    Math.min(5, rw * 0.35),
    'rgba(10, 18, 28, 0.38)'
  );

  // Compact rounded capsule LOD when a very long block compresses stall width under 11px
  if (rw < 11) {
    const grad = ctx.createLinearGradient(x, y, x, y + rh);
    grad.addColorStop(0, finish.light);
    grad.addColorStop(0.45, finish.body);
    grad.addColorStop(1, finish.deep);

    const rad = Math.min(3.5, rw * 0.42);
    fillRoundedRect(ctx, x, y, rw, rh, rad, grad);
    strokeRoundedRect(ctx, x, y, rw, rh, rad, finish.contour, 0.75);

    if (rw >= 5.5) {
      fillRoundedRect(
        ctx,
        x + rw * 0.2,
        y + rh * 0.18,
        rw * 0.6,
        rh * 0.64,
        1.5,
        '#16293B'
      );
    }
    if (isHeroFirstCar) {
      strokeRoundedRect(ctx, x - 1, y - 1, rw + 2, rh + 2, rad + 1, '#FBBF24', 1.25);
    }
    ctx.restore();
    return;
  }

  // 2. Subtle dark rubber tires peeking out from wheel arches
  const wheelW = Math.max(2.5, Math.min(6, rw * 0.19));
  const frontWheelX = facingRight ? x + rw - wheelW - rw * 0.12 : x + rw * 0.12;
  const rearWheelX = facingRight ? x + rw * 0.12 : x + rw - wheelW - rw * 0.12;

  fillRoundedRect(ctx, frontWheelX, y - 1.1, wheelW, 2.4, 1, '#141B24');
  fillRoundedRect(ctx, frontWheelX, y + rh - 1.3, wheelW, 2.4, 1, '#141B24');
  fillRoundedRect(ctx, rearWheelX, y - 1.1, wheelW, 2.4, 1, '#141B24');
  fillRoundedRect(ctx, rearWheelX, y + rh - 1.3, wheelW, 2.4, 1, '#141B24');

  // 3. Sculpted aerodynamic body shell with multi-stop satin gradient
  const cornerR = Math.min(6.5, Math.max(3, rh * 0.34));
  const bodyGrad = ctx.createLinearGradient(x, y, x, y + rh);
  bodyGrad.addColorStop(0, finish.light);
  bodyGrad.addColorStop(0.32, finish.body);
  bodyGrad.addColorStop(0.82, finish.body);
  bodyGrad.addColorStop(1, finish.deep);

  fillRoundedRect(ctx, x, y, rw, rh, cornerR, bodyGrad);
  strokeRoundedRect(ctx, x, y, rw, rh, cornerR, finish.contour, 0.9);

  // Soft top-edge sunlit rim highlight
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(x + cornerR, y + 1);
  ctx.lineTo(x + rw - cornerR, y + 1);
  ctx.stroke();

  // Aerodynamic side mirrors
  if (rw >= 18) {
    const mirrorX = facingRight ? x + rw * 0.64 : x + rw * 0.36 - 2.2;
    fillRoundedRect(ctx, mirrorX, y - 1.6, 2.4, 2.0, 0.9, finish.body);
    fillRoundedRect(ctx, mirrorX, y + rh - 0.4, 2.4, 2.0, 0.9, finish.deep);
  }

  // 4. Cabin glasshouse, roof sculpt, or pickup cargo bed
  const glassInsetY = Math.max(2, rh * 0.15);
  const glassH = rh - glassInsetY * 2;

  if (bodyType === 1 && rw >= 18) {
    // Modern Crew-Cab Pickup Truck: Composite ribbed bed at rear + tinted double cab at front
    const bedW = rw * 0.36;
    const bedX = facingRight ? x + rw * 0.08 : x + rw * 0.56;
    fillRoundedRect(ctx, bedX, y + glassInsetY, bedW, glassH, 2, '#1E293B');
    strokeRoundedRect(ctx, bedX, y + glassInsetY, bedW, glassH, 2, 'rgba(255,255,255,0.16)', 0.7);

    // Subtle cargo bed liner ribs
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 0.75;
    for (let bx = bedX + 2.5; bx < bedX + bedW - 2; bx += 3) {
      ctx.beginPath();
      ctx.moveTo(bx, y + glassInsetY + 1.5);
      ctx.lineTo(bx, y + glassInsetY + glassH - 1.5);
      ctx.stroke();
    }

    const cabW = rw * 0.34;
    const cabX = facingRight ? bedX + bedW + rw * 0.03 : bedX - cabW - rw * 0.03;
    fillRoundedRect(ctx, cabX, y + glassInsetY, cabW, glassH, 2.5, '#122334');
    // Roof panel inside cab
    const roofW = Math.max(3, cabW * 0.62);
    const roofX = facingRight ? cabX + cabW * 0.08 : cabX + cabW - roofW - cabX * 0 + cabW * 0.3 - cabW * 0.22;
    fillRoundedRect(
      ctx,
      facingRight ? cabX + 1.2 : cabX + cabW - roofW - 1.2,
      y + glassInsetY + 1.2,
      roofW,
      glassH - 2.4,
      1.8,
      finish.roof
    );
    void roofX;
  } else {
    // Sedan / Hatchback / Crossover SUV panoramic glasshouse
    const hoodFrac = 0.22;
    const trunkFrac = bodyType === 2 || bodyType === 3 ? 0.11 : 0.17;
    const cabX = facingRight ? x + rw * trunkFrac : x + rw * hoodFrac;
    const cabW = Math.max(5, rw * (1 - hoodFrac - trunkFrac));

    const glassGrad = ctx.createLinearGradient(cabX, y + glassInsetY, cabX + cabW, y + glassInsetY + glassH);
    glassGrad.addColorStop(0, '#0F2032');
    glassGrad.addColorStop(0.5, '#1C3550');
    glassGrad.addColorStop(1, '#0D1B2A');
    fillRoundedRect(ctx, cabX, y + glassInsetY, cabW, glassH, 3, glassGrad);

    // Diagonal sky reflection streak across front windshield
    const wsX = facingRight ? cabX + cabW - Math.min(4.5, cabW * 0.28) : cabX + 0.8;
    const wsW = Math.min(3.8, cabW * 0.24);
    fillRoundedRect(
      ctx,
      wsX,
      y + glassInsetY + 1,
      wsW,
      glassH - 2,
      1.2,
      'rgba(186, 230, 253, 0.38)'
    );

    // Sculpted painted roof panel + optional panoramic sunroof / SUV roof rails
    if (cabW >= 7) {
      const roofPadFront = cabW * 0.24;
      const roofPadRear = cabW * 0.17;
      const roofX = facingRight ? cabX + roofPadRear : cabX + roofPadFront;
      const roofW = Math.max(3, cabW - roofPadFront - roofPadRear);

      fillRoundedRect(ctx, roofX, y + glassInsetY + 1.1, roofW, glassH - 2.2, 2, finish.roof);

      // Subtle panoramic moonroof on sedans & SUVs
      if ((bodyType === 0 || bodyType === 3) && roofW >= 7 && !isHeroFirstCar) {
        fillRoundedRect(
          ctx,
          roofX + roofW * 0.22,
          y + glassInsetY + 2.3,
          roofW * 0.48,
          glassH - 4.6,
          1.2,
          'rgba(15, 32, 50, 0.65)'
        );
      }

      // Satin silver SUV roof rails
      if (bodyType === 3 && roofW >= 6) {
        ctx.strokeStyle = 'rgba(241, 245, 249, 0.78)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(roofX + 1, y + glassInsetY + 1.4);
        ctx.lineTo(roofX + roofW - 1, y + glassInsetY + 1.4);
        ctx.moveTo(roofX + 1, y + glassInsetY + glassH - 1.4);
        ctx.lineTo(roofX + roofW - 1, y + glassInsetY + glassH - 1.4);
        ctx.stroke();
      }
    }

    // Subtle hood contour creases
    if (rw >= 20) {
      const hoodStartX = facingRight ? x + rw * 0.8 : x + rw * 0.06;
      const hoodEndX = facingRight ? x + rw * 0.95 : x + rw * 0.2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(hoodStartX, y + rh * 0.26);
      ctx.lineTo(hoodEndX, y + rh * 0.3);
      ctx.moveTo(hoodStartX, y + rh * 0.74);
      ctx.lineTo(hoodEndX, y + rh * 0.7);
      ctx.stroke();
    }
  }

  // 5. Glowing LED Daytime Running Headlights & Ruby LED Taillights
  const frontX = facingRight ? x + rw - 1.8 : x + 0.5;
  const rearX = facingRight ? x + 0.5 : x + rw - 1.8;
  const lampH = Math.max(2, rh * 0.18);

  fillRoundedRect(ctx, frontX, y + rh * 0.14, 1.4, lampH, 0.7, '#FEF9C3');
  fillRoundedRect(ctx, frontX, y + rh * 0.86 - lampH, 1.4, lampH, 0.7, '#FEF9C3');

  fillRoundedRect(ctx, rearX, y + rh * 0.14, 1.4, lampH, 0.7, '#FF4D4F');
  fillRoundedRect(ctx, rearX, y + rh * 0.86 - lampH, 1.4, lampH, 0.7, '#FF4D4F');

  // 6. Hero Car #1 Selection Halo & Crisp Roof Badge
  if (isHeroFirstCar) {
    strokeRoundedRect(
      ctx,
      x - 2.2,
      y - 2.2,
      rw + 4.4,
      rh + 4.4,
      cornerR + 2,
      '#FBBF24',
      1.6
    );

    if (rw >= 18) {
      const badgeR = Math.min(6.2, rh * 0.36);
      const cx = x + rw / 2;
      const cy = y + rh / 2;
      ctx.beginPath();
      ctx.arc(cx, cy, badgeR, 0, Math.PI * 2);
      ctx.fillStyle = '#0E2730';
      ctx.fill();
      ctx.strokeStyle = '#FBBF24';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 7.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('#1', cx, cy + 0.4);
    }
  }

  ctx.restore();
}

// Draws a lush multi-canopy modern mobile-game boulevard tree (with optional winter snow caps)
function drawModernBoulevardTree(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r = 9,
  isWinter = false
) {
  ctx.save();

  // Soft ground shadow
  ctx.beginPath();
  ctx.arc(cx + r * 0.24, cy + r * 0.28, r * 0.98, 0, Math.PI * 2);
  ctx.fillStyle = isWinter ? 'rgba(30, 58, 92, 0.24)' : 'rgba(12, 32, 18, 0.32)';
  ctx.fill();

  // Deep forest / winter spruce outer foliage base
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = isWinter ? '#1E4D3B' : '#246636';
  ctx.fill();

  const lobes = isWinter
    ? [
        { dx: -r * 0.28, dy: -r * 0.2, rad: r * 0.66, col: '#2A6B53' },
        { dx: r * 0.26, dy: -r * 0.14, rad: r * 0.58, col: '#245B46' },
        { dx: -r * 0.1, dy: r * 0.24, rad: r * 0.6, col: '#D8E8F4' },
        { dx: -r * 0.22, dy: -r * 0.26, rad: r * 0.48, col: '#EFF6FC' },
        { dx: r * 0.18, dy: -r * 0.2, rad: r * 0.34, col: '#FFFFFF' },
      ]
    : [
        { dx: -r * 0.28, dy: -r * 0.22, rad: r * 0.66, col: '#358C4B' },
        { dx: r * 0.26, dy: -r * 0.14, rad: r * 0.58, col: '#2E7D42' },
        { dx: -r * 0.12, dy: r * 0.24, rad: r * 0.6, col: '#2D7A40' },
        { dx: -r * 0.24, dy: -r * 0.28, rad: r * 0.42, col: '#5BC26E' },
        { dx: -r * 0.32, dy: -r * 0.34, rad: r * 0.2, col: '#8CE59A' },
      ];

  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(cx + l.dx, cy + l.dy, l.rad, 0, Math.PI * 2);
    ctx.fillStyle = l.col;
    ctx.fill();
  }

  ctx.strokeStyle = isWinter ? 'rgba(30, 64, 90, 0.38)' : 'rgba(17, 48, 26, 0.45)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.restore();
}

// Draws a sculpted 3D icy-white & glacier-blue plowed snowbank mound along the curb
function drawSnowWindrowPile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  isTop: boolean
) {
  if (w <= 1 || h <= 2) return;
  ctx.save();

  const moundH = Math.min(h * 0.72, Math.max(6, h * 0.58));
  const moundY = isTop ? y : y + h - moundH;
  const rad = Math.min(6, moundH * 0.48, w * 0.45);

  // Soft glacial contact shadow on asphalt
  fillRoundedRect(
    ctx,
    x + 0.5,
    isTop ? moundY + 1.6 : moundY - 1.4,
    Math.max(1, w - 1),
    moundH,
    rad,
    'rgba(15, 23, 42, 0.34)'
  );

  // Sculpted snowbank base gradient
  const snowGrad = ctx.createLinearGradient(0, moundY, 0, moundY + moundH);
  if (isTop) {
    snowGrad.addColorStop(0, '#FFFFFF');
    snowGrad.addColorStop(0.58, '#E0F2FE');
    snowGrad.addColorStop(1, '#93C5FD');
  } else {
    snowGrad.addColorStop(0, '#93C5FD');
    snowGrad.addColorStop(0.42, '#E0F2FE');
    snowGrad.addColorStop(1, '#FFFFFF');
  }

  fillRoundedRect(ctx, x + 0.4, moundY, Math.max(1, w - 0.8), moundH, rad, snowGrad);
  strokeRoundedRect(
    ctx,
    x + 0.4,
    moundY,
    Math.max(1, w - 0.8),
    moundH,
    rad,
    'rgba(56, 189, 248, 0.78)',
    0.9
  );

  // Crisp sunlit snow-crest lobes along the windrow ridge
  if (w >= 8) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    const lobeStep = Math.max(6, Math.min(11, w / 3));
    const crestY = isTop ? moundY + moundH * 0.36 : moundY + moundH * 0.64;
    for (let lx = x + lobeStep * 0.55; lx < x + w - 2.5; lx += lobeStep) {
      ctx.beginPath();
      ctx.ellipse(lx, crestY, Math.min(4.5, lobeStep * 0.42), moundH * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

// Draws a 3D-shaded modern overhead EPCOR Fire Hydrant
export function drawPixelHydrant(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale = 1
) {
  ctx.save();
  const padS = 11 * scale;
  fillRoundedRect(
    ctx,
    cx - padS / 2,
    cy - padS / 2,
    padS,
    padS,
    2.5 * scale,
    '#CFD8DF'
  );
  strokeRoundedRect(
    ctx,
    cx - padS / 2,
    cy - padS / 2,
    padS,
    padS,
    2.5 * scale,
    '#94A3B8',
    0.8
  );

  // Drop shadow
  ctx.beginPath();
  ctx.arc(cx + 1.2 * scale, cy + 1.5 * scale, 4.6 * scale, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
  ctx.fill();

  // Metallic silver side hose nozzles
  fillRoundedRect(
    ctx,
    cx - 5.6 * scale,
    cy - 1.3 * scale,
    11.2 * scale,
    2.6 * scale,
    1 * scale,
    '#E2E8F0'
  );
  fillRoundedRect(
    ctx,
    cx - 1.3 * scale,
    cy - 5.6 * scale,
    2.6 * scale,
    11.2 * scale,
    1 * scale,
    '#E2E8F0'
  );

  // Glossy red hydrant dome
  const domeR = 4.2 * scale;
  const grad = ctx.createRadialGradient(
    cx - 1.2 * scale,
    cy - 1.2 * scale,
    0.6 * scale,
    cx,
    cy,
    domeR
  );
  grad.addColorStop(0, '#FF7A7A');
  grad.addColorStop(0.55, '#E01F27');
  grad.addColorStop(1, '#881318');

  ctx.beginPath();
  ctx.arc(cx, cy, domeR, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = '#691014';
  ctx.lineWidth = 0.8;
  ctx.stroke();

  // Central operating nut
  ctx.beginPath();
  ctx.arc(cx, cy, 1.35 * scale, 0, Math.PI * 2);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();

  ctx.restore();
}

// Draws a modern glass-canopy ETS Transit Shelter + Totem Post from overhead
export function drawPixelBusShelter(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  isTopSide: boolean,
  scale = 1
) {
  ctx.save();
  const w = 26 * scale;
  const h = 11 * scale;
  const x = cx - w / 2;
  const y = cy - h / 2;

  // Concrete waiting plaza pad
  fillRoundedRect(
    ctx,
    x - 3 * scale,
    y - 1.5 * scale,
    w + 11 * scale,
    h + 3 * scale,
    2.5 * scale,
    '#DCE3E8'
  );

  // Canopy drop shadow
  fillRoundedRect(
    ctx,
    x + 1.2 * scale,
    y + 1.5 * scale,
    w,
    h,
    2.5 * scale,
    'rgba(12, 24, 38, 0.34)'
  );

  // Translucent laminated sky-blue glass canopy
  const glassGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  glassGrad.addColorStop(0, '#7DD3FC');
  glassGrad.addColorStop(0.5, '#38BDF8');
  glassGrad.addColorStop(1, '#0284C7');
  fillRoundedRect(ctx, x, y, w, h, 2.5 * scale, glassGrad);

  // Diagonal glass sheen streaks
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 1.6 * scale;
  ctx.beginPath();
  ctx.moveTo(x + w * 0.22, y + 1);
  ctx.lineTo(x + w * 0.12, y + h - 1);
  ctx.moveTo(x + w * 0.68, y + 1);
  ctx.lineTo(x + w * 0.58, y + h - 1);
  ctx.stroke();

  // Anodized Edmonton-Blue aluminum structural frame & center mullion
  strokeRoundedRect(ctx, x, y, w, h, 2.5 * scale, '#005087', 1.2 * scale);
  ctx.beginPath();
  ctx.moveTo(x + w / 2, y);
  ctx.lineTo(x + w / 2, y + h);
  ctx.strokeStyle = '#005087';
  ctx.lineWidth = 1 * scale;
  ctx.stroke();

  // Blue & white ETS bus stop flag totem beside shelter
  const totemX = x + w + 4 * scale;
  const totemY = isTopSide ? y + h - 3 * scale : y + 3 * scale;
  ctx.beginPath();
  ctx.arc(totemX, totemY, 2.6 * scale, 0, Math.PI * 2);
  ctx.fillStyle = '#005087';
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1 * scale;
  ctx.stroke();

  ctx.restore();
}

// Draws smooth anti-aliased diagonal vector stripes inside a restricted or stranded bay
function drawSmoothHatchZone(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bgFill: string,
  stripeColor: string,
  spacing = 8,
  radius = 3
) {
  if (w <= 0.8 || h <= 1) return;
  ctx.save();
  roundedRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = bgFill;
  ctx.fill();
  ctx.clip();

  ctx.strokeStyle = stripeColor;
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  for (let px = x - h; px < x + w + h; px += spacing) {
    ctx.moveTo(px, y + h);
    ctx.lineTo(px + h, y);
  }
  ctx.stroke();
  ctx.restore();
}

// Draws a crisp vector International Symbol of Access wheelchair icon
function drawModernWheelchairIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale = 1
) {
  ctx.save();
  ctx.strokeStyle = '#FFFFFF';
  ctx.fillStyle = '#FFFFFF';
  ctx.lineWidth = 1.35 * scale;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Head
  ctx.beginPath();
  ctx.arc(cx + 0.5 * scale, cy - 3.6 * scale, 1.2 * scale, 0, Math.PI * 2);
  ctx.fill();

  // Torso, seat, footrest
  ctx.beginPath();
  ctx.moveTo(cx + 0.3 * scale, cy - 1.8 * scale);
  ctx.lineTo(cx + 0.3 * scale, cy + 1.0 * scale);
  ctx.lineTo(cx + 2.8 * scale, cy + 1.0 * scale);
  ctx.lineTo(cx + 3.4 * scale, cy + 3.4 * scale);
  ctx.stroke();

  // Wheel arc
  ctx.beginPath();
  ctx.arc(cx - 0.6 * scale, cy + 1.6 * scale, 2.5 * scale, 0.35, Math.PI * 1.45);
  ctx.stroke();

  ctx.restore();
}

// Draws crisp anti-aliased road stencil typography
function drawRoadStencilLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  color: string,
  fontSize = 8.5
) {
  ctx.save();
  ctx.font = `700 ${fontSize}px "Open Sans", system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy);
  ctx.restore();
}

// Draws one complete restriction feature clipped strictly to its exact [startM, endM] mathematical span
function drawRestrictionFeature(
  ctx: CanvasRenderingContext2D,
  r: RestrictionInterval,
  L: number,
  roadX0: number,
  roadW: number,
  rules: RuleConfig,
  isTop: boolean,
  yBoulevard: number,
  hBoulevard: number,
  ySidewalk: number,
  hSidewalk: number,
  yCurb: number,
  hCurb: number,
  yBay: number,
  hBay: number
) {
  const x1 = roadX0 + (r.startM / L) * roadW;
  const x2 = Math.max(x1 + 1, roadX0 + (r.endM / L) * roadW);
  const w = x2 - x1;
  const cx = x1 + w / 2;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x1, isTop ? 0 : yBay, w, hBoulevard + hSidewalk + hCurb + hBay);
  ctx.clip();

  switch (r.type) {
    case 'hydrant': {
      fillRoundedRect(ctx, x1, yCurb, w, hCurb, 1, '#EF4444');
      drawSmoothHatchZone(
        ctx,
        x1 + 0.5,
        yBay + 2,
        Math.max(1, w - 1),
        hBay - 4,
        'rgba(185, 28, 28, 0.28)',
        'rgba(248, 113, 113, 0.65)',
        7,
        3
      );
      strokeRoundedRect(
        ctx,
        x1 + 0.5,
        yBay + 2,
        Math.max(1, w - 1),
        hBay - 4,
        3,
        'rgba(239, 68, 68, 0.85)',
        1
      );

      const hydY = isTop ? ySidewalk + hSidewalk * 0.45 : ySidewalk + hSidewalk * 0.55;
      drawPixelHydrant(ctx, cx, hydY, 1);
      if (w >= 30) {
        drawRoadStencilLabel(
          ctx,
          `±${rules.hydrantBufferEachSideM}m`,
          cx,
          yBay + hBay / 2,
          '#FEE2E2',
          8
        );
      }
      break;
    }

    case 'bus_stop': {
      fillRoundedRect(ctx, x1, yCurb, w, hCurb, 1, '#F59E0B');
      drawSmoothHatchZone(
        ctx,
        x1 + 0.5,
        yBay + 2,
        Math.max(1, w - 1),
        hBay - 4,
        'rgba(180, 83, 9, 0.26)',
        'rgba(251, 191, 36, 0.65)',
        9,
        3.5
      );
      strokeRoundedRect(
        ctx,
        x1 + 0.5,
        yBay + 2,
        Math.max(1, w - 1),
        hBay - 4,
        3.5,
        '#FBBF24',
        1.1
      );

      const shelterX = Math.min(x2 - 15, Math.max(x1 + 15, x1 + w * 0.7));
      const shelterY = isTop ? yBoulevard + hBoulevard - 4 : yBoulevard + 4;
      drawPixelBusShelter(ctx, shelterX, shelterY, isTop, 1);

      if (w >= 40) {
        drawRoadStencilLabel(ctx, 'ETS BUS', cx, yBay + hBay / 2, '#FEF3C7', 8.5);
      }
      break;
    }

    case 'dats_stop': {
      fillRoundedRect(ctx, x1, yCurb, w, hCurb, 1, '#0098D5');
      drawSmoothHatchZone(
        ctx,
        x1 + 0.5,
        yBay + 2,
        Math.max(1, w - 1),
        hBay - 4,
        'rgba(2, 132, 199, 0.28)',
        'rgba(56, 189, 248, 0.7)',
        7,
        3
      );
      strokeRoundedRect(
        ctx,
        x1 + 0.5,
        yBay + 2,
        Math.max(1, w - 1),
        hBay - 4,
        3,
        '#38BDF8',
        1
      );

      // Accessible concrete boarding pad + yellow tactile curb strip
      const padW = Math.min(w, 20);
      fillRoundedRect(
        ctx,
        cx - padW / 2,
        Math.min(yBoulevard, ySidewalk),
        padW,
        hBoulevard + hSidewalk,
        1.5,
        '#E2E8F0'
      );
      fillRoundedRect(
        ctx,
        cx - padW / 2 + 1,
        isTop ? yCurb - 2.5 : yCurb + hCurb,
        Math.max(2, padW - 2),
        2.5,
        0.5,
        '#FACC15'
      );

      if (w >= 28) {
        drawRoadStencilLabel(ctx, 'DATS', cx, yBay + hBay / 2, '#E0F2FE', 8);
      }
      break;
    }

    case 'accessible_stall': {
      fillRoundedRect(ctx, x1, yCurb, w, hCurb, 1, '#0284C7');
      const accGrad = ctx.createLinearGradient(x1, yBay + 2, x1, yBay + hBay - 2);
      accGrad.addColorStop(0, '#0284C7');
      accGrad.addColorStop(1, '#005087');
      fillRoundedRect(
        ctx,
        x1 + 0.5,
        yBay + 2,
        Math.max(1, w - 1),
        hBay - 4,
        3,
        accGrad
      );
      strokeRoundedRect(
        ctx,
        x1 + 1,
        yBay + 2.5,
        Math.max(1, w - 2),
        hBay - 5,
        2.5,
        'rgba(255,255,255,0.88)',
        1
      );
      if (w >= 10) {
        drawModernWheelchairIcon(ctx, cx, yBay + hBay / 2, Math.min(1.15, w / 14));
      }
      break;
    }

    case 'loading_zone': {
      fillRoundedRect(ctx, x1, yCurb, w, hCurb, 1, '#F59E0B');
      drawSmoothHatchZone(
        ctx,
        x1 + 0.5,
        yBay + 2,
        Math.max(1, w - 1),
        hBay - 4,
        'rgba(45, 36, 20, 0.55)',
        '#FBBF24',
        6.5,
        3
      );
      strokeRoundedRect(
        ctx,
        x1 + 0.5,
        yBay + 2,
        Math.max(1, w - 1),
        hBay - 4,
        3,
        '#F59E0B',
        1
      );

      // Stylized parcel boxes on sidewalk
      if (w >= 14) {
        const crateY = isTop ? ySidewalk + 2 : ySidewalk + hSidewalk - 8;
        fillRoundedRect(ctx, cx - 6, crateY, 6, 6, 1.2, '#D99B52');
        strokeRoundedRect(ctx, cx - 6, crateY, 6, 6, 1.2, '#854D0E', 0.7);
        fillRoundedRect(ctx, cx + 1, crateY + 1, 5, 5, 1, '#C68642');
        strokeRoundedRect(ctx, cx + 1, crateY + 1, 5, 5, 1, '#78350F', 0.7);
      }

      if (w >= 28) {
        drawRoadStencilLabel(ctx, 'LOAD', cx, yBay + hBay / 2, '#FEF3C7', 8);
      }
      break;
    }

    case 'driveway': {
      const wingPx = Math.min(w * 0.35, (rules.drivewayBufferEachSideM / L) * roadW);
      const apronX = x1 + wingPx;
      const apronW = Math.max(2, w - wingPx * 2);
      const topY = isTop ? 0 : yCurb;
      const totalDriveH = hBoulevard + hSidewalk + hCurb;

      // Brushed concrete driveway apron with flared curb cut
      const drvGrad = ctx.createLinearGradient(apronX, topY, apronX + apronW, topY);
      drvGrad.addColorStop(0, '#CBD5E1');
      drvGrad.addColorStop(0.5, '#DCE4EC');
      drvGrad.addColorStop(1, '#CBD5E1');

      ctx.fillStyle = drvGrad;
      ctx.beginPath();
      if (isTop) {
        ctx.moveTo(apronX + 1, 0);
        ctx.lineTo(apronX + apronW - 1, 0);
        ctx.lineTo(apronX + apronW + 1.5, totalDriveH);
        ctx.lineTo(apronX - 1.5, totalDriveH);
      } else {
        ctx.moveTo(apronX - 1.5, yCurb);
        ctx.lineTo(apronX + apronW + 1.5, yCurb);
        ctx.lineTo(apronX + apronW - 1, yCurb + totalDriveH);
        ctx.lineTo(apronX + 1, yCurb + totalDriveH);
      }
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      if (wingPx > 0.5) {
        fillRoundedRect(ctx, x1, yCurb, wingPx, hCurb, 0.8, '#F97316');
        fillRoundedRect(ctx, apronX + apronW, yCurb, wingPx, hCurb, 0.8, '#F97316');
      }

      drawSmoothHatchZone(
        ctx,
        x1 + 0.5,
        yBay + 3,
        Math.max(1, w - 1),
        hBay - 6,
        'rgba(124, 45, 18, 0.22)',
        'rgba(251, 146, 60, 0.58)',
        8,
        2.5
      );
      break;
    }

    case 'alley_junction': {
      const wingPx = Math.min(w * 0.35, (rules.alleyBufferEachSideM / L) * roadW);
      const throatX = x1 + wingPx;
      const throatW = Math.max(3, w - wingPx * 2);
      const topY = isTop ? 0 : yCurb;
      const totalH = hBoulevard + hSidewalk + hCurb;

      // Asphalt alley throat branching to rear lane
      ctx.fillStyle = '#262E38';
      ctx.fillRect(throatX, topY, throatW, totalH);

      if (throatW >= 8) {
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(throatX + throatW * 0.28, topY);
        ctx.lineTo(throatX + throatW * 0.28, topY + totalH);
        ctx.moveTo(throatX + throatW * 0.72, topY);
        ctx.lineTo(throatX + throatW * 0.72, topY + totalH);
        ctx.stroke();
      }

      if (wingPx > 0.5) {
        fillRoundedRect(ctx, x1, yCurb, wingPx, hCurb, 0.8, '#EF4444');
        fillRoundedRect(ctx, throatX + throatW, yCurb, wingPx, hCurb, 0.8, '#EF4444');
      }

      drawSmoothHatchZone(
        ctx,
        x1 + 0.5,
        yBay + 3,
        Math.max(1, w - 1),
        hBay - 6,
        'rgba(76, 29, 149, 0.24)',
        'rgba(192, 132, 252, 0.62)',
        7.5,
        2.5
      );

      if (w >= 32) {
        drawRoadStencilLabel(ctx, 'ALLEY', cx, yBay + hBay / 2, '#E9D5FF', 8);
      }
      break;
    }

    case 'intersection_setback': {
      fillRoundedRect(ctx, x1, yCurb, w, hCurb, 1, '#F59E0B');
      drawSmoothHatchZone(
        ctx,
        x1 + 0.5,
        yBay + 3,
        Math.max(1, w - 1),
        hBay - 6,
        'rgba(51, 65, 85, 0.36)',
        'rgba(148, 163, 184, 0.58)',
        7,
        2.5
      );

      // ADA Tactile Yellow Curb Ramp Pad with miniature domes
      const atStart = r.startM < 1;
      const rampW = Math.min(8, w);
      const rampX = atStart ? x1 : x2 - rampW;
      const rampY = isTop ? yCurb - 4.5 : yCurb + hCurb;
      fillRoundedRect(ctx, rampX, rampY, rampW, 4.5, 1, '#FACC15');
      break;
    }

    case 'no_parking_zone': {
      fillRoundedRect(ctx, x1, yCurb, w, hCurb, 1, '#EF4444');
      drawSmoothHatchZone(
        ctx,
        x1 + 0.5,
        yBay + 2,
        Math.max(1, w - 1),
        hBay - 4,
        'rgba(153, 27, 27, 0.32)',
        'rgba(248, 113, 113, 0.65)',
        7,
        3
      );
      break;
    }

    case 'snow_windrow': {
      fillRoundedRect(ctx, x1, yCurb, w, hCurb, 1, '#7DD3FC');
      drawSmoothHatchZone(
        ctx,
        x1 + 0.4,
        yBay + 2,
        Math.max(1, w - 0.8),
        hBay - 4,
        'rgba(14, 116, 144, 0.28)',
        'rgba(186, 230, 253, 0.72)',
        6.5,
        3
      );
      drawSnowWindrowPile(ctx, x1, yBay + 1, w, hBay - 2, isTop);
      if (w >= 34) {
        drawRoadStencilLabel(
          ctx,
          'SNOW',
          cx,
          isTop ? yBay + hBay * 0.78 : yBay + hBay * 0.22,
          '#E0F2FE',
          7.5
        );
      }
      break;
    }
  }

  ctx.restore();
}

// Draws a modern road-paint speed limit medallion + directional lane arrow
function drawRoadSpeedShield(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  speedKmh: number
) {
  ctx.save();
  fillRoundedRect(ctx, cx - 14, cy - 8, 28, 16, 8, 'rgba(226, 232, 240, 0.12)');
  strokeRoundedRect(ctx, cx - 14, cy - 8, 28, 16, 8, 'rgba(226, 232, 240, 0.34)', 1.2);
  ctx.font = '700 9.5px "JetBrains Mono", monospace';
  ctx.fillStyle = 'rgba(226, 232, 240, 0.52)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${speedKmh}`, cx, cy + 0.5);
  ctx.restore();
}

function drawModernLaneArrow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  pointingRight: boolean
) {
  ctx.save();
  ctx.fillStyle = 'rgba(226, 232, 240, 0.32)';
  const dir = pointingRight ? 1 : -1;
  ctx.beginPath();
  ctx.moveTo(cx - 8 * dir, cy - 1.6);
  ctx.lineTo(cx + 2 * dir, cy - 1.6);
  ctx.lineTo(cx + 2 * dir, cy - 4.5);
  ctx.lineTo(cx + 9 * dir, cy);
  ctx.lineTo(cx + 2 * dir, cy + 4.5);
  ctx.lineTo(cx + 2 * dir, cy + 1.6);
  ctx.lineTo(cx - 8 * dir, cy + 1.6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// Renders one full street block (Top/Left Curb + Two-Way Roadway + Bottom/Right Curb) in modern mobile app game style
export function renderFullBlockRetroScene(
  ctx: CanvasRenderingContext2D,
  logicalW: number,
  logicalH: number,
  block: EvaluatedBlock,
  rules: RuleConfig,
  packingMode: CurbPackingMode,
  activeSide: 'left' | 'right',
  selectedIslandIdx: number,
  firstCarAnalysis: FirstCarPlacementAnalysis | null
): HoverHitRegion[] {
  const hits: HoverHitRegion[] = [];
  const rng = createSeededRng(block.id);
  const L = Math.max(10, block.lengthM);

  // Horizontal layout: 26px intersection crosswalk approaches on left & right ends
  const crossWalkW = 26;
  const roadX0 = crossWalkW;
  const roadW = Math.max(100, logicalW - crossWalkW * 2);

  // Proportional vertical bands
  const boulH = Math.round(logicalH * 0.11);
  const swH = Math.round(logicalH * 0.068);
  const curbH = Math.max(4, Math.round(logicalH * 0.022));
  const bayH = Math.round(logicalH * 0.165);

  const topBoulY = 0;
  const topSwY = topBoulY + boulH;
  const topCurbY = topSwY + swH;
  const topBayY = topCurbY + curbH;

  const botBoulY = logicalH - boulH;
  const botSwY = botBoulY - swH;
  const botCurbY = botSwY - curbH;
  const botBayY = botCurbY - bayH;
  const roadCenterY = (topBayY + bayH + botBayY) / 2;

  const isWinter = rules.seasonMode === 'winter';

  // 1. Smooth Modern Asphalt Roadway Surface (wet winter slate + bladed corridor in Winter Mode)
  const roadGrad = ctx.createLinearGradient(0, topBayY, 0, botCurbY);
  if (isWinter) {
    roadGrad.addColorStop(0, '#334155');
    roadGrad.addColorStop(0.2, '#283342');
    roadGrad.addColorStop(0.5, '#222B38');
    roadGrad.addColorStop(0.8, '#283342');
    roadGrad.addColorStop(1, '#334155');
  } else {
    roadGrad.addColorStop(0, '#2B333D');
    roadGrad.addColorStop(0.22, '#343E4A');
    roadGrad.addColorStop(0.5, '#2E3742');
    roadGrad.addColorStop(0.78, '#343E4A');
    roadGrad.addColorStop(1, '#2B333D');
  }
  ctx.fillStyle = roadGrad;
  ctx.fillRect(0, topBayY, logicalW, botCurbY - topBayY);

  // In Winter Mode, render continuous bladed curb snow-shelf edges scaled by winterClearedWidthM
  if (isWinter) {
    const clearFrac = Math.min(1, Math.max(0, (8.8 - rules.winterClearedWidthM) / 3.8));
    const shelfPx = Math.round(3 + clearFrac * (bayH * 0.28));

    const topShelfGrad = ctx.createLinearGradient(0, topBayY, 0, topBayY + shelfPx);
    topShelfGrad.addColorStop(0, 'rgba(241, 245, 249, 0.82)');
    topShelfGrad.addColorStop(0.65, 'rgba(186, 230, 253, 0.42)');
    topShelfGrad.addColorStop(1, 'rgba(186, 230, 253, 0)');
    ctx.fillStyle = topShelfGrad;
    ctx.fillRect(roadX0, topBayY, roadW, shelfPx);

    const botShelfGrad = ctx.createLinearGradient(0, botCurbY - shelfPx, 0, botCurbY);
    botShelfGrad.addColorStop(0, 'rgba(186, 230, 253, 0)');
    botShelfGrad.addColorStop(0.35, 'rgba(186, 230, 253, 0.42)');
    botShelfGrad.addColorStop(1, 'rgba(241, 245, 249, 0.82)');
    ctx.fillStyle = botShelfGrad;
    ctx.fillRect(roadX0, botCurbY - shelfPx, roadW, shelfPx);
  }

  // Subtle travel-lane tire wear / snow-plow blade tracks
  const wbLaneMid = (topBayY + bayH + roadCenterY) / 2;
  const ebLaneMid = (roadCenterY + botBayY) / 2;
  ctx.fillStyle = isWinter ? 'rgba(15, 23, 42, 0.26)' : 'rgba(15, 23, 34, 0.16)';
  ctx.fillRect(0, wbLaneMid - 7, logicalW, 4);
  ctx.fillRect(0, wbLaneMid + 3, logicalW, 4);
  ctx.fillRect(0, ebLaneMid - 7, logicalW, 4);
  ctx.fillRect(0, ebLaneMid + 3, logicalW, 4);

  // 2. Boulevards (Lush Sunlit Grass in Summer vs. Crisp Snowpack in Winter)
  for (const by of [topBoulY, botBoulY]) {
    const turfGrad = ctx.createLinearGradient(0, by, 0, by + boulH);
    if (isWinter) {
      turfGrad.addColorStop(0, '#F1F7FC');
      turfGrad.addColorStop(1, '#D5E5F2');
    } else {
      turfGrad.addColorStop(0, '#46A05B');
      turfGrad.addColorStop(1, '#368248');
    }
    ctx.fillStyle = turfGrad;
    ctx.fillRect(0, by, logicalW, boulH);

    // Subtle diagonal lawn mowing stripes or winter snowdrift contours
    ctx.fillStyle = isWinter ? 'rgba(255, 255, 255, 0.38)' : 'rgba(255, 255, 255, 0.045)';
    for (let sx = -boulH; sx < logicalW; sx += 28) {
      ctx.beginPath();
      ctx.moveTo(sx, by + boulH);
      ctx.lineTo(sx + 14, by + boulH);
      ctx.lineTo(sx + 22, by);
      ctx.lineTo(sx + 8, by);
      ctx.closePath();
      ctx.fill();
    }
  }

  // 3. Brushed Concrete Sidewalks (or Boulevard Shoulder when absent)
  const drawSidewalkBand = (sy: number, hasSidewalk: boolean) => {
    if (hasSidewalk) {
      const swGrad = ctx.createLinearGradient(0, sy, 0, sy + swH);
      swGrad.addColorStop(0, isWinter ? '#E2EBF3' : '#F1F5F9');
      swGrad.addColorStop(1, isWinter ? '#CBD8E4' : '#DCE4EC');
      ctx.fillStyle = swGrad;
      ctx.fillRect(0, sy, logicalW, swH);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      for (let jx = roadX0; jx < roadX0 + roadW; jx += 16) {
        ctx.moveTo(jx, sy);
        ctx.lineTo(jx, sy + swH);
      }
      ctx.stroke();
    } else {
      const shGrad = ctx.createLinearGradient(0, sy, 0, sy + swH);
      if (isWinter) {
        shGrad.addColorStop(0, '#E5EFF8');
        shGrad.addColorStop(1, '#C9DDF0');
      } else {
        shGrad.addColorStop(0, '#3F9152');
        shGrad.addColorStop(1, '#337A44');
      }
      ctx.fillStyle = shGrad;
      ctx.fillRect(0, sy, logicalW, swH);
    }
  };
  drawSidewalkBand(topSwY, block.leftCurb.hasSidewalk);
  drawSidewalkBand(botSwY, block.rightCurb.hasSidewalk);

  // 4. 3D Beveled Concrete Curb Stones + Gutter Ambient Occlusion
  const drawBaseCurb = (cy: number, isTop: boolean) => {
    const cGrad = ctx.createLinearGradient(0, cy, 0, cy + curbH);
    if (isTop) {
      cGrad.addColorStop(0, isWinter ? '#F8FAFC' : '#E2E8F0');
      cGrad.addColorStop(0.65, isWinter ? '#DCE8F2' : '#CBD5E1');
      cGrad.addColorStop(1, '#94A3B8');
    } else {
      cGrad.addColorStop(0, '#94A3B8');
      cGrad.addColorStop(0.35, isWinter ? '#DCE8F2' : '#CBD5E1');
      cGrad.addColorStop(1, isWinter ? '#F8FAFC' : '#E2E8F0');
    }
    ctx.fillStyle = cGrad;
    ctx.fillRect(0, cy, logicalW, curbH);

    // Gutter shadow
    const aoY = isTop ? cy + curbH : cy - 5;
    const aoGrad = ctx.createLinearGradient(0, aoY, 0, aoY + 5);
    if (isTop) {
      aoGrad.addColorStop(0, 'rgba(15, 23, 42, 0.32)');
      aoGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    } else {
      aoGrad.addColorStop(0, 'rgba(15, 23, 42, 0)');
      aoGrad.addColorStop(1, 'rgba(15, 23, 42, 0.32)');
    }
    ctx.fillStyle = aoGrad;
    ctx.fillRect(0, aoY, logicalW, 5);
  };
  drawBaseCurb(topCurbY, true);
  drawBaseCurb(botCurbY, false);

  // 5. Cross-Street Intersection Approaches & Rounded Continental Crosswalks
  ctx.fillStyle = '#2B333D';
  ctx.fillRect(0, 0, crossWalkW - 5, topCurbY);
  ctx.fillRect(logicalW - crossWalkW + 5, 0, crossWalkW - 5, topCurbY);
  ctx.fillRect(0, botCurbY + curbH, crossWalkW - 5, logicalH - (botCurbY + curbH));
  ctx.fillRect(
    logicalW - crossWalkW + 5,
    botCurbY + curbH,
    crossWalkW - 5,
    logicalH - (botCurbY + curbH)
  );

  for (let zy = topBayY + 6; zy < botCurbY - 8; zy += 11) {
    fillRoundedRect(ctx, 5, zy, 14, 5.5, 1.8, 'rgba(248, 250, 252, 0.88)');
    fillRoundedRect(ctx, logicalW - 19, zy, 14, 5.5, 1.8, 'rgba(248, 250, 252, 0.88)');
  }
  // White stop lines
  fillRoundedRect(
    ctx,
    crossWalkW - 3,
    roadCenterY + 3,
    2.5,
    botCurbY - roadCenterY - 6,
    1,
    'rgba(248, 250, 252, 0.85)'
  );
  fillRoundedRect(
    ctx,
    logicalW - crossWalkW + 0.5,
    topBayY + 3,
    2.5,
    roadCenterY - topBayY - 6,
    1,
    'rgba(248, 250, 252, 0.85)'
  );

  // 6. Dashed Yellow Centreline, Parking-Lane Guide Dots, Speed Medallions & Lane Arrows
  for (let cx = crossWalkW + 8; cx < logicalW - crossWalkW - 14; cx += 24) {
    fillRoundedRect(ctx, cx, roadCenterY - 1.3, 13, 2.6, 1.3, '#FBBF24');
  }

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 6]);
  ctx.beginPath();
  ctx.moveTo(roadX0, topBayY + bayH);
  ctx.lineTo(roadX0 + roadW, topBayY + bayH);
  ctx.moveTo(roadX0, botBayY);
  ctx.lineTo(roadX0 + roadW, botBayY);
  ctx.stroke();
  ctx.setLineDash([]);

  const midX = logicalW / 2;
  if (roadW >= 220) {
    drawRoadSpeedShield(ctx, midX - 54, wbLaneMid, block.speedLimitKmh);
    drawRoadSpeedShield(ctx, midX + 54, ebLaneMid, block.speedLimitKmh);
    drawModernLaneArrow(ctx, roadX0 + roadW * 0.24, wbLaneMid, false);
    drawModernLaneArrow(ctx, roadX0 + roadW * 0.76, wbLaneMid, false);
    drawModernLaneArrow(ctx, roadX0 + roadW * 0.24, ebLaneMid, true);
    drawModernLaneArrow(ctx, roadX0 + roadW * 0.76, ebLaneMid, true);
  } else {
    drawRoadSpeedShield(ctx, midX, roadCenterY, block.speedLimitKmh);
  }

  // 7. Render Both Curb Faces Strictly Matched 1:1 to Curb Solver Math
  const renderCurbSide = (curb: CurbSideEvaluation, isTop: boolean) => {
    const yBoul = isTop ? topBoulY : botBoulY;
    const ySw = isTop ? topSwY : botSwY;
    const yCurb = isTop ? topCurbY : botCurbY;
    const yBay = isTop ? topBayY : botBayY;
    const facingRight = !isTop;

    // Plant stylized boulevard trees along clear stretches (avoiding driveways, alleys, shelters, hydrants)
    for (let m = 11; m < L - 11; m += 18) {
      const jitterM = (rng() - 0.5) * 3;
      const testM = m + jitterM;
      const collides = curb.rawRestrictions.some(
        (r) => r.type !== 'snow_windrow' && testM >= r.startM - 3.2 && testM <= r.endM + 3.2
      );
      if (!collides) {
        const tx = roadX0 + (testM / L) * roadW;
        const ty = isTop ? yBoul + boulH * 0.46 : yBoul + boulH * 0.54;
        drawModernBoulevardTree(ctx, tx, ty, Math.min(9.5, boulH * 0.38), isWinter);
      }
    }

    // A. Render all statutory no-parking restriction zones & furniture (clipped strictly to [startM, endM])
    for (const r of curb.rawRestrictions) {
      drawRestrictionFeature(
        ctx,
        r,
        L,
        roadX0,
        roadW,
        rules,
        isTop,
        yBoul,
        boulH,
        ySw,
        swH,
        yCurb,
        curbH,
        yBay,
        bayH
      );

      const rx = roadX0 + (r.startM / L) * roadW;
      const rw = Math.max(2, ((r.endM - r.startM) / L) * roadW);
      hits.push({
        x: rx,
        y: isTop ? 0 : yBay,
        w: rw,
        h: boulH + swH + curbH + bayH,
        side: curb.side,
        kind: 'restriction',
        title: `${curb.compassLabel} · ${r.label}`,
        subtitle: `${r.startM.toFixed(1)}m–${r.endM.toFixed(1)}m (${r.lengthM.toFixed(1)}m No Parking)`,
      });
    }

    // B. Render Available Legal Parking Bays & Modern Top-Down Vehicles Matched 1:1 to Math
    const stallUnitM =
      packingMode === 'conservative_10_5m'
        ? rules.conservativeStallLengthM
        : rules.designStallLengthM;

    const carLenM = Math.min(5.1, rules.designStallLengthM * 0.76);
    const carH = Math.max(12, Math.min(22, bayH * 0.52));
    const carY = yBay + (bayH - carH) / 2;

    curb.usableIslands.forEach((isl, idx) => {
      const ix1 = roadX0 + (isl.startM / L) * roadW;
      const ix2 = Math.max(ix1 + 1, roadX0 + (isl.endM / L) * roadW);
      const iw = ix2 - ix1;

      const isActiveFirstCarIsland =
        packingMode === 'renyi_first_car' &&
        activeSide === curb.side &&
        idx === selectedIslandIdx;

      const activeStallCount =
        packingMode === 'conservative_10_5m'
          ? isl.conservativeStalls10_5m
          : isl.designStalls7m;

      if (activeStallCount === 0) {
        // Stranded curb fragment (< active stall length): amber diagonal stripes, 0 cars
        drawSmoothHatchZone(
          ctx,
          ix1 + 0.4,
          yBay + 3,
          Math.max(1, iw - 0.8),
          bayH - 6,
          'rgba(180, 83, 9, 0.20)',
          'rgba(251, 191, 36, 0.55)',
          7,
          3
        );
      } else {
        // Clean emerald curb-lip accent along usable island
        fillRoundedRect(
          ctx,
          ix1,
          isTop ? yCurb + curbH - 2 : yCurb,
          iw,
          2,
          0.8,
          '#10B981'
        );

        if (isActiveFirstCarIsland && firstCarAnalysis) {
          fillRoundedRect(
            ctx,
            ix1,
            yBay + 2,
            iw,
            bayH - 4,
            3.5,
            'rgba(16, 185, 129, 0.22)'
          );
        } else {
          // Bright emerald bay strictly over the exact fitted stalls [isl.startM .. usedEndM]
          const usedEndM = Math.min(isl.endM, isl.startM + activeStallCount * stallUnitM);
          const usedX2 = Math.max(ix1 + 1, roadX0 + (usedEndM / L) * roadW);
          const usedW = usedX2 - ix1;

          fillRoundedRect(
            ctx,
            ix1,
            yBay + 2,
            usedW,
            bayH - 4,
            3.5,
            'rgba(16, 185, 129, 0.25)'
          );
          strokeRoundedRect(
            ctx,
            ix1 + 0.5,
            yBay + 2.5,
            Math.max(1, usedW - 1),
            bayH - 5,
            3,
            'rgba(167, 243, 208, 0.55)',
            1
          );

          // Leftover sub-stall remainder (< stallUnitM) shaded in amber stripes so math is transparent
          const remM = isl.endM - usedEndM;
          if (remM > 0.15 && ix2 > usedX2 + 1.5) {
            drawSmoothHatchZone(
              ctx,
              usedX2 + 0.5,
              yBay + 3.5,
              ix2 - usedX2 - 1,
              bayH - 7,
              'rgba(180, 83, 9, 0.18)',
              'rgba(251, 191, 36, 0.52)',
              6.5,
              2.5
            );
          }
        }
      }

      if (isActiveFirstCarIsland) {
        strokeRoundedRect(
          ctx,
          ix1 + 1,
          yBay + 1.5,
          Math.max(2, iw - 2),
          bayH - 3,
          4,
          '#FBBF24',
          1.8
        );
      }

      const activeModeLabel =
        packingMode === 'conservative_10_5m'
          ? `Fits ${isl.conservativeStalls10_5m} Everyday (${rules.conservativeStallLengthM}m) cars`
          : `Fits ${isl.designStalls7m} On-Paper (${rules.designStallLengthM}m) / ${isl.conservativeStalls10_5m} Everyday (${rules.conservativeStallLengthM}m) cars`;

      hits.push({
        x: ix1,
        y: yBay,
        w: iw,
        h: bayH,
        side: curb.side,
        kind: 'island',
        islandIndex: idx,
        title: `${curb.compassLabel} · Open Curb Space #${isl.index} (${isl.lengthM.toFixed(1)}m)`,
        subtitle:
          activeStallCount > 0
            ? `${activeModeLabel} (${isl.startM.toFixed(1)}m–${isl.endM.toFixed(1)}m) — Click to select`
            : `Too short (${isl.lengthM.toFixed(1)}m < ${stallUnitM}m) — 0 legal spaces fit`,
      });

      // Helper to place a vehicle strictly inside its exact [slotStartM, slotStartM + slotSpanM] stall box
      const drawCarInStall = (
        slotStartM: number,
        slotSpanM: number,
        variantIdx: number,
        isHero: boolean,
        showFullBox: boolean
      ) => {
        const sx1 = roadX0 + (slotStartM / L) * roadW;
        const sx2 = Math.max(sx1 + 2.8, roadX0 + ((slotStartM + slotSpanM) / L) * roadW);
        const stallPxW = sx2 - sx1;

        // Crisp painted stall divider tick
        ctx.strokeStyle = isHero ? '#FBBF24' : 'rgba(209, 250, 229, 0.65)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sx2, yBay + 4);
        ctx.lineTo(sx2, yBay + bayH - 4);
        ctx.stroke();

        if (showFullBox && stallPxW >= 6) {
          strokeRoundedRect(
            ctx,
            sx1 + 0.6,
            yBay + 3,
            stallPxW - 1.2,
            bayH - 6,
            2.5,
            isHero ? '#FBBF24' : 'rgba(167, 243, 208, 0.5)',
            isHero ? 1.3 : 0.9
          );
        }

        const idealCarW = (carLenM / L) * roadW;
        const maxFitW = Math.max(2.5, stallPxW - 2.2);
        const cw = Math.min(maxFitW, Math.max(2.5, idealCarW));
        const cx = sx1 + (stallPxW - cw) / 2;

        drawRetroTopDownCar(ctx, cx, carY, cw, carH, facingRight, variantIdx, isHero);
      };

      if (
        isActiveFirstCarIsland &&
        firstCarAnalysis &&
        isl.lengthM + 1e-4 >= rules.designStallLengthM
      ) {
        // 1. Shade exact stranded gaps (< 1 car length) in amber diagonal stripes
        if (firstCarAnalysis.wastedLeftM > 0.15) {
          const wStartM = isl.startM + firstCarAnalysis.leftCarsCount * rules.designStallLengthM;
          const wEndM = isl.startM + firstCarAnalysis.firstCarStartM;
          const wx1 = roadX0 + (wStartM / L) * roadW;
          const wx2 = roadX0 + (wEndM / L) * roadW;
          if (wx2 > wx1 + 1.5) {
            drawSmoothHatchZone(
              ctx,
              wx1 + 0.4,
              yBay + 3.5,
              wx2 - wx1 - 0.8,
              bayH - 7,
              'rgba(245, 158, 11, 0.20)',
              '#FBBF24',
              6.5,
              2.5
            );
          }
        }
        if (firstCarAnalysis.wastedRightM > 0.15) {
          const wStartM =
            isl.startM +
            firstCarAnalysis.firstCarEndM +
            firstCarAnalysis.rightCarsCount * rules.designStallLengthM;
          const wx1 = roadX0 + (wStartM / L) * roadW;
          const wx2 = roadX0 + (isl.endM / L) * roadW;
          if (wx2 > wx1 + 1.5) {
            drawSmoothHatchZone(
              ctx,
              wx1 + 0.4,
              yBay + 3.5,
              wx2 - wx1 - 0.8,
              bayH - 7,
              'rgba(245, 158, 11, 0.20)',
              '#FBBF24',
              6.5,
              2.5
            );
          }
        }

        // 2. Car #1 bumper dead-zone rail along curb lip
        for (const dz of firstCarAnalysis.deadZoneIntervals) {
          const dzX = ix1 + (dz.startM / isl.lengthM) * iw;
          const dzW = Math.max(1.5, ((dz.endM - dz.startM) / isl.lengthM) * iw);
          fillRoundedRect(
            ctx,
            dzX,
            isTop ? yCurb + curbH - 2.5 : yCurb,
            dzW,
            2.5,
            1,
            '#F59E0B'
          );
        }

        // 3. Exact Left Gap vehicles
        for (let c = 0; c < firstCarAnalysis.leftCarsCount; c++) {
          drawCarInStall(
            isl.startM + c * rules.designStallLengthM,
            rules.designStallLengthM,
            idx * 7 + c + 1,
            false,
            true
          );
        }

        // 4. Exact Right Gap vehicles
        for (let c = 0; c < firstCarAnalysis.rightCarsCount; c++) {
          drawCarInStall(
            isl.startM + firstCarAnalysis.firstCarEndM + c * rules.designStallLengthM,
            rules.designStallLengthM,
            idx * 11 + c + 3,
            false,
            true
          );
        }

        // 5. Hero Car #1
        drawCarInStall(
          isl.startM + firstCarAnalysis.firstCarStartM,
          rules.designStallLengthM,
          0,
          true,
          true
        );
      } else {
        for (let c = 0; c < activeStallCount; c++) {
          drawCarInStall(
            isl.startM + c * stallUnitM,
            stallUnitM,
            idx * 5 + c + (isTop ? 0 : 2),
            false,
            packingMode === 'conservative_10_5m'
          );
        }
      }
    });
  };

  renderCurbSide(block.leftCurb, true);
  renderCurbSide(block.rightCurb, false);

  return hits;
}

export interface LabArrivalCar {
  slotStartM: number;
  variantIdx: number;
  isHero: boolean;
  arrivalOrder: number;
  progress: number;
}

export interface LabArrivalAnimationState {
  active: boolean;
  cars: LabArrivalCar[];
  allParked: boolean;
}

// Renders a zoomed-in single-curb modern mobile-game scene for the Rényi Parking Lab & First-Car close-up
export function renderSingleCurbLabScene(
  ctx: CanvasRenderingContext2D,
  logicalW: number,
  logicalH: number,
  islandLengthM: number,
  rules: RuleConfig,
  placement: FirstCarPlacementAnalysis,
  arrivalState?: LabArrivalAnimationState
) {
  const L = Math.max(0.5, islandLengthM);
  const REFERENCE_STREET_M = 65;
  const capW = 12; // Small no-parking hydrant/end cap immediately flanking the open curb
  const minParkEdgePx = 28; // Guarantees visible green parks even at full 65m curb length
  const minSideMargin = minParkEdgePx + capW;
  const maxStreetSpanW = Math.max(120, logicalW - minSideMargin * 2);
  const scaleSpanM = Math.max(REFERENCE_STREET_M, L);
  const pxPerM = maxStreetSpanW / scaleSpanM;

  const usableW = Math.max(12, L * pxPerM);
  const curbStartX = (logicalW - usableW) / 2;
  const curbEndX = curbStartX + usableW;

  const boulH = Math.round(logicalH * 0.17);
  const swH = Math.round(logicalH * 0.13);
  const curbH = Math.max(4, Math.round(logicalH * 0.045));
  const bayY = boulH + swH + curbH;
  const bayH = Math.round(logicalH * 0.39);
  const laneY = bayY + bayH;

  const isWinter = rules.seasonMode === 'winter';

  // 1. Sunlit Grass or Winter Snowpack Boulevard + Stylized Trees behind centered pocket
  const turfGrad = ctx.createLinearGradient(0, 0, 0, boulH);
  if (isWinter) {
    turfGrad.addColorStop(0, '#F1F7FC');
    turfGrad.addColorStop(1, '#D5E5F2');
  } else {
    turfGrad.addColorStop(0, '#46A05B');
    turfGrad.addColorStop(1, '#368248');
  }
  ctx.fillStyle = turfGrad;
  ctx.fillRect(0, 0, logicalW, boulH);

  if (usableW >= 180) {
    drawModernBoulevardTree(
      ctx,
      curbStartX + usableW * 0.2,
      boulH * 0.45,
      Math.min(10, boulH * 0.44),
      isWinter
    );
    drawModernBoulevardTree(
      ctx,
      curbStartX + usableW * 0.8,
      boulH * 0.45,
      Math.min(10, boulH * 0.44),
      isWinter
    );
  }

  // 2. Brushed Concrete Sidewalk
  const swGrad = ctx.createLinearGradient(0, boulH, 0, boulH + swH);
  swGrad.addColorStop(0, isWinter ? '#E2EBF3' : '#F1F5F9');
  swGrad.addColorStop(1, isWinter ? '#CBD8E4' : '#DCE4EC');
  ctx.fillStyle = swGrad;
  ctx.fillRect(0, boulH, logicalW, swH);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  for (let sx = 0; sx < logicalW; sx += 18) {
    ctx.moveTo(sx, boulH);
    ctx.lineTo(sx, boulH + swH);
  }
  ctx.stroke();

  // 3. Beveled Curb Stone + Bookend Exclusion Caps flanking the centered curb pocket
  ctx.fillStyle = isWinter ? '#E2ECF5' : '#CBD5E1';
  ctx.fillRect(0, boulH + swH, logicalW, curbH);

  const leftCapX = curbStartX - capW;
  const rightCapX = curbEndX;

  fillRoundedRect(
    ctx,
    leftCapX,
    boulH + swH,
    capW,
    curbH,
    1,
    isWinter ? '#38BDF8' : '#EF4444'
  );
  fillRoundedRect(
    ctx,
    rightCapX,
    boulH + swH,
    capW,
    curbH,
    1,
    isWinter ? '#38BDF8' : '#EF4444'
  );

  // 4. Asphalt Roadway + Gutter Shadow (full 65m-scale street width)
  const roadGrad = ctx.createLinearGradient(0, bayY, 0, logicalH);
  roadGrad.addColorStop(0, isWinter ? '#334155' : '#2C343F');
  roadGrad.addColorStop(0.5, isWinter ? '#283342' : '#343E4B');
  roadGrad.addColorStop(1, isWinter ? '#222B38' : '#2B333D');
  ctx.fillStyle = roadGrad;
  ctx.fillRect(0, bayY, logicalW, logicalH - bayY);

  const aoGrad = ctx.createLinearGradient(0, bayY, 0, bayY + 5);
  aoGrad.addColorStop(0, 'rgba(15, 23, 42, 0.34)');
  aoGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = aoGrad;
  ctx.fillRect(0, bayY, logicalW, 5);

  // 4b. Two Green Parks flanking the centered curb pocket (from top down to roadway laneY)
  const drawFlankingGreenPark = (px: number, pw: number, side: 'left' | 'right') => {
    if (pw <= 1) return;
    const parkH = laneY;
    ctx.save();
    ctx.beginPath();
    ctx.rect(px, 0, pw, parkH);
    ctx.clip();

    const parkGrad = ctx.createLinearGradient(0, 0, 0, parkH);
    if (isWinter) {
      parkGrad.addColorStop(0, '#DCEAF5');
      parkGrad.addColorStop(1, '#BED5E6');
    } else {
      parkGrad.addColorStop(0, '#4CAE63');
      parkGrad.addColorStop(1, '#2E7D44');
    }
    ctx.fillStyle = parkGrad;
    ctx.fillRect(px, 0, pw, parkH);

    // Subtle mowed lawn stripes
    ctx.fillStyle = isWinter ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.08)';
    for (let sx = px; sx < px + pw; sx += 28) {
      ctx.fillRect(sx, 0, 14, parkH);
    }

    // Beveled concrete park edge along the street lane & inner cap boundary
    ctx.fillStyle = isWinter ? '#E2ECF5' : '#CBD5E1';
    ctx.fillRect(px, parkH - curbH, pw, curbH);
    const innerEdgeX = side === 'left' ? px + pw - 3 : px;
    ctx.fillRect(innerEdgeX, 0, 3, parkH);

    // Stylized park trees distributed cleanly inside the park area
    const treePad = 8;
    const innerW = Math.max(0, pw - treePad * 2);
    if (innerW >= 14) {
      const cols = Math.max(1, Math.min(6, Math.floor(innerW / 44)));
      const treeR = Math.min(12, Math.max(6.5, parkH * 0.1));
      for (let i = 0; i < cols; i++) {
        const tx = px + treePad + ((i + 0.5) / cols) * innerW;
        const tyTop = parkH * (i % 2 === 0 ? 0.28 : 0.36);
        const tyBot = parkH * (i % 2 === 0 ? 0.66 : 0.58);
        drawModernBoulevardTree(ctx, tx, tyTop, treeR, isWinter);
        if (parkH >= 90) {
          drawModernBoulevardTree(ctx, tx, tyBot, treeR * 0.92, isWinter);
        }
      }
    }

    // Crisp "GREEN PARK" label when park is wide enough
    if (pw >= 74) {
      ctx.font = '700 9.5px "Open Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = isWinter ? 'rgba(14, 39, 48, 0.78)' : 'rgba(255, 255, 255, 0.9)';
      ctx.fillText('GREEN PARK', px + pw / 2, parkH - curbH - 4);
    }

    ctx.restore();
  };

  drawFlankingGreenPark(0, leftCapX, 'left');
  drawFlankingGreenPark(rightCapX + capW, Math.max(0, logicalW - (rightCapX + capW)), 'right');

  // Upstream & downstream hatched exclusion caps (plus winter snow windrow flares when Winter Mode is active)
  drawSmoothHatchZone(
    ctx,
    leftCapX + 0.5,
    bayY + 2,
    capW - 1,
    bayH - 4,
    isWinter ? 'rgba(14, 116, 144, 0.28)' : 'rgba(185, 28, 28, 0.28)',
    isWinter ? 'rgba(186, 230, 253, 0.72)' : 'rgba(248, 113, 113, 0.65)',
    7,
    3
  );
  drawSmoothHatchZone(
    ctx,
    rightCapX + 0.5,
    bayY + 2,
    capW - 1,
    bayH - 4,
    isWinter ? 'rgba(14, 116, 144, 0.28)' : 'rgba(185, 28, 28, 0.28)',
    isWinter ? 'rgba(186, 230, 253, 0.72)' : 'rgba(248, 113, 113, 0.65)',
    7,
    3
  );
  if (isWinter) {
    drawSnowWindrowPile(ctx, leftCapX + 1, bayY + 1, capW - 2, bayH - 2, true);
    drawSnowWindrowPile(ctx, rightCapX + 1, bayY + 1, capW - 2, bayH - 2, true);
  }
  drawPixelHydrant(ctx, leftCapX + capW * 0.5, boulH + swH * 0.5, 0.95);

  const canFitAny = L + 1e-4 >= rules.designStallLengthM;

  // 5. Open Unmarked Legal Curb Bay (centered at true 65m street scale)
  if (canFitAny) {
    fillRoundedRect(
      ctx,
      curbStartX,
      bayY + 2,
      usableW,
      bayH - 4,
      4,
      'rgba(16, 185, 129, 0.22)'
    );
    strokeRoundedRect(
      ctx,
      curbStartX + 0.5,
      bayY + 2.5,
      usableW - 1,
      bayH - 5,
      3.5,
      'rgba(167, 243, 208, 0.6)',
      1
    );
    fillRoundedRect(ctx, curbStartX, bayY - 2, usableW, 2, 0.8, '#10B981');
  } else {
    drawSmoothHatchZone(
      ctx,
      curbStartX + 0.5,
      bayY + 2.5,
      usableW - 1,
      bayH - 5,
      'rgba(180, 83, 9, 0.24)',
      '#FBBF24',
      7,
      3.5
    );
  }

  // Crisp scale ticks along the centered curb/sidewalk edge
  ctx.fillStyle = '#334155';
  ctx.font = '600 8.5px "JetBrains Mono", monospace';
  ctx.textBaseline = 'bottom';
  if (usableW >= 34) {
    ctx.textAlign = 'left';
    ctx.fillText('0m', curbStartX, boulH + swH - 1);
    ctx.textAlign = 'right';
    ctx.fillText(`${L.toFixed(1)}m`, curbEndX, boulH + swH - 1);
  }
  ctx.textAlign = 'center';
  const labelStepM = L > 40 ? 10 : 5;
  for (let m = 5; m < L - 0.5; m += 5) {
    const tx = curbStartX + (m / L) * usableW;
    ctx.fillRect(tx - 0.5, boulH + swH, 1, curbH);
    const distFromStart = tx - curbStartX;
    const distFromEnd = curbEndX - tx;
    if (m % labelStepM === 0 && swH >= 14 && distFromStart >= 24 && distFromEnd >= 28) {
      ctx.fillText(`${m}m`, tx, boulH + swH - 1);
    }
  }

  // Lane separator dashes & yellow centreline across the full street width
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(curbStartX, laneY);
  ctx.lineTo(curbEndX, laneY);
  ctx.stroke();
  ctx.setLineDash([]);

  for (let cx = 10; cx < logicalW - 10; cx += 26) {
    fillRoundedRect(ctx, cx, logicalH - 5.5, 14, 2.8, 1.4, '#FBBF24');
  }

  if (canFitAny) {
    const showWastedGaps = !arrivalState?.active || arrivalState.allParked;

    // Shade exact stranded gaps (< 1 Design stall) once settled
    if (showWastedGaps && placement.wastedLeftM > 0.15) {
      const wStartM = placement.leftCarsCount * rules.designStallLengthM;
      const wx1 = curbStartX + (wStartM / L) * usableW;
      const wx2 = curbStartX + (placement.firstCarStartM / L) * usableW;
      if (wx2 > wx1 + 1.5) {
        drawSmoothHatchZone(
          ctx,
          wx1 + 0.5,
          bayY + 4,
          wx2 - wx1 - 1,
          bayH - 8,
          'rgba(245, 158, 11, 0.20)',
          '#FBBF24',
          7,
          3
        );
      }
    }

    if (showWastedGaps && placement.wastedRightM > 0.15) {
      const wStartM =
        placement.firstCarEndM + placement.rightCarsCount * rules.designStallLengthM;
      const wx1 = curbStartX + (wStartM / L) * usableW;
      const wx2 = curbEndX;
      if (wx2 > wx1 + 1.5) {
        drawSmoothHatchZone(
          ctx,
          wx1 + 0.5,
          bayY + 4,
          wx2 - wx1 - 1,
          bayH - 8,
          'rgba(245, 158, 11, 0.20)',
          '#FBBF24',
          7,
          3
        );
      }
    }

    // Bumper Dead-Zone guide rail along curb lip
    for (const dz of placement.deadZoneIntervals) {
      const dx = curbStartX + (dz.startM / L) * usableW;
      const dw = Math.max(2, ((dz.endM - dz.startM) / L) * usableW);
      fillRoundedRect(ctx, dx, bayY - curbH, dw, curbH, 1.2, '#F59E0B');
    }

    const carLenM = Math.min(5.1, rules.designStallLengthM * 0.76);
    const carH = Math.max(15, Math.min(25, bayH * 0.56));
    const carY = bayY + (bayH - carH) / 2;

    const drawLabCarInStall = (
      slotStartM: number,
      variantIdx: number,
      isHero: boolean,
      progress = 1,
      arrivalOrder?: number
    ) => {
      const sx1 = curbStartX + (slotStartM / L) * usableW;
      const sx2 = Math.max(
        sx1 + 4,
        curbStartX + ((slotStartM + rules.designStallLengthM) / L) * usableW
      );
      const slotPxW = sx2 - sx1;

      const t = Math.max(0, Math.min(1, progress));
      const eased = 1 - Math.pow(1 - t, 3);

      // Reveal stall boundary once the arriving car enters its curb box
      if (t > 0.35) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, (t - 0.35) / 0.65);
        strokeRoundedRect(
          ctx,
          sx1 + 0.6,
          bayY + 3.5,
          slotPxW - 1.2,
          bayH - 7,
          3,
          isHero ? '#FBBF24' : 'rgba(209, 250, 229, 0.68)',
          isHero ? 1.5 : 1
        );
        ctx.restore();
      }

      const idealCarW = (carLenM / L) * usableW;
      const cw = Math.min(Math.max(4, slotPxW - 3), Math.max(4, idealCarW));
      const cx = sx1 + (slotPxW - cw) / 2;

      // Approach smoothly from the adjacent roadway lane into the parallel curb stall
      const laneOffsetY = (1 - eased) * Math.max(18, bayH * 0.62);
      const laneOffsetX = (1 - eased) * Math.min(24, cw * 0.45);
      const drawX = cx + laneOffsetX;
      const drawY = carY + laneOffsetY;

      ctx.save();
      ctx.globalAlpha = Math.min(1, t * 4);
      drawRetroTopDownCar(ctx, drawX, drawY, cw, carH, true, variantIdx, isHero);

      if (typeof arrivalOrder === 'number' && cw >= 14 && t >= 0.2) {
        const badgeR = Math.min(6.8, Math.max(4.8, cw * 0.14));
        const bx = drawX + cw * 0.5;
        const by = drawY + carH * 0.5;
        ctx.beginPath();
        ctx.arc(bx, by, badgeR, 0, Math.PI * 2);
        ctx.fillStyle = isHero ? '#FBBF24' : 'rgba(15, 23, 42, 0.88)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = isHero ? '#062B49' : '#E2E8F0';
        ctx.stroke();

        ctx.fillStyle = isHero ? '#062B49' : '#FFFFFF';
        ctx.font = `700 ${Math.round(badgeR * 1.35)}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(arrivalOrder), bx, by + 0.5);
      }
      ctx.restore();
    };

    if (arrivalState?.active) {
      // Draw arriving/parked cars in chronological arrival order so the newest arriving car sits cleanly above
      const ordered = [...arrivalState.cars].sort((a, b) => a.arrivalOrder - b.arrivalOrder);
      for (const car of ordered) {
        drawLabCarInStall(
          car.slotStartM,
          car.variantIdx,
          car.isHero,
          car.progress,
          car.arrivalOrder
        );
      }
    } else {
      for (let i = 0; i < placement.leftCarsCount; i++) {
        drawLabCarInStall(i * rules.designStallLengthM, i + 1, false);
      }

      for (let i = 0; i < placement.rightCarsCount; i++) {
        drawLabCarInStall(
          placement.firstCarEndM + i * rules.designStallLengthM,
          i + 4,
          false
        );
      }

      drawLabCarInStall(placement.firstCarStartM, 0, true);
    }
  }
}

export type SpriteIconKind =
  | 'available_car'
  | 'conservative_car'
  | 'hydrant'
  | 'bus_stop'
  | 'dats_stop'
  | 'driveway'
  | 'alley_junction'
  | 'accessible_stall'
  | 'loading_zone'
  | 'intersection_setback'
  | 'no_parking_zone'
  | 'snow_windrow';

// Draws a crisp HiDPI 36x22 modern mobile-game legend swatch badge
export function renderRetroLegendIcon(
  ctx: CanvasRenderingContext2D,
  kind: SpriteIconKind,
  w = 36,
  h = 22
) {
  // Mini sidewalk + beveled curb + asphalt road backdrop
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(0, 0, w, 6);
  ctx.fillStyle = '#CBD5E1';
  ctx.fillRect(0, 6, w, 2.2);
  ctx.fillStyle = '#2E3742';
  ctx.fillRect(0, 8.2, w, h - 8.2);

  switch (kind) {
    case 'available_car':
      fillRoundedRect(ctx, 1.5, 9, w - 3, h - 10.5, 2, 'rgba(16, 185, 129, 0.3)');
      drawRetroTopDownCar(ctx, 5, 10, w - 10, h - 12.2, true, 1, false);
      break;
    case 'conservative_car':
      fillRoundedRect(ctx, 1.5, 9, w - 3, h - 10.5, 2, 'rgba(2, 132, 199, 0.3)');
      drawRetroTopDownCar(ctx, 7, 10, w - 14, h - 12.2, true, 0, false);
      break;
    case 'hydrant':
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(0, 6, w, 2.2);
      drawSmoothHatchZone(
        ctx,
        1.5,
        9,
        w - 3,
        h - 10.5,
        'rgba(185, 28, 28, 0.35)',
        '#F87171',
        5.5,
        2
      );
      drawPixelHydrant(ctx, w / 2, 5.2, 0.78);
      break;
    case 'bus_stop':
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(0, 6, w, 2.2);
      drawSmoothHatchZone(
        ctx,
        1.5,
        9,
        w - 3,
        h - 10.5,
        'rgba(180, 83, 9, 0.35)',
        '#FBBF24',
        6,
        2
      );
      drawPixelBusShelter(ctx, w * 0.44, 4.2, true, 0.68);
      break;
    case 'dats_stop':
      ctx.fillStyle = '#0098D5';
      ctx.fillRect(0, 6, w, 2.2);
      drawSmoothHatchZone(
        ctx,
        1.5,
        9,
        w - 3,
        h - 10.5,
        'rgba(2, 132, 199, 0.38)',
        '#38BDF8',
        5.5,
        2
      );
      drawRoadStencilLabel(ctx, 'DATS', w / 2, 15, '#FFFFFF', 6.5);
      break;
    case 'driveway':
      ctx.fillStyle = '#CBD5E1';
      ctx.fillRect(9, 0, w - 18, 8.2);
      ctx.fillStyle = '#F97316';
      ctx.fillRect(3, 6, 6, 2.2);
      ctx.fillRect(w - 9, 6, 6, 2.2);
      drawSmoothHatchZone(
        ctx,
        3,
        9.5,
        w - 6,
        h - 11,
        'rgba(124, 45, 18, 0.3)',
        '#FB923C',
        6,
        2
      );
      break;
    case 'alley_junction':
      ctx.fillStyle = '#1E252E';
      ctx.fillRect(9, 0, w - 18, 8.2);
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(3, 6, 6, 2.2);
      ctx.fillRect(w - 9, 6, 6, 2.2);
      drawSmoothHatchZone(
        ctx,
        3,
        9.5,
        w - 6,
        h - 11,
        'rgba(76, 29, 149, 0.32)',
        '#C084FC',
        6,
        2
      );
      break;
    case 'accessible_stall':
      ctx.fillStyle = '#0284C7';
      ctx.fillRect(0, 6, w, 2.2);
      fillRoundedRect(ctx, 2, 9, w - 4, h - 10.5, 2, '#005087');
      drawModernWheelchairIcon(ctx, w / 2, 14.5, 0.85);
      break;
    case 'loading_zone':
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(0, 6, w, 2.2);
      drawSmoothHatchZone(ctx, 2, 9, w - 4, h - 10.5, '#2D2414', '#FBBF24', 5.5, 2);
      break;
    case 'intersection_setback':
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(0, 6, w * 0.55, 2.2);
      fillRoundedRect(ctx, 2, 9.5, 8, 2.5, 1, '#F8FAFC');
      fillRoundedRect(ctx, 2, 14.5, 8, 2.5, 1, '#F8FAFC');
      drawSmoothHatchZone(
        ctx,
        12,
        9.5,
        w - 14,
        h - 11,
        'rgba(51, 65, 85, 0.45)',
        '#94A3B8',
        5.5,
        2
      );
      break;
    case 'no_parking_zone':
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(0, 6, w, 2.2);
      drawSmoothHatchZone(
        ctx,
        2,
        9,
        w - 4,
        h - 10.5,
        'rgba(153, 27, 27, 0.4)',
        '#F87171',
        5.5,
        2
      );
      break;
    case 'snow_windrow':
      ctx.fillStyle = '#F1F7FC';
      ctx.fillRect(0, 0, w, 6);
      ctx.fillStyle = '#7DD3FC';
      ctx.fillRect(0, 6, w, 2.2);
      drawSmoothHatchZone(
        ctx,
        1.5,
        9,
        w - 3,
        h - 10.5,
        'rgba(14, 116, 144, 0.35)',
        '#BAE6FD',
        5.5,
        2
      );
      drawSnowWindrowPile(ctx, 2, 8.5, w - 4, h - 9.5, true);
      break;
  }
}

export function mapRestrictionToSpriteKind(t: RestrictionType): SpriteIconKind {
  switch (t) {
    case 'hydrant':
      return 'hydrant';
    case 'bus_stop':
      return 'bus_stop';
    case 'dats_stop':
      return 'dats_stop';
    case 'driveway':
      return 'driveway';
    case 'alley_junction':
      return 'alley_junction';
    case 'accessible_stall':
      return 'accessible_stall';
    case 'loading_zone':
      return 'loading_zone';
    case 'intersection_setback':
      return 'intersection_setback';
    case 'no_parking_zone':
      return 'no_parking_zone';
    case 'snow_windrow':
      return 'snow_windrow';
  }
}

export interface SampleStripSlotSpinState {
  active: boolean;
  currentCars: { startM: number; endM: number; arrivalOrder: number }[];
  nextCars: { startM: number; endM: number; arrivalOrder: number }[];
  reelOffsetFrac: number; // 0..1 vertical roll from currentCars -> nextCars
  settleOffsetPx: number; // damped spring offset during final lock-in
  velocityNorm: number; // 0..1 normalized reel velocity
}

// Renders a compact modern mobile-game curb strip for a single simulated day of random arrivals
export function renderSampleArrivalRetroStrip(
  ctx: CanvasRenderingContext2D,
  logicalW: number,
  logicalH: number,
  islandLengthM: number,
  samplePlacement: { startM: number; endM: number; arrivalOrder: number }[],
  isWinter = false,
  slotSpinState?: SampleStripSlotSpinState | null
) {
  const marginX = 12;
  const usableW = Math.max(40, logicalW - marginX * 2);

  const swH = Math.round(logicalH * 0.18);
  const curbH = Math.max(3, Math.round(logicalH * 0.06));
  const bayY = swH + curbH;
  const bayH = logicalH - bayY;

  ctx.fillStyle = isWinter ? '#EDF5FC' : '#E2E8F0';
  ctx.fillRect(0, 0, logicalW, swH);
  ctx.fillStyle = isWinter ? '#BAE6FD' : '#CBD5E1';
  ctx.fillRect(0, swH, logicalW, curbH);
  ctx.fillStyle = isWinter ? '#263140' : '#2E3742';
  ctx.fillRect(0, bayY, logicalW, bayH);

  const L = Math.max(0.5, islandLengthM);
  const carH = Math.max(12, Math.min(20, bayH * 0.56));

  const drawPlacementFacet = (
    carsList: { startM: number; endM: number; arrivalOrder: number }[],
    offsetY: number
  ) => {
    const fBayY = bayY + offsetY;
    const fCarY = fBayY + (bayH - carH) / 2;

    if (carsList.length === 0) {
      drawSmoothHatchZone(
        ctx,
        marginX,
        fBayY + 2,
        usableW,
        bayH - 4,
        'rgba(180, 83, 9, 0.24)',
        '#FBBF24',
        6.5,
        3
      );
      return;
    }

    fillRoundedRect(
      ctx,
      marginX,
      fBayY + 2,
      usableW,
      bayH - 4,
      3,
      'rgba(16, 185, 129, 0.22)'
    );

    // Shade leftover unparkable gaps between arrived vehicles
    const sorted = [...carsList].sort((a, b) => a.startM - b.startM);
    let cursorM = 0;
    for (const car of sorted) {
      if (car.startM - cursorM > 0.2) {
        const gx1 = marginX + (cursorM / L) * usableW;
        const gx2 = marginX + (car.startM / L) * usableW;
        if (gx2 > gx1 + 1.5) {
          drawSmoothHatchZone(
            ctx,
            gx1 + 0.4,
            fBayY + 3,
            gx2 - gx1 - 0.8,
            bayH - 6,
            'rgba(245, 158, 11, 0.20)',
            '#FBBF24',
            6,
            2.5
          );
        }
      }
      cursorM = Math.max(cursorM, car.endM);
    }
    if (L - cursorM > 0.2) {
      const gx1 = marginX + (cursorM / L) * usableW;
      const gx2 = marginX + usableW;
      if (gx2 > gx1 + 1.5) {
        drawSmoothHatchZone(
          ctx,
          gx1 + 0.4,
          fBayY + 3,
          gx2 - gx1 - 0.8,
          bayH - 6,
          'rgba(245, 158, 11, 0.20)',
          '#FBBF24',
          6,
          2.5
        );
      }
    }

    for (const car of carsList) {
      const sx1 = marginX + (car.startM / L) * usableW;
      const sx2 = Math.max(sx1 + 4, marginX + (car.endM / L) * usableW);
      const slotW = sx2 - sx1;

      strokeRoundedRect(
        ctx,
        sx1 + 0.5,
        fBayY + 2.5,
        slotW - 1,
        bayH - 5,
        2.5,
        car.arrivalOrder === 1 ? '#FBBF24' : 'rgba(209, 250, 229, 0.58)',
        car.arrivalOrder === 1 ? 1.3 : 0.9
      );

      const carW = Math.min(Math.max(3, slotW - 2.5), Math.max(3, slotW * 0.76));
      const carX = sx1 + (slotW - carW) / 2;

      drawRetroTopDownCar(
        ctx,
        carX,
        fCarY,
        carW,
        carH,
        true,
        car.arrivalOrder,
        car.arrivalOrder === 1
      );

      if (carW >= 18 && car.arrivalOrder > 1) {
        ctx.save();
        ctx.font = '700 7.5px "JetBrains Mono", monospace';
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${car.arrivalOrder}`, carX + carW / 2, fCarY + carH / 2 + 0.4);
        ctx.restore();
      }
    }
  };

  if (!slotSpinState || !slotSpinState.active) {
    drawPlacementFacet(samplePlacement, 0);
    return;
  }

  // Slot-machine spinning & decelerating reel window clipped strictly to the asphalt parking bay
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, bayY, logicalW, bayH);
  ctx.clip();

  const frac = Math.min(1, Math.max(0, slotSpinState.reelOffsetFrac));
  const settlePx = slotSpinState.settleOffsetPx;

  drawPlacementFacet(slotSpinState.currentCars, frac * bayH + settlePx);
  if (frac > 0.001) {
    drawPlacementFacet(slotSpinState.nextCars, (frac - 1) * bayH + settlePx);

    // Subtle mechanical reel-facet seam between outgoing and incoming simulated days
    const seamY = bayY + frac * bayH + settlePx;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.58)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(marginX, seamY);
    ctx.lineTo(marginX + usableW, seamY);
    ctx.stroke();
  } else if (settlePx > 0.25) {
    // Fill sliver above during final downward spring bounce with next/current top edge
    drawPlacementFacet(slotSpinState.currentCars, settlePx - bayH);
  }

  // High-speed vertical slot-reel motion streaks that fade smoothly as the reel decelerates
  const vel = Math.min(1, Math.max(0, slotSpinState.velocityNorm));
  if (vel > 0.14) {
    ctx.strokeStyle = `rgba(248, 250, 252, ${(vel * 0.18).toFixed(3)})`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    const stepX = Math.max(18, usableW / 14);
    for (let sx = marginX + 10; sx < marginX + usableW - 6; sx += stepX) {
      ctx.moveTo(sx, bayY + 2);
      ctx.lineTo(sx, bayY + bayH - 2);
    }
    ctx.stroke();
  }

  // Cylindrical slot-drum top & bottom shadow vignette
  const drumAlpha = 0.16 + 0.28 * vel;
  const topVig = ctx.createLinearGradient(0, bayY, 0, bayY + 7);
  topVig.addColorStop(0, `rgba(10, 18, 28, ${drumAlpha.toFixed(3)})`);
  topVig.addColorStop(1, 'rgba(10, 18, 28, 0)');
  ctx.fillStyle = topVig;
  ctx.fillRect(0, bayY, logicalW, 7);

  const botVig = ctx.createLinearGradient(0, logicalH - 7, 0, logicalH);
  botVig.addColorStop(0, 'rgba(10, 18, 28, 0)');
  botVig.addColorStop(1, `rgba(10, 18, 28, ${drumAlpha.toFixed(3)})`);
  ctx.fillStyle = botVig;
  ctx.fillRect(0, logicalH - 7, logicalW, 7);

  // Left & right gold slot-machine payline pointers aligned to bay center
  const midBayY = bayY + bayH / 2;
  ctx.fillStyle = '#FBBF24';
  ctx.beginPath();
  ctx.moveTo(2.5, midBayY - 4);
  ctx.lineTo(8.5, midBayY);
  ctx.lineTo(2.5, midBayY + 4);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(logicalW - 2.5, midBayY - 4);
  ctx.lineTo(logicalW - 8.5, midBayY);
  ctx.lineTo(logicalW - 2.5, midBayY + 4);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}
