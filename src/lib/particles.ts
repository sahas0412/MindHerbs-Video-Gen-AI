import type { MotionEffect } from "@/lib/types";

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  color: string;
}

const EFFECT_PALETTES: Record<MotionEffect, string[]> = {
  lanterns: ["#FBBF24", "#F59E0B", "#FDE68A", "#FB923C"],
  sparkles: ["#93C5FD", "#C4B5FD", "#6EE7B7", "#FDE68A"],
  rain: ["#60A5FA", "#A78BFA", "#34D399", "#E0F2FE"],
  leaves: ["#86EFAC", "#A7F3D0", "#FDE047", "#4ADE80"],
  dust: ["#FDE68A", "#E2E8F0", "#BAE6FD", "#DDD6FE"],
};

function seededRandom(seed: number): () => number {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

export function createAtmosphericParticles(
  effect: MotionEffect,
  seed: number,
  width: number,
  height: number
): Particle[] {
  const rand = seededRandom(seed + 97);
  const colors = EFFECT_PALETTES[effect] ?? EFFECT_PALETTES.sparkles;
  const count = effect === "rain" ? 55 : effect === "lanterns" ? 18 : 34;

  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const color = colors[i % colors.length];
    if (effect === "rain") {
      particles.push({
        x: rand() * width,
        y: rand() * height,
        vx: -2.2 - rand() * 1.4,
        vy: 11 + rand() * 8,
        size: 14 + rand() * 18,
        alpha: 0.22 + rand() * 0.35,
        phase: rand() * Math.PI * 2,
        color,
      });
    } else if (effect === "lanterns") {
      particles.push({
        x: rand() * width,
        y: rand() * height,
        vx: (rand() - 0.5) * 0.45,
        vy: -(0.35 + rand() * 0.55),
        size: 8 + rand() * 14,
        alpha: 0.35 + rand() * 0.45,
        phase: rand() * Math.PI * 2,
        color,
      });
    } else if (effect === "leaves") {
      particles.push({
        x: rand() * width,
        y: rand() * height,
        vx: 0.45 + rand() * 0.9,
        vy: 0.45 + rand() * 0.65,
        size: 5 + rand() * 6,
        alpha: 0.35 + rand() * 0.4,
        phase: rand() * Math.PI * 2,
        color,
      });
    } else {
      particles.push({
        x: rand() * width,
        y: rand() * height,
        vx: (rand() - 0.5) * 0.4,
        vy: -(0.2 + rand() * 0.45),
        size: 2.2 + rand() * 4.5,
        alpha: 0.28 + rand() * 0.55,
        phase: rand() * Math.PI * 2,
        color,
      });
    }
  }

  return particles;
}

export function drawAtmosphericEffect(
  ctx: CanvasRenderingContext2D,
  effect: MotionEffect,
  particles: Particle[],
  timeSec: number,
  width: number,
  height: number
) {
  ctx.save();

  // Subtle slow volumetric light sweep & drifting painted cloud wisps for Studio Ghibli depth
  const beamX = width * (0.25 + 0.5 * ((Math.sin(timeSec * 0.35) + 1) / 2));
  const beamGrad = ctx.createRadialGradient(
    beamX,
    height * 0.12,
    10,
    beamX,
    height * 0.35,
    width * 0.55
  );
  beamGrad.addColorStop(0, "rgba(255, 250, 235, 0.07)");
  beamGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = beamGrad;
  ctx.fillRect(0, 0, width, height);

  // Soft drifting wind cloud wisps across upper atmosphere
  for (let c = 0; c < 3; c++) {
    const cx =
      (((width * (0.2 + c * 0.35) + timeSec * (14 + c * 5)) % (width * 1.4)) -
        width * 0.2);
    const cy = height * (0.14 + c * 0.08);
    const wispGrad = ctx.createRadialGradient(
      cx,
      cy,
      8,
      cx,
      cy,
      width * 0.22
    );
    wispGrad.addColorStop(0, "rgba(255, 255, 255, 0.075)");
    wispGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = wispGrad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, width * 0.22, height * 0.06, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const p of particles) {
    const px =
      (((p.x + p.vx * timeSec * 30 + Math.sin(timeSec * 1.4 + p.phase) * 10) %
        width) +
        width) %
      width;
    const py =
      (((p.y + p.vy * timeSec * 30) % height) + height) % height;
    const pulse = 0.65 + 0.35 * Math.sin(timeSec * 2.4 + p.phase);

    if (effect === "rain") {
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = p.alpha * pulse;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + p.vx * 1.2, py + p.size);
      ctx.stroke();
    } else if (effect === "lanterns") {
      const glow = ctx.createRadialGradient(px, py, 1, px, py, p.size * 2.2);
      glow.addColorStop(0, p.color);
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = p.alpha * pulse;
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(px, py, p.size * 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = Math.min(0.95, p.alpha * 1.3);
      ctx.fillStyle = "#FEF3C7";
      ctx.beginPath();
      ctx.arc(px, py, p.size * 0.38, 0, Math.PI * 2);
      ctx.fill();
    } else if (effect === "leaves") {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(timeSec * 1.1 + p.phase);
      ctx.globalAlpha = p.alpha * pulse;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.48, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      const glow = ctx.createRadialGradient(px, py, 0.5, px, py, p.size * 2.6);
      glow.addColorStop(0, "#FFFFFF");
      glow.addColorStop(0.35, p.color);
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = p.alpha * pulse;
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(px, py, p.size * 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

export interface KenBurnsVector {
  startScale: number;
  endScale: number;
  startX: number;
  endX: number;
  startY: number;
  endY: number;
}

export const KEN_BURNS_VECTORS: KenBurnsVector[] = [
  { startScale: 1.0, endScale: 1.14, startX: 0, endX: -0.018, startY: 0, endY: -0.012 },
  { startScale: 1.09, endScale: 1.14, startX: -0.025, endX: 0.025, startY: 0.008, endY: -0.01 },
  { startScale: 1.14, endScale: 1.01, startX: 0.015, endX: -0.012, startY: 0.012, endY: -0.006 },
  { startScale: 1.09, endScale: 1.15, startX: 0.025, endX: -0.025, startY: -0.006, endY: 0.012 },
];

export function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

export function drawCoverKenBurnsFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
  progress: number,
  variantIndex: number,
  alpha: number
) {
  const vector = KEN_BURNS_VECTORS[variantIndex % KEN_BURNS_VECTORS.length];
  const eased = easeInOutSine(Math.min(1, Math.max(0, progress)));

  const scale =
    vector.startScale + (vector.endScale - vector.startScale) * eased;
  const shiftX = (vector.startX + (vector.endX - vector.startX) * eased) * width;
  const shiftY = (vector.startY + (vector.endY - vector.startY) * eased) * height;

  const ratio = sourceWidth / Math.max(1, sourceHeight);
  const canvasRatio = width / height;

  let baseW = width;
  let baseH = height;
  if (ratio > canvasRatio) {
    baseH = height;
    baseW = height * ratio;
  } else {
    baseW = width;
    baseH = width / Math.max(0.01, ratio);
  }

  const drawW = baseW * scale;
  const drawH = baseH * scale;
  const drawX = (width - drawW) / 2 + shiftX;
  const drawY = (height - drawH) / 2 + shiftY;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(source, drawX, drawY, drawW, drawH);
  ctx.restore();
}

function wrapSubtitleLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    if (ctx.measureText(testLine).width <= maxWidth) {
      currentLine = testLine;
    } else {
      if (currentLine) lines.push(currentLine);
      currentLine = word;
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines.slice(0, 3);
}

export function drawStyledSubtitleOverlay(
  ctx: CanvasRenderingContext2D,
  narration: string,
  width: number,
  height: number
) {
  const trimmed = narration.trim();
  if (!trimmed) return;

  const isPortrait = height > width;
  const gradientHeight = isPortrait ? 280 : 220;
  const gradient = ctx.createLinearGradient(0, height - gradientHeight, 0, height);
  gradient.addColorStop(0, "rgba(19, 19, 20, 0)");
  gradient.addColorStop(1, "rgba(19, 19, 20, 0.76)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, height - gradientHeight, width, gradientHeight);

  const fontSize = isPortrait ? 27 : 30;
  ctx.font = `600 ${fontSize}px "Outfit", "Plus Jakarta Sans", "Inter", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const horizontalMargin = isPortrait ? 88 : 220;
  const maxTextWidth = Math.max(240, width - horizontalMargin);
  const lines = wrapSubtitleLines(ctx, trimmed, maxTextWidth);
  if (lines.length === 0) return;

  const lineHeight = isPortrait ? 36 : 40;
  const longestLineWidth = Math.max(
    ...lines.map((line) => ctx.measureText(line).width)
  );
  const boxWidth = Math.min(width - 48, longestLineWidth + 56);
  const boxHeight = lines.length * lineHeight + 24;
  const boxX = (width - boxWidth) / 2;
  const boxY = height - boxHeight - (isPortrait ? 54 : 36);

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxWidth, boxHeight, 16);
  ctx.fillStyle = "rgba(19, 19, 20, 0.80)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.stroke();

  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = "#F8FAFC";
  lines.forEach((line, idx) => {
    const lineY = boxY + 12 + lineHeight * (idx + 0.5);
    ctx.fillText(line, width / 2, lineY);
  });
  ctx.restore();
}
