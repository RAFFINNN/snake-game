/**
 * ═══════════════════════════════════════════════════════════════
 *  SERPENTINE — Snake Game
 *  A fully-featured, production-quality Snake Game
 *
 *  Architecture:
 *    1. CONFIG       — All game constants and difficulty settings
 *    2. STATE        — Centralized mutable game state
 *    3. AUDIO        — Web Audio API sound engine
 *    4. RENDERER     — Canvas drawing functions
 *    5. GAME LOGIC   — Snake, food, collision, scoring
 *    6. GAME LOOP    — requestAnimationFrame-based update cycle
 *    7. UI           — Screen transitions, overlays, DOM updates
 *    8. INPUT        — Keyboard, touch, button events
 *    9. INIT         — Bootstrap everything
 * ═══════════════════════════════════════════════════════════════
 */

'use strict';

/* ═══════════════════════════════════════════════════
   1. CONFIG
═══════════════════════════════════════════════════ */
const CONFIG = {
  GRID_SIZE: 20,        // Number of cells per row/column
  CELL_PX:  26,         // Pixel size of each cell (set dynamically)

  /** Difficulty presets */
  DIFFICULTY: {
    easy:   { baseInterval: 160, speedLabel: 'SLOW',   color: '#00ff87' },
    medium: { baseInterval: 110, speedLabel: 'MEDIUM',  color: '#00dcff' },
    hard:   { baseInterval:  70, speedLabel: 'FAST',   color: '#ff2d78' },
  },

  /**
   * Speed increase: every SPEED_UP_EVERY points, interval decreases
   * by SPEED_UP_AMOUNT ms (clamped to MIN_INTERVAL)
   */
  SPEED_UP_EVERY:  5,
  SPEED_UP_AMOUNT: 4,
  MIN_INTERVAL:    50,

  /** Scoring */
  POINTS_PER_FOOD:  10,

  /** Colors (should match CSS variables for cohesion) */
  COLOR: {
    bg:           '#020610',
    grid:         'rgba(0, 220, 255, 0.04)',
    snakeHead:    '#00dcff',
    snakeBody:    '#0099bb',
    snakeBorder:  '#004466',
    food:         '#ff2d78',
    foodGlow:     'rgba(255, 45, 120, 0.5)',
    obstacle:     '#ff8c00',
    obstacleBorder:'#663800',
    scoreFlash:   '#00ff87',
  },
};

/* ═══════════════════════════════════════════════════
   2. STATE
   Single source of truth for all mutable game data
═══════════════════════════════════════════════════ */
const STATE = {
  // Game lifecycle
  phase: 'idle',  // 'idle' | 'countdown' | 'playing' | 'paused' | 'gameover'

  // Snake
  snake:     [],       // Array of {x, y} — index 0 is the head
  direction: { x: 1, y: 0 },  // Current movement vector
  nextDir:   { x: 1, y: 0 },  // Buffered next direction (prevents mid-frame reversal)

  // Food
  food: { x: 0, y: 0 },

  // Obstacles
  obstacles: [],

  // Scores
  score:    0,
  hiScore:  0,
  length:   1,
  level:    1,

  // Settings (user-selected before game)
  difficulty:     'easy',
  wrapMode:       false,
  obstaclesMode:  false,

  // Runtime
  interval:       160,  // Current ms between game ticks
  lastTick:       0,    // Timestamp of last tick
  animFrame:      null, // requestAnimationFrame handle
  eatAnimTimer:   0,    // Frames remaining for eat flash
  showGrid:       true,
  showGlow:       true,
  soundEnabled:   true,
  isMuted:        false,

  // Canvas
  canvas:  null,
  ctx:     null,
  canvasPx: 520,        // Actual canvas pixel size
};

/* ═══════════════════════════════════════════════════
   3. AUDIO ENGINE
   Synthesizes sounds using Web Audio API (no files needed)
═══════════════════════════════════════════════════ */
const Audio = (() => {
  let ctx = null;

  /** Lazily create AudioContext on first use (browser policy) */
  function getCtx() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    return ctx;
  }

  /**
   * Play a synthesized tone
   * @param {number}  freq      - Frequency in Hz
   * @param {string}  type      - Oscillator type: 'sine'|'square'|'sawtooth'|'triangle'
   * @param {number}  duration  - Duration in seconds
   * @param {number}  gain      - Volume 0–1
   * @param {number}  decay     - Envelope decay in seconds
   */
  function play(freq, type, duration, gain = 0.3, decay = duration) {
    if (STATE.isMuted || !STATE.soundEnabled) return;
    try {
      const ac = getCtx();
      const osc = ac.createOscillator();
      const vol = ac.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, ac.currentTime);

      vol.gain.setValueAtTime(gain, ac.currentTime);
      vol.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + decay);

      osc.connect(vol);
      vol.connect(ac.destination);
      osc.start(ac.currentTime);
      osc.stop(ac.currentTime + duration);
    } catch (e) { /* silently fail if audio unavailable */ }
  }

  return {
    /** Crisp beep when food is eaten */
    eat() {
      play(880, 'sine', 0.08, 0.25, 0.08);
      setTimeout(() => play(1200, 'sine', 0.05, 0.15, 0.05), 60);
    },

    /** Descending buzz on game over */
    gameOver() {
      play(300, 'sawtooth', 0.3, 0.3, 0.3);
      setTimeout(() => play(200, 'sawtooth', 0.4, 0.4, 0.4), 150);
      setTimeout(() => play(120, 'square',   0.5, 0.5, 0.5), 350);
    },

    /** Short click for button interactions */
    click() {
      play(600, 'sine', 0.05, 0.15, 0.05);
    },

    /** Countdown beep */
    countBeep(isGo = false) {
      play(isGo ? 1200 : 800, 'sine', 0.15, 0.3, 0.15);
    },
  };
})();

/* ═══════════════════════════════════════════════════
   4. RENDERER
   All canvas drawing logic lives here
═══════════════════════════════════════════════════ */
const Renderer = (() => {

  /** Convert grid coordinate to canvas pixel position (centered in cell) */
  function toPixel(coord) {
    return coord * STATE.cellPx;
  }

  /** Draw a rounded rectangle */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }

  /** Clear and draw background */
  function drawBackground(ctx, size) {
    ctx.fillStyle = CONFIG.COLOR.bg;
    ctx.fillRect(0, 0, size, size);
  }

  /** Optional subtle grid overlay */
  function drawGrid(ctx, size, cellPx) {
    if (!STATE.showGrid) return;
    ctx.strokeStyle = CONFIG.COLOR.grid;
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= CONFIG.GRID_SIZE; i++) {
      const pos = i * cellPx;
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, pos);
      ctx.lineTo(size, pos);
      ctx.stroke();
    }
  }

  /** Draw the food with pulsing glow */
  function drawFood(ctx, food, cellPx, frame) {
    const px = toPixel(food.x) + cellPx * 0.5;
    const py = toPixel(food.y) + cellPx * 0.5;
    const pulse = Math.sin(frame * 0.08) * 0.15 + 0.85;  // 0.7–1.0 pulsing scale
    const r     = (cellPx * 0.38) * pulse;

    // Outer glow
    if (STATE.showGlow) {
      const glow = ctx.createRadialGradient(px, py, 0, px, py, r * 3);
      glow.addColorStop(0, 'rgba(255, 45, 120, 0.3)');
      glow.addColorStop(1, 'transparent');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(px, py, r * 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Main food dot
    ctx.fillStyle = CONFIG.COLOR.food;
    ctx.shadowColor = CONFIG.COLOR.food;
    ctx.shadowBlur  = STATE.showGlow ? 16 : 0;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Highlight
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.beginPath();
    ctx.arc(px - r * 0.3, py - r * 0.3, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Draw obstacles */
  function drawObstacles(ctx, obstacles, cellPx) {
    obstacles.forEach(obs => {
      const x = toPixel(obs.x);
      const y = toPixel(obs.y);
      const pad = 2;

      ctx.fillStyle = CONFIG.COLOR.obstacle;
      ctx.shadowColor = STATE.showGlow ? CONFIG.COLOR.obstacle : 'transparent';
      ctx.shadowBlur  = 8;

      roundRect(ctx, x + pad, y + pad, cellPx - pad * 2, cellPx - pad * 2, 3);
      ctx.fill();

      // Inner cross pattern
      ctx.strokeStyle = CONFIG.COLOR.obstacleBorder;
      ctx.lineWidth = 1;
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.moveTo(x + pad + 4, y + cellPx / 2);
      ctx.lineTo(x + cellPx - pad - 4, y + cellPx / 2);
      ctx.moveTo(x + cellPx / 2, y + pad + 4);
      ctx.lineTo(x + cellPx / 2, y + cellPx - pad - 4);
      ctx.stroke();
    });
    ctx.shadowBlur = 0;
  }

  /**
   * Draw the snake
   * Each body segment is drawn as a rounded rect; the head has eyes.
   */
  function drawSnake(ctx, snake, direction, cellPx, eatFlash) {
    if (snake.length === 0) return;

    const len = snake.length;

    // Draw body segments (tail → head to get correct layering)
    for (let i = len - 1; i >= 0; i--) {
      const seg  = snake[i];
      const isHead = (i === 0);
      const t    = i / len;  // 0 = head, 1 = tail
      const x    = toPixel(seg.x);
      const y    = toPixel(seg.y);
      const pad  = isHead ? 1 : 2;
      const rr   = isHead ? 6 : 4;

      // Gradient from head color to body color
      const r1 = 0,   g1 = 220, b1 = 255;  // head neon
      const r2 = 0,   g2 = 100, b2 = 140;  // tail deep
      const r  = Math.round(r1 + (r2 - r1) * t);
      const g  = Math.round(g1 + (g2 - g1) * t);
      const b  = Math.round(b1 + (b2 - b1) * t);

      // Eat flash effect on head
      const flashAlpha = isHead && eatFlash > 0 ? eatFlash / 6 : 0;

      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.shadowColor = isHead && STATE.showGlow ? CONFIG.COLOR.snakeHead : 'transparent';
      ctx.shadowBlur  = isHead ? 14 : 0;

      roundRect(ctx, x + pad, y + pad, cellPx - pad * 2, cellPx - pad * 2, rr);
      ctx.fill();

      // Eat flash overlay
      if (flashAlpha > 0) {
        ctx.fillStyle = `rgba(0, 255, 135, ${flashAlpha})`;
        roundRect(ctx, x + pad, y + pad, cellPx - pad * 2, cellPx - pad * 2, rr);
        ctx.fill();
      }

      ctx.shadowBlur = 0;
    }

    // Draw eyes on head
    drawSnakeEyes(ctx, snake[0], direction, cellPx);
  }

  /** Draw two eyes on the snake's head based on movement direction */
  function drawSnakeEyes(ctx, head, dir, cellPx) {
    const cx = toPixel(head.x) + cellPx / 2;
    const cy = toPixel(head.y) + cellPx / 2;
    const er = cellPx * 0.09;      // eye radius
    const ed = cellPx * 0.22;      // eye distance from center
    const pupilOffset = cellPx * 0.04;

    // Perpendicular axis to direction
    const perp = { x: -dir.y, y: dir.x };

    // Eye positions (offset forward + sideways)
    const e1 = {
      x: cx + dir.x * ed * 0.5 + perp.x * ed,
      y: cy + dir.y * ed * 0.5 + perp.y * ed,
    };
    const e2 = {
      x: cx + dir.x * ed * 0.5 - perp.x * ed,
      y: cy + dir.y * ed * 0.5 - perp.y * ed,
    };

    [e1, e2].forEach(eye => {
      // White
      ctx.fillStyle = '#e8f4ff';
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, er, 0, Math.PI * 2);
      ctx.fill();

      // Pupil (slightly in movement direction)
      ctx.fillStyle = '#020610';
      ctx.beginPath();
      ctx.arc(eye.x + dir.x * pupilOffset, eye.y + dir.y * pupilOffset, er * 0.55, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  /** Main render call — draws a full frame */
  function render(frame) {
    const { canvas, ctx, snake, food, obstacles, direction, cellPx, eatAnimTimer } = STATE;
    const size = canvas.width;

    drawBackground(ctx, size);
    drawGrid(ctx, size, cellPx);

    if (obstacles.length) drawObstacles(ctx, obstacles, cellPx);
    drawFood(ctx, food, cellPx, frame);
    drawSnake(ctx, snake, direction, cellPx, eatAnimTimer);
  }

  return { render };
})();

/* ═══════════════════════════════════════════════════
   5. GAME LOGIC
═══════════════════════════════════════════════════ */
const Game = (() => {

  /**
   * Generate a random grid position that doesn't overlap
   * the snake, food, or obstacles.
   */
  function randomFreeCell(extraBlockList = []) {
    const blocked = new Set();

    STATE.snake.forEach(s => blocked.add(`${s.x},${s.y}`));
    STATE.obstacles.forEach(o => blocked.add(`${o.x},${o.y}`));
    extraBlockList.forEach(b => blocked.add(`${b.x},${b.y}`));
    blocked.add(`${STATE.food.x},${STATE.food.y}`);

    const totalCells = CONFIG.GRID_SIZE * CONFIG.GRID_SIZE;
    if (blocked.size >= totalCells) return null;  // Grid is full (edge case)

    let cell;
    do {
      cell = {
        x: Math.floor(Math.random() * CONFIG.GRID_SIZE),
        y: Math.floor(Math.random() * CONFIG.GRID_SIZE),
      };
    } while (blocked.has(`${cell.x},${cell.y}`));

    return cell;
  }

  /** Place new food at a random free cell */
  function spawnFood() {
    const cell = randomFreeCell();
    if (cell) {
      STATE.food.x = cell.x;
      STATE.food.y = cell.y;
    }
  }

  /**
   * Generate obstacles — scattered randomly, avoiding the snake start zone.
   * @param {number} count — number of obstacles to generate
   */
  function spawnObstacles(count) {
    STATE.obstacles = [];
    for (let i = 0; i < count; i++) {
      const cell = randomFreeCell();
      if (cell) STATE.obstacles.push(cell);
    }
  }

  /** Check if a grid position collides with anything lethal */
  function isCollision(pos) {
    const { x, y } = pos;
    const size = CONFIG.GRID_SIZE;

    // Wall collision (only if wrap mode is off)
    if (!STATE.wrapMode) {
      if (x < 0 || x >= size || y < 0 || y >= size) return true;
    }

    // Self collision (check body, excluding the growing tail segment)
    for (let i = 0; i < STATE.snake.length - 1; i++) {
      if (STATE.snake[i].x === x && STATE.snake[i].y === y) return true;
    }

    // Obstacle collision
    for (const obs of STATE.obstacles) {
      if (obs.x === x && obs.y === y) return true;
    }

    return false;
  }

  /**
   * Wrap a coordinate to the opposite side of the grid.
   * Used in wrap-around mode.
   */
  function wrapCoord(coord) {
    const size = CONFIG.GRID_SIZE;
    return ((coord % size) + size) % size;
  }

  /**
   * Core tick: move snake, check collisions, handle food eating.
   * Called on each game tick (interval-based, not every frame).
   */
  function tick() {
    if (STATE.phase !== 'playing') return;

    // Apply buffered direction
    STATE.direction = { ...STATE.nextDir };

    // Calculate new head position
    let newHead = {
      x: STATE.snake[0].x + STATE.direction.x,
      y: STATE.snake[0].y + STATE.direction.y,
    };

    // Wrap if needed
    if (STATE.wrapMode) {
      newHead.x = wrapCoord(newHead.x);
      newHead.y = wrapCoord(newHead.y);
    }

    // Collision check
    if (isCollision(newHead)) {
      triggerGameOver();
      return;
    }

    // Move snake: prepend new head
    STATE.snake.unshift(newHead);

    // Check if food was eaten
    if (newHead.x === STATE.food.x && newHead.y === STATE.food.y) {
      eatFood();
    } else {
      // Remove tail (snake didn't grow)
      STATE.snake.pop();
    }
  }

  /** Handle food consumption */
  function eatFood() {
    STATE.score   += CONFIG.POINTS_PER_FOOD;
    STATE.length   = STATE.snake.length;
    STATE.level    = Math.floor(STATE.score / 50) + 1;
    STATE.eatAnimTimer = 6;  // Frames for eat flash

    // Save hi-score
    if (STATE.score > STATE.hiScore) {
      STATE.hiScore = STATE.score;
      localStorage.setItem('serpentine_hiscore', STATE.hiScore);
    }

    // Increase speed every SPEED_UP_EVERY points
    if (STATE.score % (CONFIG.SPEED_UP_EVERY * CONFIG.POINTS_PER_FOOD) === 0) {
      STATE.interval = Math.max(
        CONFIG.MIN_INTERVAL,
        STATE.interval - CONFIG.SPEED_UP_AMOUNT
      );
    }

    Audio.eat();
    spawnFood();
    UI.updateScores(true);
  }

  /** Trigger game over state */
  function triggerGameOver() {
    STATE.phase = 'gameover';
    Audio.gameOver();
    cancelAnimationFrame(STATE.animFrame);

    // Check new record
    const isRecord = STATE.score > 0 && STATE.score >= STATE.hiScore;
    UI.showGameOver(isRecord);
  }

  /**
   * Initialize and start a new game.
   * Resets all relevant state, generates snake, food, obstacles.
   */
  function newGame() {
    const diff = CONFIG.DIFFICULTY[STATE.difficulty];
    const mid  = Math.floor(CONFIG.GRID_SIZE / 2);

    // Reset snake (3 segments facing right at center)
    STATE.snake = [
      { x: mid,     y: mid },
      { x: mid - 1, y: mid },
      { x: mid - 2, y: mid },
    ];

    STATE.direction  = { x: 1, y: 0 };
    STATE.nextDir    = { x: 1, y: 0 };
    STATE.score      = 0;
    STATE.length     = 3;
    STATE.level      = 1;
    STATE.interval   = diff.baseInterval;
    STATE.eatAnimTimer = 0;
    STATE.lastTick   = 0;
    STATE.obstacles  = [];

    if (STATE.obstaclesMode) spawnObstacles(8);
    spawnFood();
    UI.updateScores(false);
    UI.updateBadges();
  }

  return { tick, newGame, spawnFood };
})();

/* ═══════════════════════════════════════════════════
   6. GAME LOOP
   requestAnimationFrame loop with interval-based ticking
═══════════════════════════════════════════════════ */
const Loop = (() => {
  let frameCount = 0;

  /**
   * The main loop, runs every animation frame (~60fps).
   * Ticks game logic at the configured interval,
   * renders every frame for smooth visuals.
   *
   * @param {DOMHighResTimeStamp} timestamp
   */
  function loop(timestamp) {
    if (STATE.phase !== 'playing') return;

    STATE.animFrame = requestAnimationFrame(loop);

    // Tick logic at game interval (not 60fps)
    const elapsed = timestamp - STATE.lastTick;
    if (elapsed >= STATE.interval) {
      STATE.lastTick = timestamp - (elapsed % STATE.interval);  // Carry over remainder
      Game.tick();
      if (STATE.eatAnimTimer > 0) STATE.eatAnimTimer--;
    }

    // Render every frame regardless
    frameCount++;
    Renderer.render(frameCount);
  }

  function start() {
    frameCount = 0;
    STATE.lastTick = performance.now();
    STATE.phase = 'playing';
    STATE.animFrame = requestAnimationFrame(loop);
  }

  function stop() {
    cancelAnimationFrame(STATE.animFrame);
    STATE.animFrame = null;
  }

  return { start, stop };
})();

/* ═══════════════════════════════════════════════════
   7. UI
   Manages overlays, score displays, DOM updates
═══════════════════════════════════════════════════ */
const UI = (() => {

  // DOM element cache — grab once, reuse forever
  const el = {
    scoreDisplay:   document.getElementById('score-display'),
    hiScoreDisplay: document.getElementById('hiscore-display'),
    lengthDisplay:  document.getElementById('length-display'),
    levelDisplay:   document.getElementById('level-display'),
    scorePop:       document.getElementById('score-pop'),

    overlayStart:     document.getElementById('overlay-start'),
    overlayCountdown: document.getElementById('overlay-countdown'),
    overlayPause:     document.getElementById('overlay-pause'),
    overlayGameOver:  document.getElementById('overlay-gameover'),
    countdownNum:     document.getElementById('countdown-num'),

    goScore:   document.getElementById('go-score'),
    goLength:  document.getElementById('go-length'),
    goLevel:   document.getElementById('go-level'),
    goTitle:   document.getElementById('go-title'),
    newRecord: document.getElementById('new-record-badge'),

    diffBadge: document.getElementById('diff-badge'),
    wrapBadge: document.getElementById('wrap-badge'),
    obsBadge:  document.getElementById('obs-badge'),
    muteIcon:  document.getElementById('mute-icon'),
  };

  /** Show start screen */
  function showStart() {
    STATE.phase = 'idle';
    show(el.overlayStart);
    hide(el.overlayPause);
    hide(el.overlayGameOver);
    hide(el.overlayCountdown);
  }

  /** Show pause overlay */
  function showPause() {
    STATE.phase = 'paused';
    Loop.stop();
    show(el.overlayPause);
  }

  /** Resume from pause */
  function resumeGame() {
    hide(el.overlayPause);
    Loop.start();
  }

  /**
   * Animated countdown (3 → 2 → 1 → GO!) then starts the loop
   */
  function runCountdown(onComplete) {
    STATE.phase = 'countdown';
    show(el.overlayCountdown);

    const steps  = ['3', '2', '1', 'GO!'];
    let   i      = 0;

    function tick() {
      el.countdownNum.textContent = steps[i];

      // Re-trigger CSS animation by removing/adding
      el.countdownNum.style.animation = 'none';
      void el.countdownNum.offsetWidth; // Force reflow
      el.countdownNum.style.animation  = '';

      Audio.countBeep(i === 3);

      if (i < steps.length - 1) {
        i++;
        setTimeout(tick, 900);
      } else {
        setTimeout(() => {
          hide(el.overlayCountdown);
          onComplete();
        }, 900);
      }
    }

    tick();
  }

  /** Show game over overlay with stats */
  function showGameOver(isNewRecord = false) {
    el.goScore.textContent  = STATE.score;
    el.goLength.textContent = STATE.length;
    el.goLevel.textContent  = STATE.level;

    if (isNewRecord) {
      el.newRecord.classList.remove('hidden');
    } else {
      el.newRecord.classList.add('hidden');
    }

    show(el.overlayGameOver);
  }

  /**
   * Update score DOM elements.
   * @param {boolean} animate — trigger score pop animation
   */
  function updateScores(animate) {
    el.scoreDisplay.textContent   = STATE.score;
    el.hiScoreDisplay.textContent = STATE.hiScore;
    el.lengthDisplay.textContent  = STATE.length;
    el.levelDisplay.textContent   = STATE.level;

    if (animate) {
      el.scorePop.textContent = `+${CONFIG.POINTS_PER_FOOD}`;
      el.scorePop.classList.remove('animate');
      void el.scorePop.offsetWidth;
      el.scorePop.classList.add('animate');
    }
  }

  /** Update mode badges in right panel */
  function updateBadges() {
    const diff = CONFIG.DIFFICULTY[STATE.difficulty];
    el.diffBadge.textContent = STATE.difficulty.toUpperCase();
    el.diffBadge.style.color      = diff.color;
    el.diffBadge.style.borderColor = diff.color;

    el.wrapBadge.style.display = STATE.wrapMode       ? 'inline-block' : 'none';
    el.obsBadge.style.display  = STATE.obstaclesMode  ? 'inline-block' : 'none';
  }

  /** Toggle mute icon */
  function updateMuteIcon() {
    el.muteIcon.textContent = STATE.isMuted ? '🔇' : '🔊';
  }

  // Helpers
  function show(elem) { elem.classList.remove('hidden'); }
  function hide(elem) { elem.classList.add('hidden'); }

  return {
    showStart,
    showPause,
    resumeGame,
    runCountdown,
    showGameOver,
    updateScores,
    updateBadges,
    updateMuteIcon,
    hide,
    show,
    el,
  };
})();

/* ═══════════════════════════════════════════════════
   8. INPUT
   All event handling: keyboard, mouse, touch
═══════════════════════════════════════════════════ */
const Input = (() => {

  /**
   * Attempt to change direction.
   * Rules:
   *   - Cannot reverse (e.g., moving right cannot go left)
   *   - Direction change is buffered to nextDir, applied on next tick
   */
  function tryChangeDirection(dx, dy) {
    if (STATE.phase !== 'playing') return;

    // Prevent reversing
    if (dx !== 0 && STATE.direction.x !== 0) return;
    if (dy !== 0 && STATE.direction.y !== 0) return;

    STATE.nextDir = { x: dx, y: dy };
  }

  /** Keyboard handler */
  function onKeyDown(e) {
    switch (e.key) {
      // Movement
      case 'ArrowUp':    case 'w': case 'W': tryChangeDirection(0, -1); break;
      case 'ArrowDown':  case 's': case 'S': tryChangeDirection(0,  1); break;
      case 'ArrowLeft':  case 'a': case 'A': tryChangeDirection(-1, 0); break;
      case 'ArrowRight': case 'd': case 'D': tryChangeDirection(1,  0); break;

      // Pause / Resume
      case ' ':
        e.preventDefault();
        if (STATE.phase === 'playing') {
          UI.showPause();
        } else if (STATE.phase === 'paused') {
          UI.resumeGame();
        }
        break;
    }

    // Prevent arrow keys from scrolling the page during gameplay
    if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) {
      e.preventDefault();
    }
  }

  /** Wire up all button events */
  function bindButtons() {
    /* Start */
    document.getElementById('btn-start').addEventListener('click', () => {
      Audio.click();
      startNewGame();
    });

    /* Resume from pause */
    document.getElementById('btn-resume').addEventListener('click', () => {
      Audio.click();
      UI.resumeGame();
    });

    /* Restart from pause */
    document.getElementById('btn-restart-pause').addEventListener('click', () => {
      Audio.click();
      Loop.stop();
      UI.hide(UI.el.overlayPause);
      startNewGame();
    });

    /* Restart from game over */
    document.getElementById('btn-restart').addEventListener('click', () => {
      Audio.click();
      UI.hide(UI.el.overlayGameOver);
      startNewGame();
    });

    /* Main menu from game over */
    document.getElementById('btn-menu').addEventListener('click', () => {
      Audio.click();
      Loop.stop();
      UI.hide(UI.el.overlayGameOver);
      UI.showStart();
    });

    /* Pause button (right panel) */
    document.getElementById('btn-pause-game').addEventListener('click', () => {
      Audio.click();
      if (STATE.phase === 'playing') UI.showPause();
      else if (STATE.phase === 'paused') UI.resumeGame();
    });

    /* Restart button (right panel) */
    document.getElementById('btn-restart-game').addEventListener('click', () => {
      Audio.click();
      Loop.stop();
      UI.hide(UI.el.overlayPause);
      UI.hide(UI.el.overlayGameOver);
      startNewGame();
    });

    /* Mute toggle */
    document.getElementById('btn-mute').addEventListener('click', () => {
      STATE.isMuted = !STATE.isMuted;
      UI.updateMuteIcon();
    });

    /* Settings open/close */
    document.getElementById('btn-settings').addEventListener('click', () => {
      Audio.click();
      const panel = document.getElementById('settings-panel');
      panel.classList.toggle('hidden');
    });
    document.getElementById('settings-close').addEventListener('click', () => {
      document.getElementById('settings-panel').classList.add('hidden');
    });

    /* Difficulty buttons */
    document.querySelectorAll('.diff-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        Audio.click();
        document.querySelectorAll('.diff-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        STATE.difficulty = btn.dataset.diff;
      });
    });

    /* Mode checkboxes */
    document.getElementById('wrap-mode').addEventListener('change', (e) => {
      STATE.wrapMode = e.target.checked;
    });
    document.getElementById('obstacles-mode').addEventListener('change', (e) => {
      STATE.obstaclesMode = e.target.checked;
    });

    /* Settings toggles */
    document.getElementById('setting-sound').addEventListener('change', (e) => {
      STATE.soundEnabled = e.target.checked;
    });
    document.getElementById('setting-grid').addEventListener('change', (e) => {
      STATE.showGrid = e.target.checked;
    });
    document.getElementById('setting-glow').addEventListener('change', (e) => {
      STATE.showGlow = e.target.checked;
    });

    /* Mobile D-pad */
    document.getElementById('dpad-up').addEventListener('click', () => tryChangeDirection(0, -1));
    document.getElementById('dpad-down').addEventListener('click', () => tryChangeDirection(0, 1));
    document.getElementById('dpad-left').addEventListener('click', () => tryChangeDirection(-1, 0));
    document.getElementById('dpad-right').addEventListener('click', () => tryChangeDirection(1, 0));
  }

  /** Touch swipe detection on the canvas */
  function bindTouchSwipe() {
    let touchStartX = 0;
    let touchStartY = 0;

    STATE.canvas.addEventListener('touchstart', (e) => {
      touchStartX = e.changedTouches[0].screenX;
      touchStartY = e.changedTouches[0].screenY;
      e.preventDefault();
    }, { passive: false });

    STATE.canvas.addEventListener('touchend', (e) => {
      const dx = e.changedTouches[0].screenX - touchStartX;
      const dy = e.changedTouches[0].screenY - touchStartY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      const threshold = 20;  // Minimum swipe distance in px

      if (Math.max(absX, absY) < threshold) return;  // Too short, ignore

      if (absX > absY) {
        tryChangeDirection(dx > 0 ? 1 : -1, 0);
      } else {
        tryChangeDirection(0, dy > 0 ? 1 : -1);
      }
    }, { passive: false });
  }

  function init() {
    document.addEventListener('keydown', onKeyDown);
    bindButtons();
    bindTouchSwipe();
  }

  return { init };
})();

/* ═══════════════════════════════════════════════════
   HELPERS
═══════════════════════════════════════════════════ */

/**
 * Start a new game from scratch.
 * Reads current settings, runs countdown, then launches loop.
 */
function startNewGame() {
  Game.newGame();
  UI.hide(UI.el.overlayStart);
  UI.hide(UI.el.overlayGameOver);
  UI.hide(UI.el.overlayPause);

  UI.runCountdown(() => {
    Loop.start();
  });
}

/**
 * Resize the canvas to match its CSS display size.
 * Uses devicePixelRatio for sharp rendering on HiDPI screens.
 */
function resizeCanvas() {
  const canvas  = STATE.canvas;
  const display = canvas.getBoundingClientRect();
  const dpr     = window.devicePixelRatio || 1;

  canvas.width  = display.width  * dpr;
  canvas.height = display.height * dpr;

  STATE.ctx.scale(dpr, dpr);

  // Recalculate cell size based on actual display size
  STATE.cellPx  = display.width / CONFIG.GRID_SIZE;
  STATE.canvasPx = display.width;
}

/* ═══════════════════════════════════════════════════
   9. INIT
   Bootstrap the entire application
═══════════════════════════════════════════════════ */
function init() {
  // Canvas setup
  STATE.canvas = document.getElementById('game-canvas');
  STATE.ctx    = STATE.canvas.getContext('2d');

  resizeCanvas();

  // Load hi-score from localStorage
  const saved = parseInt(localStorage.getItem('serpentine_hiscore'), 10);
  STATE.hiScore = isNaN(saved) ? 0 : saved;
  UI.el.hiScoreDisplay.textContent = STATE.hiScore;

  // Wire up all input handlers
  Input.init();

  // Handle window resize (canvas needs re-scaling)
  window.addEventListener('resize', () => {
    resizeCanvas();
    // Re-render a static frame if not actively playing
    if (STATE.phase !== 'playing') {
      Renderer.render(0);
    }
  });

  // Show start screen
  UI.showStart();

  // Draw an idle frame so canvas isn't blank
  Renderer.render(0);
}

// Boot when DOM is ready
document.addEventListener('DOMContentLoaded', init);
