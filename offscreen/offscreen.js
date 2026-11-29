const DEFAULT_ENGINE_PATH = "lib/stockfish/stockfish-19-lite-single.js";
const STARTUP_TIMEOUT_MS = 20000;
const SEARCH_SLACK_MS = 2000;
const HARD_TIMEOUT_MS = 3000;
const DEFAULT_IDLE_SHUTDOWN_MS = 300000;

let enginePath = DEFAULT_ENGINE_PATH;
let idleShutdownMs = DEFAULT_IDLE_SHUTDOWN_MS;

let worker = null;
let bootPromise = null;
let bootResolve = null;
let bootTimer = null;

let active = null;
let queued = null;
let idleTimer = null;

let configLoaded = null;

function loadConfig() {
  if (configLoaded) return configLoaded;
  configLoaded = fetch(chrome.runtime.getURL("config.json"))
    .then((res) => res.json())
    .then((cfg) => {
      if (cfg.ENGINE_PATH) enginePath = cfg.ENGINE_PATH;
      if (Number(cfg.IDLE_SHUTDOWN_MS) > 0) idleShutdownMs = Number(cfg.IDLE_SHUTDOWN_MS);
      return cfg;
    })
    .catch(() => ({}));
  return configLoaded;
}

function ensureWorker() {
  if (bootPromise) return bootPromise;

  bootPromise = new Promise((resolve, reject) => {
    bootResolve = resolve;
    try {
      worker = new Worker(chrome.runtime.getURL(enginePath));
    } catch (err) {
      bootPromise = null;
      bootResolve = null;
      reject(err);
      return;
    }

    worker.onmessage = (event) => handleLine(String(event.data));
    worker.onerror = (event) => failBoot(event.message || "Stockfish worker failed to load");

    bootTimer = setTimeout(() => failBoot("Stockfish startup timed out"), STARTUP_TIMEOUT_MS);
    worker.postMessage("uci");
  });

  return bootPromise;
}

function failBoot(message) {
  clearTimeout(bootTimer);
  bootTimer = null;
  const reject = bootReject;
  bootReject = null;
  bootResolve = null;
  bootPromise = null;
  try {
    worker?.terminate();
  } catch {}
  worker = null;
  if (reject) reject(new Error(message));
  failActive(message);
}

function handleLine(line) {
  if (line === "uciok") {
    worker.postMessage("setoption name Threads value 1");
    worker.postMessage("setoption name Hash value 64");
    worker.postMessage("isready");
    return;
  }

  if (line === "readyok") {
    clearTimeout(bootTimer);
    bootTimer = null;
    const resolve = bootResolve;
    bootResolve = null;
    if (resolve) resolve();
    return;
  }

  if (line.startsWith("bestmove")) {
    handleBestMove(line);
    return;
  }

  if (line.startsWith("info ")) parseInfo(line);
}

function parseInfo(line) {
  if (!active) return;
  const score = line.match(/\bscore (cp|mate) (-?\d+)/);
  if (!score) return;
  const depth = line.match(/\bdepth (\d+)/);
  const pv = line.match(/\bpv (.+)$/);
  const multipv = line.match(/\bmultipv (\d+)/);
  const entry = {
    depth: depth ? Number(depth[1]) : active.info?.depth ?? 0,
    scoreType: score[1],
    scoreValue: Number(score[2]),
    pv: pv ? pv[1].trim().split(/\s+/) : []
  };
  const index = multipv ? Number(multipv[1]) : 1;
  if (index === 1) active.info = entry;
  if (entry.pv.length) active.multipv.set(index, entry);
}

function handleBestMove(line) {
  const request = active;
  active = null;

  if (request) {
    clearSearchTimers(request);
    const match = line.match(/^bestmove\s+(\S+)(?:\s+ponder\s+(\S+))?/);
    const move = match && match[1] !== "(none)" ? match[1] : null;
    request.resolve(
      move
        ? {
            success: true,
            bestMove: move,
            ponder: match[2] || null,
            scoreType: request.info?.scoreType ?? "cp",
            scoreValue: request.info?.scoreValue ?? 0,
            depth: request.info?.depth ?? 0,
            pv: request.info?.pv ?? [],
            candidates: [...request.multipv.values()]
              .filter((entry) => entry.pv.length)
              .map((entry) => ({
                uci: entry.pv[0],
                pv: entry.pv,
                scoreType: entry.scoreType,
                scoreValue: entry.scoreValue,
                depth: entry.depth
              }))
          }
        : { success: false, error: "No legal move in this position" }
    );
  }

  if (queued) {
    const next = queued;
    queued = null;
    begin(next);
  } else {
    scheduleIdle();
  }
}

function clearSearchTimers(request) {
  if (request.timer) clearTimeout(request.timer);
  if (request.hardTimer) clearTimeout(request.hardTimer);
  request.timer = request.hardTimer = null;
}

function begin(request) {
  active = request;
  request.info = null;
  request.multipv = new Map();

  try {
    worker.postMessage("setoption name MultiPV value 8");
    if (Number.isFinite(request.elo)) {
      worker.postMessage("setoption name UCI_LimitStrength value true");
      worker.postMessage("setoption name UCI_Elo value " + Math.round(request.elo));
    } else {
      worker.postMessage("setoption name UCI_LimitStrength value false");
    }
    worker.postMessage("position fen " + request.fen);
    worker.postMessage(`go depth ${request.depth} movetime ${request.movetime}`);
  } catch (err) {
    active = null;
    request.resolve({ success: false, error: err.message });
    return;
  }

  request.timer = setTimeout(() => {
    if (active !== request) return;
    try {
      worker.postMessage("stop");
    } catch {}
    request.hardTimer = setTimeout(() => {
      if (active !== request) return;
      active = null;
      clearSearchTimers(request);
      request.resolve({ success: false, error: "Engine timed out", timeout: true });
      resetWorker();
    }, HARD_TIMEOUT_MS);
  }, request.movetime + SEARCH_SLACK_MS);
}

function failActive(message) {
  const request = active;
  active = null;
  if (request) {
    clearSearchTimers(request);
    request.resolve({ success: false, error: message });
  }
  if (queued) {
    const next = queued;
    queued = null;
    next.resolve({ success: false, error: message });
  }
}

function resetWorker() {
  try {
    worker?.terminate();
  } catch {}
  worker = null;
  bootPromise = null;
  bootResolve = null;
  clearTimeout(bootTimer);
  bootTimer = null;
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

async function analyze(message) {
  await loadConfig();
  await ensureWorker();

  return new Promise((resolve) => {
    const request = {
      fen: message.fen,
      depth: clamp(message.depth, 1, 99, 15),
      elo: Number.isFinite(message.elo) ? message.elo : undefined,
      movetime: clamp(message.movetime, 100, 30000, 2000),
      resolve
    };

    clearTimeout(idleTimer);
    idleTimer = null;

    if (active) {
      if (queued) queued.resolve({ success: false, superseded: true, error: "superseded" });
      queued = request;
      try {
        worker.postMessage("stop");
      } catch {}
      return;
    }

    begin(request);
  });
}

function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (active || queued) return scheduleIdle();
    try {
      worker?.terminate();
    } catch {}
    worker = null;
    bootPromise = null;
    window.close();
  }, idleShutdownMs);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target !== "engine") return;

  if (message.type === "ANALYZE") {
    analyze(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === "PING") {
    sendResponse({ ready: !!worker });
    return;
  }
});

loadConfig().then(() => ensureWorker().catch(() => {}));
