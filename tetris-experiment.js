// =============================================================================
//  Tetris Flow-State Experiment
//  Adaptive difficulty (staircase) + behavioral tracking for PsychoJS / Pavlovia
// =============================================================================

'use strict';

// ---------------------------------------------------------------------------
//  EXPERIMENT METADATA
// ---------------------------------------------------------------------------
const EXPERIMENT = {
  name:            'tetris-flow',
  version:         '1.0.0',
  psychopyVersion: '2024.2.4',   // declared for Pavlovia header compatibility
};

// ---------------------------------------------------------------------------
//  STAIRCASE CONTROLLER
//  2-down-1-up rule: needs 2 consecutive successes to step harder,
//  1 failure to step easier.  Converges near the 71% correct threshold.
//  "Success" = at least 1 line cleared on a piece landing.
//  "Failure" = piece tops out (game over trigger).
// ---------------------------------------------------------------------------
class Staircase {
  constructor({
    startSpeed   = 0.60,  // seconds per gravity drop
    minSpeed     = 0.07,  // fastest (hardest)
    maxSpeed     = 1.20,  // slowest (easiest)
    stepHarder   = 0.05,  // speed decrease per step up
    stepEasier   = 0.10,  // speed increase per step down
    nSuccessUp   = 2,     // consecutive successes required to go harder
    nFailureDown = 1,     // consecutive failures required to go easier
  } = {}) {
    this.currentSpeed          = startSpeed;
    this.minSpeed              = minSpeed;
    this.maxSpeed              = maxSpeed;
    this.stepHarder            = stepHarder;
    this.stepEasier            = stepEasier;
    this.nSuccessUp            = nSuccessUp;
    this.nFailureDown          = nFailureDown;

    this.consecutiveSuccesses  = 0;
    this.consecutiveFailures   = 0;
    this.difficultyLevel       = 0;   // integer; increases/decreases with staircase
    this.reversals             = 0;
    this.lastDirection         = null; // 'up' | 'down' | null

    this.history = [];   // {event, speed, level, t}
  }

  recordSuccess(t) {
    this.consecutiveSuccesses++;
    this.consecutiveFailures = 0;
    let changed = false;
    if (this.consecutiveSuccesses >= this.nSuccessUp) {
      this.currentSpeed   = Math.max(this.minSpeed, this.currentSpeed - this.stepHarder);
      this.difficultyLevel++;
      this.consecutiveSuccesses = 0;
      if (this.lastDirection === 'down') this.reversals++;
      this.lastDirection  = 'up';
      changed = true;
    }
    this.history.push({
      event: 'success', changed,
      speed: this.currentSpeed, level: this.difficultyLevel, t,
    });
  }

  recordFailure(t) {
    this.consecutiveFailures++;
    this.consecutiveSuccesses = 0;
    let changed = false;
    if (this.consecutiveFailures >= this.nFailureDown) {
      this.currentSpeed   = Math.min(this.maxSpeed, this.currentSpeed + this.stepEasier);
      this.difficultyLevel--;
      this.consecutiveFailures = 0;
      if (this.lastDirection === 'up') this.reversals++;
      this.lastDirection  = 'down';
      changed = true;
    }
    this.history.push({
      event: 'failure', changed,
      speed: this.currentSpeed, level: this.difficultyLevel, t,
    });
  }
}

// ---------------------------------------------------------------------------
//  BEHAVIOR TRACKER
//  Records every event with millisecond precision relative to session start.
//  Computes per-piece metrics (reaction time, keypress rate, IKI stats).
// ---------------------------------------------------------------------------
class BehaviorTracker {
  constructor() {
    this.sessionStart    = null;
    this.events          = [];      // raw event log
    this.trials          = [];      // per-piece summary rows
    this._piece          = null;    // current in-flight piece accumulator
    this._lastKeyT       = null;    // for IKI computation
    this._ikiBuffer      = [];      // sliding window of inter-keypress intervals
    this._IKI_WINDOW     = 30;      // IKIs to keep for rolling stats
  }

  // Call once when the game session starts
  startSession() {
    this.sessionStart = performance.now();
    this._log('session_start', {});
  }

  // Milliseconds elapsed since session start
  now() {
    return Math.round(performance.now() - this.sessionStart);
  }

  _log(type, data) {
    this.events.push({ t: this.now(), type, ...data });
  }

  // ---- game events --------------------------------------------------------

  onPieceSpawn(pieceType, speed, level) {
    const t = this.now();
    this._piece = {
      pieceType,
      spawnT:       t,
      firstKeyT:    null,
      keypresses:   [],
      linesCleared: 0,
      finalX:       null,
      finalY:       null,
      stackHeight:  null,
      boardDensity: null,
      dropSpeed:    speed,
      diffLevel:    level,
    };
    this._log('piece_spawn', { pieceType, speed, level });
  }

  onKeypress(key) {
    const t = this.now();
    if (this._piece && this._piece.firstKeyT === null) {
      this._piece.firstKeyT = t;
    }
    if (this._piece) {
      this._piece.keypresses.push({ key, t });
    }
    // Inter-keypress interval
    if (this._lastKeyT !== null) {
      const iki = t - this._lastKeyT;
      this._ikiBuffer.push(iki);
      if (this._ikiBuffer.length > this._IKI_WINDOW) this._ikiBuffer.shift();
    }
    this._lastKeyT = t;
    this._log('keypress', { key });
  }

  // Call after piece lands + lines counted
  onPieceLand(finalX, finalY, linesCleared, stackHeight, boardDensity, speed, level) {
    const t = this.now();
    if (!this._piece) return;
    const p = this._piece;
    p.finalX       = finalX;
    p.finalY       = finalY;
    p.linesCleared = linesCleared;
    p.stackHeight  = stackHeight;
    p.boardDensity = boardDensity;
    p.dropSpeed    = speed;
    p.diffLevel    = level;

    const duration      = t - p.spawnT;
    const reactionTime  = p.firstKeyT !== null ? p.firstKeyT - p.spawnT : null;
    const nKeypresses   = p.keypresses.length;
    const keypressRate  = duration > 0 ? (nKeypresses / (duration / 1000)).toFixed(3) : null;
    const ikiStats      = this._rollingIKIStats();

    const trial = {
      trial:          this.trials.length + 1,
      pieceType:      p.pieceType,
      spawnT:         p.spawnT,
      duration,
      reactionTime,
      nKeypresses,
      keypressRate:   keypressRate !== null ? parseFloat(keypressRate) : null,
      linesCleared:   p.linesCleared,
      finalX:         p.finalX,
      finalY:         p.finalY,
      stackHeight:    p.stackHeight,
      boardDensity:   p.boardDensity !== null ? parseFloat(p.boardDensity.toFixed(4)) : null,
      dropSpeed:      parseFloat(speed.toFixed(4)),
      diffLevel:      level,
      ikiMean:        ikiStats ? parseFloat(ikiStats.mean.toFixed(2))  : null,
      ikiCV:          ikiStats ? parseFloat(ikiStats.cv.toFixed(4))    : null,
    };
    this.trials.push(trial);
    this._log('piece_land', { finalX, finalY, linesCleared, stackHeight, boardDensity });
    this._piece = null;
  }

  onLineClear(n) {
    this._log('line_clear', { n });
  }

  onGameOver() {
    this._log('game_over', {});
  }

  onStaircaseStep(direction, speed, level) {
    this._log('staircase_step', { direction, speed, level });
  }

  // ---- rolling IKI statistics --------------------------------------------
  _rollingIKIStats() {
    const buf = this._ikiBuffer;
    if (buf.length < 3) return null;
    const n    = buf.length;
    const mean = buf.reduce((a, b) => a + b, 0) / n;
    const sd   = Math.sqrt(buf.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
    const cv   = mean > 0 ? sd / mean : null;
    return { mean, sd, cv };
  }

  // ---- session summary ---------------------------------------------------
  getSummary() {
    const td = this.trials;
    if (!td.length) return {};
    const totalLines  = td.reduce((a, t) => a + t.linesCleared, 0);
    const validRT     = td.map(t => t.reactionTime).filter(v => v !== null);
    const meanRT      = validRT.length
      ? validRT.reduce((a, b) => a + b, 0) / validRT.length : null;
    const allIKI      = this._ikiBuffer;
    const ikiStats    = this._rollingIKIStats();
    return {
      totalTrials:     td.length,
      totalLines,
      meanRT:          meanRT ? parseFloat(meanRT.toFixed(2)) : null,
      finalSpeed:      td[td.length - 1]?.dropSpeed ?? null,
      finalDiffLevel:  td[td.length - 1]?.diffLevel ?? null,
      sessionDuration: this.now(),
      ikiMean:         ikiStats ? parseFloat(ikiStats.mean.toFixed(2)) : null,
      ikiCV:           ikiStats ? parseFloat(ikiStats.cv.toFixed(4))   : null,
    };
  }
}

// ---------------------------------------------------------------------------
//  DATA EXPORTER
//  Produces:
//    1. Trial-level CSV  (PsychoJS / Pavlovia format)
//    2. Raw event log CSV
//    3. Pavlovia-compatible JSON
// ---------------------------------------------------------------------------
class DataExporter {
  constructor(participantInfo, tracker, staircase) {
    this.info      = participantInfo;
    this.tracker   = tracker;
    this.staircase = staircase;
  }

  // Helper: convert array of objects → CSV string
  _toCSV(rows) {
    if (!rows.length) return '';
    const headers = Object.keys(rows[0]);
    const escape  = v => {
      if (v === null || v === undefined) return '';
      const s = String(v);
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [
      headers.join(','),
      ...rows.map(row => headers.map(h => escape(row[h])).join(',')),
    ].join('\n');
  }

  // PsychoJS-compatible trial CSV
  // Each row = one piece (trial).  Participant/session info repeated per row.
  toTrialCSV() {
    const { participant, session, age, handedness, date } = this.info;
    const rows = this.tracker.trials.map(t => ({
      participant,
      session,
      age,
      handedness,
      date,
      expName:         EXPERIMENT.name,
      expVersion:      EXPERIMENT.version,
      psychopyVersion: EXPERIMENT.psychopyVersion,
      ...t,
    }));
    return this._toCSV(rows);
  }

  // Raw event log CSV
  toEventCSV() {
    const { participant, session, date } = this.info;
    const rows = this.tracker.events.map(({ t, type, ...data }) => ({
      participant,
      session,
      date,
      t_ms: t,
      event_type: type,
      data: JSON.stringify(data),
    }));
    return this._toCSV(rows);
  }

  // Pavlovia JSON (full data + staircase history + flow questionnaire)
  toPavloviaJSON() {
    return JSON.stringify({
      experiment:       EXPERIMENT,
      participantInfo:  this.info,
      trials:           this.tracker.trials,
      events:           this.tracker.events,
      staircaseHistory: this.staircase.history,
      flowQuestionnaire: this.info.flowResponses || null,
      summary:          this.tracker.getSummary(),
    }, null, 2);
  }

  _download(filename, content, mime = 'text/csv;charset=utf-8;') {
    const blob = new Blob(['﻿' + content], { type: mime }); // BOM for Excel compat
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  downloadAll() {
    const { participant, date } = this.info;
    const safeName = `${participant}_${EXPERIMENT.name}_${date.replace(/[/:]/g, '-')}`;
    this._download(`${safeName}_trials.csv`,  this.toTrialCSV());
    setTimeout(() => this._download(`${safeName}_events.csv`, this.toEventCSV()), 600);
    setTimeout(() => this._download(`${safeName}_pavlovia.json`,
      this.toPavloviaJSON(), 'application/json'), 1200);
  }
}

// ---------------------------------------------------------------------------
//  TETRIS GAME ENGINE  (instrumented)
// ---------------------------------------------------------------------------

var KEY     = { ESC: 27, SPACE: 32, LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40 };
var DIR     = { UP: 0, RIGHT: 1, DOWN: 2, LEFT: 3, MIN: 0, MAX: 3 };

var canvas, ctx, ucanvas, uctx;
var nx = 10, ny = 20, nu = 5;
var dx, dy;
var blocks, actions, playing, dt, current, next, score, vscore, rows, step;
var invalid = {};

// Piece definitions
var i = { size: 4, blocks: [0x0F00, 0x2222, 0x00F0, 0x4444], color: 'cyan',   label: 'I' };
var j = { size: 3, blocks: [0x44C0, 0x8E00, 0x6440, 0x0E20], color: 'blue',   label: 'J' };
var l = { size: 3, blocks: [0x4460, 0x0E80, 0xC440, 0x2E00], color: 'orange', label: 'L' };
var o = { size: 2, blocks: [0xCC00, 0xCC00, 0xCC00, 0xCC00], color: 'yellow', label: 'O' };
var s = { size: 3, blocks: [0x06C0, 0x8C40, 0x6C00, 0x4620], color: 'green',  label: 'S' };
var t = { size: 3, blocks: [0x0E40, 0x4C40, 0x4E00, 0x4640], color: 'purple', label: 'T' };
var z = { size: 3, blocks: [0x0C60, 0x4C80, 0xC600, 0x2640], color: 'red',    label: 'Z' };

var pieces = [];
function randomPiece() {
  if (pieces.length === 0)
    pieces = [i,i,i,i,j,j,j,j,l,l,l,l,o,o,o,o,s,s,s,s,t,t,t,t,z,z,z,z];
  var type = pieces.splice(Math.floor(Math.random() * pieces.length), 1)[0];
  return { type, dir: DIR.UP, x: Math.round(Math.random() * (nx - type.size)), y: 0 };
}

function eachblock(type, x, y, dir, fn) {
  var bit, row = 0, col = 0, blocks = type.blocks[dir];
  for (bit = 0x8000; bit > 0; bit >>= 1) {
    if (blocks & bit) fn(x + col, y + row);
    if (++col === 4) { col = 0; row++; }
  }
}

function occupied(type, x, y, dir) {
  var result = false;
  eachblock(type, x, y, dir, function(bx, by) {
    if (bx < 0 || bx >= nx || by < 0 || by >= ny || getBlock(bx, by)) result = true;
  });
  return result;
}
function unoccupied(type, x, y, dir) { return !occupied(type, x, y, dir); }

function getBlock(x, y)       { return (blocks && blocks[x] ? blocks[x][y] : null); }
function setBlock(x, y, type) { blocks[x] = blocks[x] || []; blocks[x][y] = type; invalidate(); }
function clearBlocks()        { blocks = []; invalidate(); }

// ---- stack metrics --------------------------------------------------------
function getStackHeight() {
  for (var y = 0; y < ny; y++) {
    for (var x = 0; x < nx; x++) {
      if (getBlock(x, y)) return ny - y;
    }
  }
  return 0;
}

function getBoardDensity() {
  var filled = 0;
  for (var x = 0; x < nx; x++) {
    for (var y = 0; y < ny; y++) {
      if (getBlock(x, y)) filled++;
    }
  }
  return filled / (nx * ny);
}

// ---- scoring / rows -------------------------------------------------------
function setVisualScore(n) { vscore = (n !== undefined ? n : score); invalidateScore(); }
function setScore(n)       { score = n; setVisualScore(n); }
function addScore(n)       { score += n; }
function clearScore()      { setScore(0); }
function setRows(n)        { rows = n; step = staircase.currentSpeed; invalidateRows(); }
function addRows(n)        { setRows(rows + n); }
function clearRows()       { setRows(0); }
function clearActions()    { actions = []; }

function setCurrentPiece(piece) {
  current = piece || randomPiece();
  if (playing) {
    tracker.onPieceSpawn(current.type.label, staircase.currentSpeed, staircase.difficultyLevel);
  }
  invalidate();
}
function setNextPiece(piece) { next = piece || randomPiece(); invalidateNext(); }

// ---- game control ---------------------------------------------------------
function play() {
  document.getElementById('screen-game-start').style.display = 'none';
  tracker.startSession();
  playing = true;  // must be true before reset() so onPieceSpawn fires
  reset();
}

function lose() {
  document.getElementById('screen-game-start').style.display = 'flex';
  setVisualScore();
  playing = false;

  // Staircase: top-out = failure
  tracker.onGameOver();
  const t = tracker.now();
  staircase.recordFailure(t);
  tracker.onStaircaseStep('easier', staircase.currentSpeed, staircase.difficultyLevel);
  step = staircase.currentSpeed;

  // After a short pause show questionnaire
  setTimeout(showQuestionnaire, 600);
}

function reset() {
  dt = 0;
  clearActions();
  clearBlocks();
  clearRows();
  clearScore();
  setCurrentPiece(next);
  setNextPiece();
}

// ---- game loop ------------------------------------------------------------
function update(idt) {
  if (playing) {
    if (vscore < score) setVisualScore(vscore + 1);
    handle(actions.shift());
    dt += idt;
    if (dt > step) {
      dt -= step;
      drop();
    }
  }
}

function handle(action) {
  switch (action) {
    case DIR.LEFT:  move(DIR.LEFT);  break;
    case DIR.RIGHT: move(DIR.RIGHT); break;
    case DIR.UP:    rotate();        break;
    case DIR.DOWN:  drop();          break;
  }
}

function move(dir) {
  var x = current.x, y = current.y;
  if (dir === DIR.RIGHT) x++;
  else if (dir === DIR.LEFT) x--;
  else if (dir === DIR.DOWN) y++;
  if (unoccupied(current.type, x, y, current.dir)) {
    current.x = x; current.y = y;
    invalidate();
    return true;
  }
  return false;
}

function rotate() {
  var nd = (current.dir === DIR.MAX ? DIR.MIN : current.dir + 1);
  if (unoccupied(current.type, current.x, current.y, nd)) {
    current.dir = nd;
    invalidate();
  }
}

var _pendingLines = 0; // lines cleared during current piece landing

function drop() {
  if (!move(DIR.DOWN)) {
    addScore(10);
    _pendingLines = 0;
    dropPiece();
    removeLines();

    // Capture metrics before setting new piece
    var sh  = getStackHeight();
    var den = getBoardDensity();
    tracker.onPieceLand(
      current.x, current.y, _pendingLines,
      sh, den,
      staircase.currentSpeed, staircase.difficultyLevel
    );

    // Staircase: success if at least 1 line cleared
    var t = tracker.now();
    if (_pendingLines > 0) {
      staircase.recordSuccess(t);
      tracker.onStaircaseStep('harder', staircase.currentSpeed, staircase.difficultyLevel);
    }
    step = staircase.currentSpeed;

    setCurrentPiece(next);
    setNextPiece(randomPiece());
    clearActions();

    if (occupied(current.type, current.x, current.y, current.dir)) {
      lose();
    }
  }
}

function dropPiece() {
  eachblock(current.type, current.x, current.y, current.dir, function(x, y) {
    setBlock(x, y, current.type);
  });
}

function removeLines() {
  var n = 0;
  for (var y = ny; y > 0; --y) {
    var complete = true;
    for (var x = 0; x < nx; x++) { if (!getBlock(x, y)) { complete = false; break; } }
    if (complete) { removeLine(y); y++; n++; }
  }
  if (n > 0) {
    addRows(n);
    addScore(100 * Math.pow(2, n - 1));
    tracker.onLineClear(n);
    _pendingLines += n;
  }
}

function removeLine(n) {
  for (var y = n; y >= 0; --y)
    for (var x = 0; x < nx; x++)
      setBlock(x, y, y === 0 ? null : getBlock(x, y - 1));
}

// ---- keyboard -------------------------------------------------------------
function keydown(ev) {
  var handled = false;
  if (playing) {
    switch (ev.keyCode) {
      case KEY.LEFT:  actions.push(DIR.LEFT);  tracker.onKeypress('left');  handled = true; break;
      case KEY.RIGHT: actions.push(DIR.RIGHT); tracker.onKeypress('right'); handled = true; break;
      case KEY.UP:    actions.push(DIR.UP);    tracker.onKeypress('rotate'); handled = true; break;
      case KEY.DOWN:  actions.push(DIR.DOWN);  tracker.onKeypress('down');  handled = true; break;
      case KEY.ESC:   lose();                                                handled = true; break;
    }
  } else if (ev.keyCode === KEY.SPACE) {
    play(); handled = true;
  }
  if (handled) ev.preventDefault();
}

// ---- rendering ------------------------------------------------------------
function invalidate()      { invalid.court = true; }
function invalidateNext()  { invalid.next  = true; }
function invalidateScore() { invalid.score = true; }
function invalidateRows()  { invalid.rows  = true; }

function draw() {
  ctx.save();
  ctx.lineWidth = 1;
  ctx.translate(0.5, 0.5);
  drawCourt();
  drawNext();
  drawScore();
  drawRows();
  ctx.restore();
}

function drawCourt() {
  if (!invalid.court) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (playing) drawPiece(ctx, current.type, current.x, current.y, current.dir);
  for (var y = 0; y < ny; y++)
    for (var x = 0; x < nx; x++) {
      var block = getBlock(x, y);
      if (block) drawBlock(ctx, x, y, block.color);
    }
  ctx.strokeRect(0, 0, nx * dx - 1, ny * dy - 1);
  invalid.court = false;
}

function drawNext() {
  if (!invalid.next) return;
  var padding = (nu - next.type.size) / 2;
  uctx.save();
  uctx.translate(0.5, 0.5);
  uctx.clearRect(0, 0, nu * dx, nu * dy);
  drawPiece(uctx, next.type, padding, padding, next.dir);
  uctx.strokeStyle = 'black';
  uctx.strokeRect(0, 0, nu * dx - 1, nu * dy - 1);
  uctx.restore();
  invalid.next = false;
}

function drawScore() {
  if (!invalid.score) return;
  document.getElementById('score').innerHTML = ('00000' + Math.floor(vscore)).slice(-5);
  invalid.score = false;
}

function drawRows() {
  if (!invalid.rows) return;
  document.getElementById('rows').innerHTML = rows;
  invalid.rows = false;
}

function drawPiece(c, type, x, y, dir) {
  eachblock(type, x, y, dir, function(bx, by) { drawBlock(c, bx, by, type.color); });
}

function drawBlock(c, x, y, color) {
  c.fillStyle = color;
  c.fillRect(x * dx, y * dy, dx, dy);
  c.strokeRect(x * dx, y * dy, dx, dy);
}

function resize() {
  canvas.width   = canvas.clientWidth;
  canvas.height  = canvas.clientHeight;
  ucanvas.width  = ucanvas.clientWidth;
  ucanvas.height = ucanvas.clientHeight;
  dx = canvas.width  / nx;
  dy = canvas.height / ny;
  invalidate();
  invalidateNext();
}

// ---------------------------------------------------------------------------
//  EXPERIMENT UI
// ---------------------------------------------------------------------------

var staircase, tracker, exporter;

function showScreen(id) {
  ['screen-welcome','screen-instructions','screen-game','screen-questionnaire','screen-results']
    .forEach(s => document.getElementById(s).style.display = 'none');
  document.getElementById(id).style.display = 'flex';
}

function initParticipantForm() {
  document.getElementById('btn-start-instructions').addEventListener('click', function() {
    var participant = document.getElementById('input-participant').value.trim();
    var session     = document.getElementById('input-session').value.trim();
    var age         = document.getElementById('input-age').value.trim();
    var handedness  = document.getElementById('input-handedness').value;

    if (!participant) { alert('Please enter a Participant ID.'); return; }

    var now    = new Date();
    var date   = now.toISOString().slice(0, 19).replace('T', '_');

    // Stash participant info on the exporter later
    window._participantInfo = {
      participant, session: session || '001', age: age || '', handedness, date,
    };
    showScreen('screen-instructions');
  });

  document.getElementById('btn-go-game').addEventListener('click', function() {
    showScreen('screen-game');
    initGame();
  });
}

function initGame() {
  var info    = window._participantInfo;
  staircase   = new Staircase({});
  tracker     = new BehaviorTracker();
  exporter    = new DataExporter(info, tracker, staircase);

  canvas      = document.getElementById('canvas');
  ctx         = canvas.getContext('2d');
  ucanvas     = document.getElementById('upcoming');
  uctx        = ucanvas.getContext('2d');

  document.addEventListener('keydown', keydown, false);
  window.addEventListener('resize', resize, false);
  resize();
  reset();

  var last = performance.now();
  function frame() {
    var now = performance.now();
    update(Math.min(1, (now - last) / 1000));
    draw();
    last = now;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// ---- Post-game questionnaire ---------------------------------------------
var FLOW_ITEMS = [
  { id: 'q1', text: 'I was fully concentrated on the game.' },
  { id: 'q2', text: 'Time seemed to pass very quickly.' },
  { id: 'q3', text: 'The difficulty felt matched to my skill level.' },
  { id: 'q4', text: 'I felt in control of what I was doing.' },
  { id: 'q5', text: 'I enjoyed playing the game.' },
];

function showQuestionnaire() {
  var container = document.getElementById('questionnaire-items');
  container.innerHTML = '';

  FLOW_ITEMS.forEach(function(item) {
    var div = document.createElement('div');
    div.className = 'q-item';
    div.innerHTML = `
      <p class="q-text">${item.text}</p>
      <div class="q-scale">
        ${[1,2,3,4,5,6,7].map(v => `
          <label class="q-label">
            <input type="radio" name="${item.id}" value="${v}" required>
            <span>${v}</span>
          </label>`).join('')}
      </div>
      <div class="q-anchors"><span>Strongly disagree</span><span>Strongly agree</span></div>
    `;
    container.appendChild(div);
  });

  document.getElementById('btn-submit-questionnaire').onclick = submitQuestionnaire;
  showScreen('screen-questionnaire');
}

function submitQuestionnaire() {
  var responses = {};
  var complete  = true;
  FLOW_ITEMS.forEach(function(item) {
    var sel = document.querySelector(`input[name="${item.id}"]:checked`);
    if (!sel) { complete = false; return; }
    responses[item.id] = parseInt(sel.value);
  });
  if (!complete) { alert('Please answer all questions before continuing.'); return; }

  window._participantInfo.flowResponses = responses;
  // Flow composite score (mean of all items, range 1-7)
  var vals  = Object.values(responses);
  var total = vals.reduce((a, b) => a + b, 0) / vals.length;
  window._participantInfo.flowScore = parseFloat(total.toFixed(2));

  showResults();
}

function showResults() {
  var summary = tracker.getSummary();
  var info    = window._participantInfo;
  document.getElementById('result-participant').textContent = info.participant;
  document.getElementById('result-trials').textContent     = summary.totalTrials;
  document.getElementById('result-lines').textContent      = summary.totalLines;
  document.getElementById('result-rt').textContent         =
    summary.meanRT !== null ? summary.meanRT + ' ms' : '—';
  document.getElementById('result-level').textContent      =
    summary.finalDiffLevel !== null ? summary.finalDiffLevel : '—';
  document.getElementById('result-flow').textContent       =
    info.flowScore !== undefined ? info.flowScore + ' / 7' : '—';

  document.getElementById('btn-download').onclick = function() {
    exporter.downloadAll();
  };
  showScreen('screen-results');
}

// ---------------------------------------------------------------------------
//  BOOT
// ---------------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', function() {
  showScreen('screen-welcome');
  initParticipantForm();
});
