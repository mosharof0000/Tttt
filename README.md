# 🤖 Polymarket Demo Bot — BTC / ETH / SOL

> **⚠️ PAPER TRADING ONLY — No real money is involved.**

A live demo trading bot that simulates Polymarket prediction market strategies
for Bitcoin, Ethereum, and Solana with a beautiful real-time dashboard.

---

## 📐 Strategy Math

| Item | Calculation | Result |
|------|-------------|--------|
| Entry price | $0.02 per share | — |
| Shares per order | 500 | — |
| **Entry cost per side** | $0.02 × 500 | **$10.00** |
| Take profit price | $0.04 per share | — |
| **TP revenue** | $0.04 × 500 | **$20.00** |
| **Gross profit per win** | $20.00 − $10.00 | **+$10.00** |
| Risk / Reward | $10 risk : $10 reward | **1 : 1** |
| Window duration | | **5 minutes** |

### Logic per 5-minute window
1. Place LIMIT BUY YES @ $0.02 for 500 shares
2. Place LIMIT BUY NO @ $0.02 for 500 shares
3. **First side to fill → cancel the other immediately**
4. Set LIMIT SELL (Take Profit) @ $0.04
5. TP hit → record +$10 profit, start next window
6. Window expires → close at market, run self-correction, restart

### Self-Correction (every 5 windows)
Every 5 windows the bot reviews its win rate and adjusts TP if needed:
- Win rate ≥ 65% → OPTIMAL, no change
- Win rate 45–64% → ACCEPTABLE, monitoring
- Win rate 25–44% → TP widened by $0.004
- Win rate < 25% → TP aggressively widened

---

## 🚀 Deploy to Railway (Step-by-Step — Zero Coding)

### STEP 1 — Create a GitHub Account
1. Go to **https://github.com**
2. Click **Sign up** (top right)
3. Enter email, password, username → verify email

### STEP 2 — Create a New Repository
1. After logging in, click the **+** icon (top right) → **New repository**
2. Name it: `polymarket-demo-bot`
3. Set to **Public**
4. Click **Create repository**

### STEP 3 — Upload the Files
You need to upload these files keeping the folder structure:
```
polymarket-demo-bot/
├── package.json
├── server.js
└── public/
    └── index.html
```

**How to upload:**
1. On your new repo page, click **uploading an existing file** (in the middle of the page)
2. Drag and drop `package.json` → Click **Commit changes**
3. Drag and drop `server.js` → Click **Commit changes**
4. Click **Add file** → **Create new file**
5. Type `public/index.html` in the filename box (typing the `/` creates the folder)
6. Paste the entire contents of `index.html` into the editor
7. Click **Commit new file**

### STEP 4 — Create a Railway Account
1. Go to **https://railway.app**
2. Click **Login** → **Login with GitHub**
3. Authorize Railway to access your GitHub

### STEP 5 — Deploy to Railway
1. On Railway dashboard, click **New Project**
2. Select **Deploy from GitHub repo**
3. Choose your `polymarket-demo-bot` repository
4. Click **Deploy Now**
5. Railway will automatically detect Node.js and install dependencies
6. Wait ~60 seconds for the build to complete

### STEP 6 — Get Your Public URL
1. Click on your deployed service
2. Click **Settings** tab → **Networking** section
3. Click **Generate Domain**
4. Your bot dashboard will be live at the generated URL! 🎉

---

## 🔧 Local Development (Optional)

If you have Node.js installed:
```bash
npm install
npm start
```
Then open: http://localhost:3000

---

## 📊 Dashboard Features

- **Live YES/NO prices** with bid/ask spread for all 3 pairs
- **Real-time price chart** with entry ($0.02) and TP ($0.04) reference lines
- **5-minute countdown timer** per pair with progress bar
- **Order status board** — OPEN / FILLED / CANCELLED for every order
- **Unrealized P&L** while position is open
- **Win rate tracker** per pair
- **Self-correction log** — shows every strategy review
- **Trade history** — all fills with hold time and P&L

---

## ⚠️ Disclaimer

This is a **simulation for educational purposes only**.
- No real money is traded
- No real Polymarket API is used
- Prices are simulated with realistic market dynamics
- Past simulated performance does not predict future results
