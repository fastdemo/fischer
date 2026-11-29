const DEFAULT_MAX_DEPTH = 18;
const DEFAULT_MOVETIME_MS = 2000;
const MAX_MOVETIME_MS = 5000;
const ENGINE_TIMEOUT_SLACK_MS = 45000;

const DEFAULTS = {
  extensionEnabled: true,
  analysisEnabled: true,
  depth: 15,
  autoplayEnabled: false,
  autoplayDelay: 1000,
  autoplayDelayMin: 500,
  autoplayDelayMax: 2000,
  autoplayVariationEnabled: true,
  autoplayTimeSensitive: false,
  autoplayThinking: false,
  humanizerEnabled: true,
  blunderRate: 5,
  openingVariety: true,
  antidetectEnabled: false,
  antidetectIntervalMin: 5,
  antidetectIntervalMax: 6
};

const SETTING_KEYS = Object.keys(DEFAULTS);

let cfgCache = null;
let offscreenCreating = null;
let engineShutdownTimer = null;
let pendingAnalyses = 0;
const boardTabs = new Map();

async function loadConfig() {
  if (cfgCache) return cfgCache;
  try {
    const res = await fetch(chrome.runtime.getURL("config.json"));
    cfgCache = await res.json();
  } catch {
    cfgCache = {};
  }
  return cfgCache;
}

function clampDepth(depth, maxDepth = DEFAULT_MAX_DEPTH) {
  const n = Number.parseInt(depth, 10);
  if (!Number.isFinite(n)) return DEFAULTS.depth;
  return Math.min(maxDepth, Math.max(1, n));
}

async function getSettings() {
  const stored = await chrome.storage.local.get(SETTING_KEYS);
  const settings = {};
  for (const key of SETTING_KEYS) {
    settings[key] = stored[key] === undefined ? DEFAULTS[key] : stored[key];
  }
  return settings;
}

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  if (!offscreenCreating) {
    offscreenCreating = chrome.offscreen
      .createDocument({
        url: chrome.runtime.getURL("offscreen/offscreen.html"),
        reasons: ["WORKERS"],
        justification: "Runs the bundled Stockfish engine"
      })
      .catch(async (err) => {
        if (await chrome.offscreen.hasDocument()) return;
        throw err;
      })
      .finally(() => {
        offscreenCreating = null;
      });
  }
  await offscreenCreating;
}

function scheduleEngineShutdown() {
  if (engineShutdownTimer) return;
  engineShutdownTimer = setTimeout(async () => {
    engineShutdownTimer = null;
    if (boardTabs.size > 0 || pendingAnalyses > 0) return;
    try {
      if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument();
    } catch {}
  }, 2000);
}

function cancelEngineShutdown() {
  if (!engineShutdownTimer) return;
  clearTimeout(engineShutdownTimer);
  engineShutdownTimer = null;
}

async function resetEngine() {
  try {
    if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument();
  } catch {}
}

async function askEngine(payload, timeoutMs) {
  await ensureOffscreen();
  const deadline = Date.now() + timeoutMs;

  let lastError = null;
  while (Date.now() < deadline) {
    try {
      return await chrome.runtime.sendMessage({ target: "engine", ...payload });
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw lastError || new Error("Engine did not respond");
}

function scoreToCp(candidate) {
  if (candidate.scoreType !== "mate") return candidate.scoreValue;
  return candidate.scoreValue > 0 ? 10000 - candidate.scoreValue * 10 : -10000 - candidate.scoreValue * 10;
}

/* Human layer: choose among engine candidates with human-shaped error. */
function pickHumanMove(candidates, elo, moveNumber, settings, fen) {
  const list = candidates.map((c) => ({ ...c, cp: scoreToCp(c) })).sort((a, b) => b.cp - a.cp);
  const best = list[0];
  if (!settings.humanizerEnabled || list.length < 2) return { move: best, loss: 0 };

  const withLoss = list.map((c) => ({ ...c, loss: Math.max(0, best.cp - c.cp) }));

  if (settings.openingVariety && moveNumber <= 3) {
    const pool = withLoss.filter((c) => c.loss <= 25);
    if (pool.length > 1) {
      const whiteToMove = (fen.split(" ")[1] || "w") === "w";
      const firstMoves = ["e2e4", "d2d4", "g1f3", "c2c4"];
      const preferred = moveNumber === 1 && whiteToMove ? pool.filter((c) => firstMoves.includes(c.uci)) : [];
      const source = preferred.length ? preferred : pool;
      return { move: source[Math.floor(Math.random() * source.length)], loss: 0 };
    }
  }

  const rate = Math.min(0.15, Math.max(0, Number(settings.blunderRate) / 100));
  const bestIsMate = best.scoreType === "mate" && best.scoreValue > 0;
  if (!bestIsMate && Math.random() < rate) {
    const band = withLoss.filter((c) => c.loss >= 60 && c.loss <= 260);
    if (band.length) {
      const pick = band[Math.floor(Math.random() * band.length)];
      return { move: pick, loss: pick.loss };
    }
    const worst = withLoss.filter((c) => c.loss > 0 && c.loss < 400).sort((a, b) => b.loss - a.loss)[0];
    if (worst) return { move: worst, loss: worst.loss };
  }

  const acpl = Math.max(12, 80 - ((elo - 1320) / 1870) * 65);
  const temperature = Math.max(8, acpl * 1.2);
  const weights = withLoss.map((c) => Math.exp(-c.loss / temperature));
  const total = weights.reduce((a, b) => a + b, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < withLoss.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return { move: withLoss[i], loss: withLoss[i].loss };
  }
  return { move: best, loss: 0 };
}

async function analyzePosition({ fen, depth, moveNumber, maxTimeMs }) {
  const cfg = await loadConfig();
  const movetime = Math.min(
    MAX_MOVETIME_MS,
    Math.max(300, Number(maxTimeMs) || Number(cfg.DEFAULT_MOVETIME_MS) || DEFAULT_MOVETIME_MS)
  );
  const maxDepth = Number(cfg.MAX_DEPTH) || DEFAULT_MAX_DEPTH;
  const eloMin = Number(cfg.ELO_MIN) || 1320;
  const eloMax = Number(cfg.ELO_MAX) || 3190;
  const slider = clampDepth(depth, maxDepth);
  /* Stockfish's own strength limiter, not a made-up depth table. */
  const elo = slider <= 2
    ? eloMin
    : Math.round(eloMin + ((slider - 1) / (maxDepth - 1)) * (eloMax - eloMin));

  pendingAnalyses++;
  cancelEngineShutdown();

  let result;
  try {
    result = await askEngine(
      { type: "ANALYZE", fen, depth: maxDepth, elo, movetime },
      movetime + ENGINE_TIMEOUT_SLACK_MS
    );
  } catch (err) {
    resetEngine();
    return { success: false, error: err.message || "Engine unavailable" };
  } finally {
    pendingAnalyses = Math.max(0, pendingAnalyses - 1);
    if (boardTabs.size === 0) scheduleEngineShutdown();
  }

  if (!result?.success) {
    if (result?.timeout) resetEngine();
    return {
      success: false,
      superseded: !!result?.superseded,
      timeout: !!result?.timeout,
      error: result?.error || "Engine returned no move"
    };
  }

  const whiteToMove = (fen.split(" ")[1] || "w") === "w";
  const sign = whiteToMove ? 1 : -1;

  const settings = await getSettings();
  const candidates = Array.isArray(result.candidates) && result.candidates.length
    ? result.candidates
    : [{ uci: result.bestMove, pv: result.pv || [], scoreType: result.scoreType, scoreValue: result.scoreValue, depth: result.depth }];
  const chosen = pickHumanMove(candidates, elo, Number(moveNumber) || 1, settings, fen).move;
  const isMate = chosen.scoreType === "mate";

  return {
    success: true,
    data: {
      success: true,
      analysis: {
        bestMove: chosen.uci,
        ponder: chosen.pv?.[1] || null,
        evaluation: isMate ? 0 : sign * chosen.scoreValue,
        mate: isMate ? sign * chosen.scoreValue : null,
        depth: chosen.depth,
        pv: chosen.pv || []
      },
      meta: {
        engine: "stockfish-19-lite",
        elo,
        human: !!settings.humanizerEnabled
      }
    }
  };
}

async function broadcastToGameTabs(message) {
  try {
    const chess = await chrome.tabs.query({ url: "*://*.chess.com/*" });
    const lichess = await chrome.tabs.query({ url: "*://*.lichess.org/*" });
    for (const tab of [...chess, ...lichess]) {
      if (tab.id) chrome.tabs.sendMessage(tab.id, message).catch(() => {});
    }
  } catch {}
}

async function handleMessage(message, sender) {
  if (message?.target === "engine") return;

  const tabId = sender.tab?.id;

  switch (message.type) {
    case "GET_SETTINGS":
      if (tabId) {
        const settings = await getSettings();
        chrome.tabs
          .sendMessage(tabId, { type: "SETTINGS_RESPONSE", settings })
          .catch(() => {});
      }
      return { success: true };

    case "ANALYZE_POSITION":
      return await analyzePosition(message);

    case "ENGINE_START":
      if (tabId) boardTabs.set(tabId, message.platform || boardTabs.get(tabId) || "chess.com");
      cancelEngineShutdown();
      return { success: true };

    case "ENGINE_STOP":
      if (tabId) boardTabs.delete(tabId);
      scheduleEngineShutdown();
      return { success: true };

    case "PAGE_STATE":
      if (tabId) {
        if (message.board) boardTabs.set(tabId, message.platform || "chess.com");
        else boardTabs.delete(tabId);
      }
      if (boardTabs.size === 0) scheduleEngineShutdown();
      else cancelEngineShutdown();
      return { success: true };

    case "GET_STATUS": {
      const platforms = [...new Set(boardTabs.values())];
      return {
        connected: boardTabs.size > 0,
        platform: platforms[0] || null,
        tabs: boardTabs.size
      };
    }

    default:
      return { success: true };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === "engine") return;
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((err) => sendResponse({ success: false, error: err.message }));
  return true;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const settings = {};
  for (const key in changes) {
    if (SETTING_KEYS.includes(key)) settings[key] = changes[key].newValue;
  }
  if (Object.keys(settings).length > 0) {
    broadcastToGameTabs({ type: "SETTINGS_CHANGED", settings });
  }
});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install") {
    await chrome.storage.local.set(DEFAULTS);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  boardTabs.delete(tabId);
  if (boardTabs.size === 0) scheduleEngineShutdown();
});
