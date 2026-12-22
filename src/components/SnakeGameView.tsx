import { useEffect, useRef } from 'react';

export type GameVoiceStatus = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'error';

export interface GameVoiceSignals {
  speechRms: number;
  speechLowBand: number;
  speechHighBand: number;
  micRms: number;
  isSpeakingAudio: boolean;
}

interface SnakeGameViewProps {
  status: GameVoiceStatus;
  compact?: boolean;
  getSignals: () => GameVoiceSignals;
}

type Direction = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';
type FoodKind = 'leaf' | 'apple' | 'berry' | 'lemon';

interface Point {
  x: number;
  y: number;
}

interface FoodItem {
  x: number;
  y: number;
  kind: FoodKind;
  phase: number;
  spawnScale: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

interface FloatingText {
  x: number;
  y: number;
  text: string;
  life: number;
  maxLife: number;
}

const GRID_COLS = 14;
const GRID_ROWS = 16;
const TARGET_FOOD_COUNT = 4;
const MAX_SNAKE_LENGTH = 22;

const DIR_DELTAS: Record<Direction, Point> = {
  UP: { x: 0, y: -1 },
  DOWN: { x: 0, y: 1 },
  LEFT: { x: -1, y: 0 },
  RIGHT: { x: 1, y: 0 },
};

const OPPOSITE: Record<Direction, Direction> = {
  UP: 'DOWN',
  DOWN: 'UP',
  LEFT: 'RIGHT',
  RIGHT: 'LEFT',
};

const FOOD_WEIGHTS: FoodKind[] = ['leaf', 'leaf', 'apple', 'apple', 'berry', 'lemon'];

function keyOf(x: number, y: number): string {
  return `${x},${y}`;
}

function chooseSafeDirection(snake: Point[], curDir: Direction, foods: FoodItem[]): Direction {
  const head = snake[0];
  const bodySet = new Set<string>();
  // Exclude tail tip since it moves away on the next tick.
  for (let i = 0; i < snake.length - 1; i++) {
    bodySet.add(keyOf(snake[i].x, snake[i].y));
  }

  const candidates: Direction[] = (['UP', 'DOWN', 'LEFT', 'RIGHT'] as Direction[]).filter((d) => {
    if (d === OPPOSITE[curDir]) return false;
    const nx = head.x + DIR_DELTAS[d].x;
    const ny = head.y + DIR_DELTAS[d].y;
    if (nx < 0 || ny < 0 || nx >= GRID_COLS || ny >= GRID_ROWS) return false;
    return !bodySet.has(keyOf(nx, ny));
  });

  if (candidates.length === 0) {
    return curDir;
  }

  // BFS toward the nearest reachable food item.
  const foodSet = new Set(foods.map((f) => keyOf(f.x, f.y)));
  if (foodSet.size > 0) {
    const queue: Array<{ x: number; y: number; firstDir: Direction }> = [];
    const visited = new Set<string>([keyOf(head.x, head.y)]);

    for (const d of candidates) {
      const nx = head.x + DIR_DELTAS[d].x;
      const ny = head.y + DIR_DELTAS[d].y;
      const k = keyOf(nx, ny);
      if (foodSet.has(k)) {
        return d;
      }
      visited.add(k);
      queue.push({ x: nx, y: ny, firstDir: d });
    }

    while (queue.length > 0) {
      const node = queue.shift()!;
      for (const d of ['UP', 'DOWN', 'LEFT', 'RIGHT'] as Direction[]) {
        const nx = node.x + DIR_DELTAS[d].x;
        const ny = node.y + DIR_DELTAS[d].y;
        if (nx < 0 || ny < 0 || nx >= GRID_COLS || ny >= GRID_ROWS) continue;
        const k = keyOf(nx, ny);
        if (visited.has(k) || bodySet.has(k)) continue;
        if (foodSet.has(k)) {
          return node.firstDir;
        }
        visited.add(k);
        queue.push({ x: nx, y: ny, firstDir: node.firstDir });
      }
    }
  }

  // Fallback: pick direction with the largest open flood-fill area so snake keeps roaming freely.
  let bestDir = candidates[0];
  let bestArea = -1;
  for (const d of candidates) {
    const sx = head.x + DIR_DELTAS[d].x;
    const sy = head.y + DIR_DELTAS[d].y;
    const seen = new Set<string>([keyOf(sx, sy)]);
    const stack: Point[] = [{ x: sx, y: sy }];
    while (stack.length > 0 && seen.size < 60) {
      const p = stack.pop()!;
      for (const nd of ['UP', 'DOWN', 'LEFT', 'RIGHT'] as Direction[]) {
        const nx = p.x + DIR_DELTAS[nd].x;
        const ny = p.y + DIR_DELTAS[nd].y;
        if (nx < 0 || ny < 0 || nx >= GRID_COLS || ny >= GRID_ROWS) continue;
        const k = keyOf(nx, ny);
        if (seen.has(k) || bodySet.has(k)) continue;
        seen.add(k);
        stack.push({ x: nx, y: ny });
      }
    }
    const score = seen.size + (d === curDir ? 0.5 : 0);
    if (score > bestArea) {
      bestArea = score;
      bestDir = d;
    }
  }
  return bestDir;
}

function drawLeaf(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, t: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.sin(t * 2.2) * 0.16 - 0.35);

  // Soft shadow
  ctx.fillStyle = 'rgba(22, 101, 52, 0.16)';
  ctx.beginPath();
  ctx.ellipse(0, r * 0.55, r * 0.58, r * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();

  // Leaf body
  const grad = ctx.createLinearGradient(-r, -r, r, r);
  grad.addColorStop(0, '#4ade80');
  grad.addColorStop(1, '#15803d');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.85);
  ctx.quadraticCurveTo(r * 0.95, -r * 0.2, 0, r * 0.72);
  ctx.quadraticCurveTo(-r * 0.95, -r * 0.2, 0, -r * 0.85);
  ctx.fill();

  // Center vein
  ctx.strokeStyle = 'rgba(220, 252, 231, 0.85)';
  ctx.lineWidth = Math.max(1.2, r * 0.11);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, r * 0.58);
  ctx.lineTo(0, -r * 0.58);
  ctx.moveTo(0, r * 0.1);
  ctx.lineTo(r * 0.28, -r * 0.16);
  ctx.moveTo(0, r * 0.1);
  ctx.lineTo(-r * 0.28, -r * 0.16);
  ctx.stroke();

  ctx.restore();
}

function drawApple(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.save();
  ctx.translate(cx, cy);

  // Ground shadow
  ctx.fillStyle = 'rgba(127, 29, 29, 0.15)';
  ctx.beginPath();
  ctx.ellipse(0, r * 0.65, r * 0.56, r * 0.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // Apple fruit
  const grad = ctx.createRadialGradient(-r * 0.24, -r * 0.28, r * 0.1, 0, 0, r * 0.85);
  grad.addColorStop(0, '#f87171');
  grad.addColorStop(0.55, '#dc2626');
  grad.addColorStop(1, '#991b1b');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, r * 0.08, r * 0.68, 0, Math.PI * 2);
  ctx.fill();

  // Gloss shine
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.26, -r * 0.18, r * 0.16, r * 0.24, -0.45, 0, Math.PI * 2);
  ctx.fill();

  // Stem & tiny leaf
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = Math.max(1.5, r * 0.16);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.5);
  ctx.quadraticCurveTo(r * 0.08, -r * 0.85, r * 0.16, -r * 0.9);
  ctx.stroke();

  ctx.fillStyle = '#22c55e';
  ctx.beginPath();
  ctx.ellipse(r * 0.28, -r * 0.72, r * 0.26, r * 0.14, -0.45, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawBerry(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.save();
  ctx.translate(cx, cy);

  ctx.fillStyle = 'rgba(88, 28, 135, 0.14)';
  ctx.beginPath();
  ctx.ellipse(0, r * 0.62, r * 0.52, r * 0.18, 0, 0, Math.PI * 2);
  ctx.fill();

  const offsets = [
    { x: -r * 0.26, y: r * 0.16 },
    { x: r * 0.26, y: r * 0.16 },
    { x: 0, y: -r * 0.24 },
  ];
  for (const o of offsets) {
    const g = ctx.createRadialGradient(o.x - r * 0.1, o.y - r * 0.1, 1, o.x, o.y, r * 0.38);
    g.addColorStop(0, '#c084fc');
    g.addColorStop(1, '#7e22ce');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(o.x, o.y, r * 0.36, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawLemon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.35);

  ctx.fillStyle = 'rgba(161, 98, 7, 0.16)';
  ctx.beginPath();
  ctx.ellipse(0, r * 0.58, r * 0.56, r * 0.18, 0, 0, Math.PI * 2);
  ctx.fill();

  const grad = ctx.createRadialGradient(-r * 0.18, -r * 0.22, r * 0.08, 0, 0, r * 0.85);
  grad.addColorStop(0, '#fef08a');
  grad.addColorStop(0.65, '#facc15');
  grad.addColorStop(1, '#ca8a04');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.72, r * 0.5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.2, -r * 0.16, r * 0.2, r * 0.1, -0.25, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export function SnakeGameView({ status, compact = false, getSignals }: SnakeGameViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scoreElRef = useRef<HTMLSpanElement | null>(null);
  const lengthElRef = useRef<HTMLSpanElement | null>(null);
  const statusRef = useRef<GameVoiceStatus>(status);
  const getSignalsRef = useRef(getSignals);
  const manualDirRef = useRef<Direction | null>(null);
  const manualUntilRef = useRef(0);
  const touchStartRef = useRef<Point | null>(null);

  statusRef.current = status;
  getSignalsRef.current = getSignals;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    // Live Snake game state
    let snake: Point[] = [
      { x: 6, y: 8 },
      { x: 5, y: 8 },
      { x: 4, y: 8 },
      { x: 3, y: 8 },
      { x: 2, y: 8 },
    ];
    let prevSnake: Point[] = snake.map((p) => ({ ...p }));
    let curDir: Direction = 'RIGHT';
    let score = 0;
    let stepProgress = 0;
    let growing = false;
    let tongueTimer = 0;

    const foods: FoodItem[] = [];
    const particles: Particle[] = [];
    const floatingTexts: FloatingText[] = [];

    const spawnFood = () => {
      const occupied = new Set<string>([
        ...snake.map((p) => keyOf(p.x, p.y)),
        ...foods.map((f) => keyOf(f.x, f.y)),
      ]);
      const free: Point[] = [];
      for (let y = 0; y < GRID_ROWS; y++) {
        for (let x = 0; x < GRID_COLS; x++) {
          if (!occupied.has(keyOf(x, y))) {
            free.push({ x, y });
          }
        }
      }
      if (free.length === 0) return;
      const spot = free[Math.floor(Math.random() * free.length)];
      const kind = FOOD_WEIGHTS[Math.floor(Math.random() * FOOD_WEIGHTS.length)];
      foods.push({
        x: spot.x,
        y: spot.y,
        kind,
        phase: Math.random() * Math.PI * 2,
        spawnScale: 0.01,
      });
    };

    const syncHud = () => {
      if (scoreElRef.current) {
        scoreElRef.current.textContent = String(score);
      }
      if (lengthElRef.current) {
        lengthElRef.current.textContent = String(snake.length);
      }
    };

    for (let i = 0; i < TARGET_FOOD_COUNT; i++) {
      spawnFood();
    }
    syncHud();

    const resetSnakeLoop = () => {
      snake = [
        { x: 6, y: 8 },
        { x: 5, y: 8 },
        { x: 4, y: 8 },
        { x: 3, y: 8 },
        { x: 2, y: 8 },
      ];
      prevSnake = snake.map((p) => ({ ...p }));
      curDir = 'RIGHT';
      growing = false;
      foods.length = 0;
      for (let i = 0; i < TARGET_FOOD_COUNT; i++) spawnFood();
      syncHud();
    };

    const addEatEffects = (gx: number, gy: number, kind: FoodKind) => {
      const color =
        kind === 'leaf'
          ? '#22c55e'
          : kind === 'apple'
            ? '#ef4444'
            : kind === 'berry'
              ? '#a855f7'
              : '#eab308';
      for (let i = 0; i < 10; i++) {
        const angle = (Math.PI * 2 * i) / 10 + (Math.random() - 0.5) * 0.4;
        const speed = 1.4 + Math.random() * 2.2;
        particles.push({
          x: gx + 0.5,
          y: gy + 0.5,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 0.48 + Math.random() * 0.16,
          maxLife: 0.64,
          color: i % 2 === 0 ? color : '#bbf7d0',
          size: 0.11 + Math.random() * 0.09,
        });
      }
      floatingTexts.push({
        x: gx + 0.5,
        y: gy + 0.25,
        text: '+1',
        life: 0.65,
        maxLife: 0.65,
      });
    };

    const advanceStep = () => {
      prevSnake = snake.map((p) => ({ ...p }));

      // Allow brief user swipe steering; seamlessly resumes autonomous roaming afterward.
      let nextDir: Direction;
      if (manualDirRef.current && Date.now() < manualUntilRef.current) {
        const candidate = manualDirRef.current;
        const nx = snake[0].x + DIR_DELTAS[candidate].x;
        const ny = snake[0].y + DIR_DELTAS[candidate].y;
        const blocked =
          candidate === OPPOSITE[curDir] ||
          nx < 0 ||
          ny < 0 ||
          nx >= GRID_COLS ||
          ny >= GRID_ROWS ||
          snake.slice(0, -1).some((p) => p.x === nx && p.y === ny);
        nextDir = blocked ? chooseSafeDirection(snake, curDir, foods) : candidate;
      } else {
        manualDirRef.current = null;
        nextDir = chooseSafeDirection(snake, curDir, foods);
      }

      curDir = nextDir;
      const head = snake[0];
      const nextHead = { x: head.x + DIR_DELTAS[curDir].x, y: head.y + DIR_DELTAS[curDir].y };

      const hitWall =
        nextHead.x < 0 || nextHead.y < 0 || nextHead.x >= GRID_COLS || nextHead.y >= GRID_ROWS;
      const hitSelf = snake.slice(0, -1).some((p) => p.x === nextHead.x && p.y === nextHead.y);
      if (hitWall || hitSelf) {
        resetSnakeLoop();
        return;
      }

      snake.unshift(nextHead);
      // Keep prevSnake aligned in length for smooth interpolation
      prevSnake.unshift({ ...head });

      const eatenIdx = foods.findIndex((f) => f.x === nextHead.x && f.y === nextHead.y);
      if (eatenIdx !== -1) {
        const eaten = foods.splice(eatenIdx, 1)[0];
        score += 1;
        tongueTimer = 0.28;
        addEatEffects(eaten.x, eaten.y, eaten.kind);
        growing = snake.length < MAX_SNAKE_LENGTH;
        spawnFood();
        if (foods.length < TARGET_FOOD_COUNT) spawnFood();
        syncHud();
      }

      if (!growing) {
        snake.pop();
        prevSnake.pop();
      } else {
        growing = false;
      }

      // Gently reset excess tail after long sessions so roaming stays lively forever.
      if (snake.length > MAX_SNAKE_LENGTH) {
        snake.pop();
        prevSnake.pop();
      }
    };

    const resizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    };

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      resizeCanvas();
      const w = canvas.width;
      const h = canvas.height;
      const cellW = w / GRID_COLS;
      const cellH = h / GRID_ROWS;
      const unit = Math.min(cellW, cellH);

      const curStatus = statusRef.current;
      const signals = getSignalsRef.current();
      const speechBoost = signals.isSpeakingAudio ? Math.min(0.9, signals.speechRms * 3.0) : 0;

      // Dynamic lively pace: quickens gently when Pyari AI is speaking!
      const movesPerSec =
        curStatus === 'speaking'
          ? 5.6 + speechBoost * 1.4
          : curStatus === 'thinking'
            ? 4.4
            : 4.9;

      stepProgress += dt * movesPerSec;
      while (stepProgress >= 1) {
        stepProgress -= 1;
        advanceStep();
      }

      // 1) Crisp botanical mobile game meadow grid
      for (let y = 0; y < GRID_ROWS; y++) {
        for (let x = 0; x < GRID_COLS; x++) {
          ctx.fillStyle = (x + y) % 2 === 0 ? '#eef7ea' : '#e4f1de';
          ctx.fillRect(x * cellW, y * cellH, Math.ceil(cellW), Math.ceil(cellH));
        }
      }

      // Subtle grass blade accents on select tiles for real game texture
      ctx.strokeStyle = 'rgba(22, 163, 74, 0.12)';
      ctx.lineWidth = Math.max(1, unit * 0.05);
      ctx.lineCap = 'round';
      for (let i = 0; i < 10; i++) {
        const gx = ((i * 3 + 1) % GRID_COLS) * cellW + cellW * 0.5;
        const gy = ((i * 5 + 2) % GRID_ROWS) * cellH + cellH * 0.65;
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx - unit * 0.09, gy - unit * 0.16);
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx + unit * 0.09, gy - unit * 0.14);
        ctx.stroke();
      }

      // 2) Draw animated leaves & food items
      for (const food of foods) {
        food.spawnScale = Math.min(1, food.spawnScale + dt * 5.2);
        const cx = (food.x + 0.5) * cellW;
        const bob = Math.sin(elapsed * 3.4 + food.phase) * unit * 0.055;
        const cy = (food.y + 0.5) * cellH + bob;
        const r = unit * 0.4 * food.spawnScale;

        if (food.kind === 'leaf') {
          drawLeaf(ctx, cx, cy, r, elapsed + food.phase);
        } else if (food.kind === 'apple') {
          drawApple(ctx, cx, cy, r);
        } else if (food.kind === 'berry') {
          drawBerry(ctx, cx, cy, r);
        } else {
          drawLemon(ctx, cx, cy, r);
        }
      }

      // 3) Interpolated smooth rounded snake points
      const t = stepProgress;
      const drawPoints: Array<{ x: number; y: number }> = snake.map((cur, i) => {
        const prev = prevSnake[i] ?? cur;
        return {
          x: (prev.x + (cur.x - prev.x) * t + 0.5) * cellW,
          y: (prev.y + (cur.y - prev.y) * t + 0.5) * cellH,
        };
      });

      // Soft ground shadow beneath snake
      ctx.save();
      ctx.strokeStyle = 'rgba(20, 83, 45, 0.16)';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = unit * 0.72;
      ctx.beginPath();
      drawPoints.forEach((p, i) => {
        if (i === 0) ctx.moveTo(p.x, p.y + unit * 0.14);
        else ctx.lineTo(p.x, p.y + unit * 0.14);
      });
      ctx.stroke();
      ctx.restore();

      // Main smooth snake body segments (rich emerald tapering toward tail)
      for (let i = drawPoints.length - 1; i >= 1; i--) {
        const p0 = drawPoints[i];
        const p1 = drawPoints[i - 1];
        const ratio = 1 - i / drawPoints.length;
        const radius = unit * (0.21 + ratio * 0.18);

        ctx.strokeStyle = i % 2 === 0 ? '#16a34a' : '#22c55e';
        ctx.lineWidth = radius * 2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();

        // Subtle dorsal highlight stripe
        ctx.strokeStyle = 'rgba(187, 247, 208, 0.35)';
        ctx.lineWidth = Math.max(1.5, radius * 0.55);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y - radius * 0.25);
        ctx.lineTo(p1.x, p1.y - radius * 0.25);
        ctx.stroke();
      }

      // 4) Snake Head with directional eyes & occasional tongue flick
      const headPt = drawPoints[0];
      const angle =
        curDir === 'RIGHT'
          ? 0
          : curDir === 'LEFT'
            ? Math.PI
            : curDir === 'DOWN'
              ? Math.PI / 2
              : -Math.PI / 2;

      tongueTimer = Math.max(0, tongueTimer - dt);
      const nearFood = foods.some(
        (f) => Math.abs(f.x - snake[0].x) + Math.abs(f.y - snake[0].y) <= 2
      );
      const showTongue = tongueTimer > 0 || (nearFood && Math.sin(elapsed * 18) > 0.45);

      ctx.save();
      ctx.translate(headPt.x, headPt.y);
      ctx.rotate(angle);

      if (showTongue) {
        const tongueLen = unit * (0.58 + Math.sin(elapsed * 26) * 0.12);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = Math.max(1.5, unit * 0.08);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(unit * 0.28, 0);
        ctx.lineTo(tongueLen, 0);
        ctx.moveTo(tongueLen, 0);
        ctx.lineTo(tongueLen + unit * 0.13, -unit * 0.1);
        ctx.moveTo(tongueLen, 0);
        ctx.lineTo(tongueLen + unit * 0.13, unit * 0.1);
        ctx.stroke();
      }

      // Head shape
      const headGrad = ctx.createRadialGradient(-unit * 0.08, -unit * 0.12, unit * 0.06, 0, 0, unit * 0.5);
      headGrad.addColorStop(0, '#4ade80');
      headGrad.addColorStop(1, '#15803d');
      ctx.fillStyle = headGrad;
      ctx.beginPath();
      ctx.ellipse(unit * 0.05, 0, unit * 0.44, unit * 0.37, 0, 0, Math.PI * 2);
      ctx.fill();

      // Eyes
      const eyeOffsetX = unit * 0.12;
      const eyeOffsetY = unit * 0.18;
      for (const side of [-1, 1]) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(eyeOffsetX, side * eyeOffsetY, unit * 0.115, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#0d0d0d';
        ctx.beginPath();
        ctx.arc(eyeOffsetX + unit * 0.035, side * eyeOffsetY, unit * 0.06, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();

      // 5) Eat pop particles
      for (let i = particles.length - 1; i >= 0; i--) {
        const pt = particles[i];
        pt.life -= dt;
        if (pt.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        const alpha = pt.life / pt.maxLife;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x * cellW, pt.y * cellH, pt.size * unit * alpha, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // 6) Floating "+1" score pops
      ctx.font = `700 ${Math.round(unit * 0.46)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      for (let i = floatingTexts.length - 1; i >= 0; i--) {
        const ft = floatingTexts[i];
        ft.life -= dt;
        if (ft.life <= 0) {
          floatingTexts.splice(i, 1);
          continue;
        }
        ft.y -= dt * 1.1;
        ctx.globalAlpha = ft.life / ft.maxLife;
        ctx.fillStyle = '#14532d';
        ctx.fillText(ft.text, ft.x * cellW, ft.y * cellH);
        ctx.globalAlpha = 1;
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const start = touchStartRef.current;
    const end = e.changedTouches[0];
    touchStartRef.current = null;
    if (!start || !end) return;
    const dx = end.clientX - start.x;
    const dy = end.clientY - start.y;
    if (Math.hypot(dx, dy) < 20) return;

    manualDirRef.current =
      Math.abs(dx) > Math.abs(dy)
        ? dx > 0
          ? 'RIGHT'
          : 'LEFT'
        : dy > 0
          ? 'DOWN'
          : 'UP';
    manualUntilRef.current = Date.now() + 4500;
  };

  const frameSize = compact
    ? 'w-[min(62vw,224px)] max-h-[34dvh]'
    : 'w-[min(88vw,340px)] max-h-[58dvh]';

  return (
    <div
      aria-label="Snake game screen"
      className={`relative flex flex-col overflow-hidden rounded-[26px] border border-[#d8e3d4] bg-[#eef7ea] shadow-[0_10px_30px_rgba(20,83,45,0.08)] select-none ${frameSize}`}
    >
      {/* Mobile Game Top HUD */}
      <div className="shrink-0 h-10 px-3.5 flex items-center justify-between bg-[#15803d] text-white text-[12.5px] font-semibold tabular-nums">
        <div className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block w-2.5 h-2.5 rounded-full bg-[#4ade80] ring-2 ring-white/30"
          />
          <span>Score</span>
          <span ref={scoreElRef} className="min-w-[18px] text-left">
            0
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-white/95">
          <span className="text-[11px] font-medium uppercase tracking-wide opacity-85">
            Length
          </span>
          <span ref={lengthElRef}>5</span>
        </div>
      </div>

      {/* Live Continuous Snake Game Canvas */}
      <div className="relative flex-1 min-h-0 aspect-[7/8] w-full bg-[#eef7ea]">
        <canvas
          ref={canvasRef}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="block w-full h-full touch-none"
        />
      </div>
    </div>
  );
}
