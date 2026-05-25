/**
 * ╔══════════════════════════════════════════════════════════╗
 * ║       POLYMARKET DEMO BOT — BTC / ETH / SOL             ║
 * ║       Paper Trading Only — No Real Money Involved        ║
 * ╚══════════════════════════════════════════════════════════╝
 *
 * STRATEGY MATH (verified):
 * ─────────────────────────────────────────────────────────
 *  Entry:       $0.02 × 500 shares  = $10.00 per side
 *  Take Profit: $0.04 × 500 shares  = $20.00 revenue
 *  Gross Profit per TP hit:          = $10.00  (+100% ROI)
 *  Max risk per window:              = $10.00  (one side)
 *  Risk / Reward ratio:              = 1 : 1
 *
 * LOGIC PER 5-MINUTE WINDOW:
 *  1. Place LIMIT BUY YES @ $0.02 for 500 shares
 *  2. Place LIMIT BUY NO  @ $0.02 for 500 shares
 *  3. First side to fill → cancel the other side
 *  4. Set LIMIT SELL @ $0.04 (Take Profit)
 *  5. TP hit → record profit, start new window
 *  6. Window expires → close at market, self-correct, restart
 *
 * SELF-CORRECTION (every 5 windows):
 *  Analyzes win rate and adjusts TP threshold if needed
 */

const express = require('express');
const WebSocket = require('ws');
const http = require('http');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

// ═══════════════════════ CONFIGURATION ═══════════════════════

const CONFIG = {
  ENTRY_PRICE:      0.02,           // Limit buy price per share
  TP_PRICE:         0.04,           // Take profit sell price per share
  SHARES:           500,            // Shares per order
  WINDOW_MS:        5 * 60 * 1000,  // 5-minute windows (ms)
  TICK_MS:          1000,           // 1-second price updates
  STARTING_BALANCE: 5000.00,        // Paper trading start balance
};

// Derived math — do not change these
const ENTRY_COST   = +(CONFIG.ENTRY_PRICE * CONFIG.SHARES).toFixed(2);   // $10.00
const TP_REVENUE   = +(CONFIG.TP_PRICE    * CONFIG.SHARES).toFixed(2);   // $20.00
const GROSS_PROFIT = +(TP_REVENUE - ENTRY_COST).toFixed(2);              // $10.00

// ═══════════════════════ PAIR DEFINITIONS ════════════════════

// Each pair simulates a real Polymarket prediction market.
// YES price = probability the crypto hits the target (0 to 1)
// NO price  = 1 - YES price
// BTC starts near YES=0.06 → YES orders fill first
// ETH starts near YES=0.94 → NO orders fill first  (NO=0.06)
// SOL starts near YES=0.50 → random fills

const PAIR_DEFS = [
  {
    symbol:     'BTC',
    fullName:   'Bitcoin',
    market:     'Will BTC exceed $120K before Jul 1, 2026?',
    color:      '#f7931a',
    initialYes: 0.06,
    volatility: 0.009,
  },
  {
    symbol:     'ETH',
    fullName:   'Ethereum',
    market:     'Will ETH exceed $5,000 before Jul 1, 2026?',
    color:      '#627eea',
    initialYes: 0.94,
    volatility: 0.011,
  },
  {
    symbol:     'SOL',
    fullName:   'Solana',
    market:     'Will SOL exceed $300 before Jul 1, 2026?',
    color:      '#9945ff',
    initialYes: 0.50,
    volatility: 0.013,
  },
];

// ═══════════════════════ GLOBAL STATE ════════════════════════

let balance            = CONFIG.STARTING_BALANCE;
let totalPnl           = 0;
let globalWindowCount  = 0;
let selfCorrectionLog  = [];
let markets            = {};

// ═══════════════════════ MARKET FACTORY ══════════════════════

function createMarket(def) {
  const m = {
    ...def,
    // Live prices
    yesPrice:     def.initialYes,
    noPrice:      +(1 - def.initialYes).toFixed(4),
    yesBid:       +(def.initialYes - 0.003).toFixed(4),
    yesAsk:       +(def.initialYes + 0.003).toFixed(4),
    noBid:        +(1 - def.initialYes - 0.003).toFixed(4),
    noAsk:        +(1 - def.initialYes + 0.003).toFixed(4),
    prevYesPrice: def.initialYes,

    // Price history (60 points for chart)
    priceHistory: Array.from({ length: 60 }, () => def.initialYes),

    // Simulation internals
    trend:         (Math.random() - 0.5) * 0.001,
    momentum:      0,
    momentumTimer: Math.floor(Math.random() * 20) + 5,

    // Window state machine
    state:        'SEARCHING', // SEARCHING | LONG_YES | LONG_NO | WIN | EXPIRED
    windowNumber: 1,
    windowStart:  Date.now(),

    // Open orders
    orders: {
      yesBuy:  { price: CONFIG.ENTRY_PRICE, shares: CONFIG.SHARES, status: 'OPEN' },
      noBuy:   { price: CONFIG.ENTRY_PRICE, shares: CONFIG.SHARES, status: 'OPEN' },
      yesSell: null,
      noSell:  null,
    },

    // Active position
    trade: null,

    // Scoreboard
    pnl:         0,
    totalTrades: 0,
    wins:        0,
    losses:      0,
    skipped:     0,

    // UI data
    history: [],
    log:     [],
  };

  addLog(m, `🚀 ${m.symbol} initialized | W#1 | BUY YES @$${CONFIG.ENTRY_PRICE} & BUY NO @$${CONFIG.ENTRY_PRICE} — SCANNING`, 'info');
  return m;
}

PAIR_DEFS.forEach(def => { markets[def.symbol] = createMarket(def); });

// ═══════════════════════ PRICE ENGINE ════════════════════════

function updatePrice(m) {
  m.prevYesPrice = m.yesPrice;

  // 1. Slow trend drift (±0.5 bps per tick)
  m.trend += (Math.random() - 0.5) * 0.0004;
  m.trend  = Math.max(-0.006, Math.min(0.006, m.trend));

  // 2. Periodic momentum events — creates real-looking spikes that can
  //    push prices to the 0.02 zone and trigger fills
  m.momentumTimer--;
  if (m.momentumTimer <= 0) {
    m.momentumTimer = 12 + Math.floor(Math.random() * 25);
    m.momentum = (Math.random() - 0.5) * 0.055;  // ±2.75% spike
    addLog(m, `📡 Market signal — momentum ${m.momentum > 0 ? '▲' : '▼'} ${Math.abs(m.momentum * 100).toFixed(2)}%`, 'info');
  }
  m.momentum *= 0.88; // Decay

  // 3. Gaussian noise
  const noise = (Math.random() - 0.5) * m.volatility * 2;

  // 4. Apply all forces
  m.yesPrice += m.trend + m.momentum + noise;
  m.yesPrice  = Math.max(0.005, Math.min(0.995, m.yesPrice));
  m.noPrice   = +(1 - m.yesPrice).toFixed(4);

  // 5. Bid/ask spread (0.3–0.6%)
  const half = 0.0015 + Math.random() * 0.0015;
  m.yesBid = Math.max(0.003, +(m.yesPrice - half).toFixed(4));
  m.yesAsk = Math.min(0.997, +(m.yesPrice + half).toFixed(4));
  m.noBid  = Math.max(0.003, +(m.noPrice  - half).toFixed(4));
  m.noAsk  = Math.min(0.997, +(m.noPrice  + half).toFixed(4));

  // 6. Record history
  m.priceHistory.push(+m.yesPrice.toFixed(4));
  if (m.priceHistory.length > 60) m.priceHistory.shift();
}

// ═══════════════════════ ORDER ENGINE ════════════════════════

function checkOrders(m) {
  const elapsed   = Date.now() - m.windowStart;
  const remaining = CONFIG.WINDOW_MS - elapsed;

  if (m.state === 'SEARCHING') {
    // YES fill: market ask drops to our limit bid
    if (m.yesAsk <= CONFIG.ENTRY_PRICE) { fillSide(m, 'YES'); return; }
    // NO fill: market ask drops to our limit bid
    if (m.noAsk  <= CONFIG.ENTRY_PRICE) { fillSide(m, 'NO');  return; }
    // Window timed out with no fill
    if (remaining <= 0) expireWindow(m, 'SEARCHING');
  }

  else if (m.state === 'LONG_YES') {
    // TP: market bid rises to our sell price
    if (m.yesBid >= CONFIG.TP_PRICE) { hitTP(m, 'YES'); return; }
    if (remaining <= 0)               { expireWindow(m, 'LONG_YES'); }
  }

  else if (m.state === 'LONG_NO') {
    if (m.noBid >= CONFIG.TP_PRICE) { hitTP(m, 'NO'); return; }
    if (remaining <= 0)              { expireWindow(m, 'LONG_NO'); }
  }
}

function fillSide(m, side) {
  const isYes = side === 'YES';

  m.state = isYes ? 'LONG_YES' : 'LONG_NO';

  m.orders[isYes ? 'yesBuy' : 'noBuy'].status  = 'FILLED';
  m.orders[isYes ? 'noBuy' : 'yesBuy'].status  = 'CANCELLED';
  m.orders[isYes ? 'yesSell' : 'noSell']       = {
    price: CONFIG.TP_PRICE, shares: CONFIG.SHARES, status: 'OPEN'
  };

  m.trade = {
    side,
    entryPrice: CONFIG.ENTRY_PRICE,
    shares:     CONFIG.SHARES,
    cost:       ENTRY_COST,
    fillTime:   Date.now(),
  };
  balance -= ENTRY_COST;

  addLog(
    m,
    `✅ ${side} BUY FILLED @ $${CONFIG.ENTRY_PRICE} | Qty: ${CONFIG.SHARES} | Cost: $${ENTRY_COST} | ${isYes ? 'NO' : 'YES'} ORDER CANCELLED | TP @ $${CONFIG.TP_PRICE}`,
    'fill'
  );
}

function hitTP(m, side) {
  const isYes   = side === 'YES';
  const holdSec = Math.round((Date.now() - m.trade.fillTime) / 1000);

  m.state = 'WIN';
  m.orders[isYes ? 'yesSell' : 'noSell'].status = 'FILLED';

  m.pnl      += GROSS_PROFIT;
  totalPnl   += GROSS_PROFIT;
  balance    += TP_REVENUE;
  m.wins++;
  m.totalTrades++;

  addLog(
    m,
    `🎯 TP HIT ${side} @ $${CONFIG.TP_PRICE} | Revenue: $${TP_REVENUE} | Profit: +$${GROSS_PROFIT} | Hold: ${holdSec}s`,
    'win'
  );
  addHistory(m, 'WIN', side, GROSS_PROFIT, holdSec);

  globalWindowCount++;
  if (globalWindowCount % 5 === 0) runSelfCorrection();

  setTimeout(() => startNewWindow(m), 1800);
}

function expireWindow(m, reason) {
  let pnlChange = 0;
  let result    = 'SKIP';

  if (reason === 'LONG_YES' || reason === 'LONG_NO') {
    const isYes    = reason === 'LONG_YES';
    const closePrice = isYes ? m.yesBid : m.noBid;
    const revenue  = closePrice * CONFIG.SHARES;
    pnlChange      = (closePrice - CONFIG.ENTRY_PRICE) * CONFIG.SHARES;
    balance       += revenue;
    result         = pnlChange >= 0 ? 'WIN' : 'LOSS';
    if (result === 'WIN') m.wins++; else m.losses++;
    m.totalTrades++;
    const side = isYes ? 'YES' : 'NO';
    addLog(
      m,
      `⏰ WINDOW EXPIRED | Closed ${side} @ $${closePrice.toFixed(4)} | P&L: ${pnlChange >= 0 ? '+' : ''}$${pnlChange.toFixed(2)}`,
      result === 'WIN' ? 'win' : 'loss'
    );
    addHistory(m, result, side, pnlChange, 300);
  } else {
    m.skipped++;
    addLog(m, `⏰ WINDOW EXPIRED | No fill — orders cancelled | Restarting scan`, 'info');
  }

  m.pnl    += pnlChange;
  totalPnl += pnlChange;
  m.state   = 'EXPIRED';

  globalWindowCount++;
  if (globalWindowCount % 5 === 0) runSelfCorrection();

  setTimeout(() => startNewWindow(m), 1200);
}

function startNewWindow(m) {
  m.windowStart  = Date.now();
  m.windowNumber++;
  m.state        = 'SEARCHING';
  m.trade        = null;
  m.orders = {
    yesBuy:  { price: CONFIG.ENTRY_PRICE, shares: CONFIG.SHARES, status: 'OPEN' },
    noBuy:   { price: CONFIG.ENTRY_PRICE, shares: CONFIG.SHARES, status: 'OPEN' },
    yesSell: null,
    noSell:  null,
  };
  addLog(m, `🔄 Window #${m.windowNumber} | BUY YES @$${CONFIG.ENTRY_PRICE} & BUY NO @$${CONFIG.ENTRY_PRICE} placed — SCANNING`, 'info');
}

// ═══════════════════════ SELF-CORRECTION ═════════════════════

function runSelfCorrection() {
  const allM       = Object.values(markets);
  const totalT     = allM.reduce((s, m) => s + m.totalTrades, 0);
  const totalW     = allM.reduce((s, m) => s + m.wins, 0);
  const winRate    = totalT > 0 ? +(totalW / totalT * 100).toFixed(1) : 0;
  const currentTp  = CONFIG.TP_PRICE;
  let action;

  if (totalT === 0) {
    action = 'Insufficient data — maintaining parameters';
  } else if (winRate >= 65) {
    action = `Win rate ${winRate}% ✓ OPTIMAL — Entry $${CONFIG.ENTRY_PRICE} / TP $${CONFIG.TP_PRICE} unchanged`;
  } else if (winRate >= 45) {
    action = `Win rate ${winRate}% ~ ACCEPTABLE — Monitoring fill frequency vs hold duration`;
  } else if (winRate >= 25) {
    CONFIG.TP_PRICE = Math.min(0.06, +(CONFIG.TP_PRICE + 0.004).toFixed(3));
    action = `Win rate ${winRate}% ⚠ SUBOPTIMAL — TP widened $${currentTp} → $${CONFIG.TP_PRICE}`;
  } else {
    CONFIG.TP_PRICE = Math.min(0.08, +(CONFIG.TP_PRICE + 0.008).toFixed(3));
    action = `Win rate ${winRate}% ✗ CRITICAL — TP aggressively widened to $${CONFIG.TP_PRICE}`;
  }

  selfCorrectionLog.unshift({
    ts:          new Date().toLocaleTimeString(),
    window:      globalWindowCount,
    winRate,
    totalTrades: totalT,
    totalPnl:    +totalPnl.toFixed(2),
    action,
  });
  if (selfCorrectionLog.length > 8) selfCorrectionLog.pop();

  console.log(`[SELF-CORRECT W${globalWindowCount}] ${action}`);
}

// ═══════════════════════ HELPERS ═════════════════════════════

function addLog(m, message, type = 'info') {
  m.log.unshift({ time: new Date().toLocaleTimeString(), message, type });
  if (m.log.length > 20) m.log.pop();
  console.log(`[${m.symbol}] ${message}`);
}

function addHistory(m, result, side, pnl, holdTime) {
  m.history.unshift({
    window:   m.windowNumber,
    result,
    side,
    pnl:      +pnl.toFixed(2),
    holdTime,
    time:     new Date().toLocaleTimeString(),
  });
  if (m.history.length > 12) m.history.pop();
}

// ═══════════════════════ BROADCAST ═══════════════════════════

function broadcast(payload) {
  const json = JSON.stringify(payload);
  wss.clients.forEach(ws => {
    if (ws.readyState === WebSocket.OPEN) ws.send(json);
  });
}

// ═══════════════════════ MAIN LOOP ════════════════════════════

setInterval(() => {
  const now = Date.now();
  Object.values(markets).forEach(m => {
    updatePrice(m);
    checkOrders(m);
  });

  broadcast({
    type:     'STATE',
    now,
    balance:  +balance.toFixed(2),
    totalPnl: +totalPnl.toFixed(2),
    startBal: CONFIG.STARTING_BALANCE,
    config: {
      entryPrice: CONFIG.ENTRY_PRICE,
      tpPrice:    CONFIG.TP_PRICE,
      shares:     CONFIG.SHARES,
      entryCost:  ENTRY_COST,
      tpRevenue:  TP_REVENUE,
      grossProfit: GROSS_PROFIT,
    },
    selfCorrectionLog: selfCorrectionLog.slice(0, 4),
    markets: Object.values(markets).map(m => ({
      symbol:       m.symbol,
      fullName:     m.fullName,
      market:       m.market,
      color:        m.color,
      yesPrice:     +m.yesPrice.toFixed(4),
      noPrice:      +m.noPrice.toFixed(4),
      yesBid:       +m.yesBid.toFixed(4),
      yesAsk:       +m.yesAsk.toFixed(4),
      noBid:        +m.noBid.toFixed(4),
      noAsk:        +m.noAsk.toFixed(4),
      prevYesPrice: +m.prevYesPrice.toFixed(4),
      priceHistory: m.priceHistory,
      state:        m.state,
      windowNumber: m.windowNumber,
      windowStart:  m.windowStart,
      windowRemaining: Math.max(0, CONFIG.WINDOW_MS - (now - m.windowStart)),
      orders:       m.orders,
      trade:        m.trade,
      pnl:          +m.pnl.toFixed(2),
      totalTrades:  m.totalTrades,
      wins:         m.wins,
      losses:       m.losses,
      skipped:      m.skipped,
      winRate:      m.totalTrades > 0 ? +(m.wins / m.totalTrades * 100).toFixed(1) : 0,
      history:      m.history.slice(0, 6),
      log:          m.log.slice(0, 6),
    })),
  });
}, CONFIG.TICK_MS);

// ═══════════════════════ WEBSOCKET ════════════════════════════

wss.on('connection', ws => {
  console.log('📊 Dashboard client connected');
  ws.send(JSON.stringify({ type: 'HELLO', message: 'Polymarket Demo Bot connected' }));
  ws.on('error', err => console.error('WS error:', err));
});

// ═══════════════════════ START SERVER ═════════════════════════

server.listen(PORT, () => {
  console.log(`
╔═══════════════════════════════════════════════════╗
║         POLYMARKET DEMO BOT  v1.0                 ║
╠═══════════════════════════════════════════════════╣
║  Pairs  : BTC / ETH / SOL                         ║
║  Port   : ${String(PORT).padEnd(38)}║
║  Window : 5 minutes                               ║
╠═══════════════════════════════════════════════════╣
║  Entry  : $${CONFIG.ENTRY_PRICE} × ${CONFIG.SHARES} shares  = $${ENTRY_COST} per side    ║
║  TP     : $${CONFIG.TP_PRICE} × ${CONFIG.SHARES} shares  = $${TP_REVENUE} revenue       ║
║  Profit : $${GROSS_PROFIT} per winning trade              ║
║  R:R    : 1:1                                     ║
╠═══════════════════════════════════════════════════╣
║  ⚠️  PAPER TRADING ONLY — NO REAL MONEY           ║
╚═══════════════════════════════════════════════════╝
  `);
});
