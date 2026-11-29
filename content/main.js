/* Orchestrator: board presence, turn resolution, analysis, autoplay. */
(() => {
  const TICK_MS = 1;
  const RETRY_DELAY_MS = 1200;
  const PROGRESS_MS = 1200;

  const settings = {
    enabled: true,
    analysis: true,
    depth: 15,
    autoplay: false,
    delayMin: 500,
    delayMax: 2000,
    variation: true,
    fixedDelay: 1000,
    timeSensitive: false,
    thinking: false,
    antidetect: false,
    adMin: 5,
    adMax: 6
  };

  const state = {
    timer: null,
    observer: null,
    board: null,
    lastKey: null,
    gameOver: false,
    requestId: 0,
    engineStarted: false,
    reported: null,
    weakCounter: 0,
    weakAt: 0,
    weakMove: false,
    retryAt: 0,
    statusKey: null,
    lastPlacement: null,
    resolvedPlacement: null,
    resolvedTurn: null,
    resolvedPlayerColor: null,
    lastBest: null,
    lastSeenPlacement: null,
    waitingSince: 0,
    analyzeInFlight: false,
    lastAnalysisAt: 0,
    lastProgressAt: 0,
    hasArrow: false,
    interactable: true,
    statusKey: null
  };

  function defaults() {
    return {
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
      antidetectEnabled: false,
      antidetectIntervalMin: 5,
      antidetectIntervalMax: 6
    };
  }

  function setStatus(kind, text, retry) {
    /* The result banner owns the bottom spot once the game is over, and the
       status pill only exists while autoplay is running. */
    if (state.gameOver) return;
    if (!settings.autoplay) {
      if (state.statusKey !== null) {
        state.statusKey = null;
        FischerOverlay.hideStatus();
      }
      return;
    }
    const key = kind + ":" + (text || "");
    if (state.statusKey === key) return;
    state.statusKey = key;
    FischerOverlay.setStatus(kind, text, retry);
  }

  function applySettings(raw) {
    if (!raw) return null;
    const prev = {
      enabled: settings.enabled,
      analysis: settings.analysis,
      depth: settings.depth,
      autoplay: settings.autoplay,
      antidetect: settings.antidetect
    };

    if (typeof raw.extensionEnabled === "boolean") settings.enabled = raw.extensionEnabled;
    if (typeof raw.analysisEnabled === "boolean") settings.analysis = raw.analysisEnabled;
    if (Number.isFinite(raw.depth)) settings.depth = raw.depth;
    if (typeof raw.autoplayEnabled === "boolean") settings.autoplay = raw.autoplayEnabled;
    if (Number.isFinite(raw.autoplayDelayMin)) settings.delayMin = raw.autoplayDelayMin;
    if (Number.isFinite(raw.autoplayDelayMax)) settings.delayMax = raw.autoplayDelayMax;
    if (Number.isFinite(raw.autoplayDelay)) settings.fixedDelay = raw.autoplayDelay;
    if (typeof raw.autoplayVariationEnabled === "boolean") settings.variation = raw.autoplayVariationEnabled;
    if (typeof raw.autoplayTimeSensitive === "boolean") settings.timeSensitive = raw.autoplayTimeSensitive;
    if (typeof raw.autoplayThinking === "boolean") settings.thinking = raw.autoplayThinking;
    if (typeof raw.antidetectEnabled === "boolean") settings.antidetect = raw.antidetectEnabled;
    if (Number.isFinite(raw.antidetectIntervalMin)) settings.adMin = raw.antidetectIntervalMin;
    if (Number.isFinite(raw.antidetectIntervalMax)) settings.adMax = raw.antidetectIntervalMax;

    FischerAutoplay.configure({
      enabled: settings.autoplay,
      delayMin: settings.delayMin,
      delayMax: settings.delayMax,
      fixedDelay: settings.fixedDelay,
      variation: settings.variation,
      timeSensitive: settings.timeSensitive,
      thinking: settings.thinking,
      onPondering: () => setStatus("pondering"),
      onPonderingEnd: () => setStatus("ready"),
      onBlocked: () => setStatus("blocked")
    });
    FischerOverlay.setToggles({ autoplay: settings.autoplay, antidetect: settings.antidetect });
    if (settings.antidetect && !state.weakAt) rollWeakMove();
    return prev;
  }

  function onSettingsChanged(prev) {
    if (!prev) return;
    if (!settings.enabled) { teardown(); return; }
    if (!settings.analysis) {
      FischerAutoplay.cancel();
      FischerOverlay.clear();
      state.hasArrow = false;
      return;
    }

    if (prev.autoplay && !settings.autoplay) {
      FischerAutoplay.cancel();
      state.statusKey = null;
      FischerOverlay.hideStatus();
    }
    if (!prev.autoplay && settings.autoplay) autoplayCurrent();
    if (!prev.antidetect && settings.antidetect) rollWeakMove();

    const depthChanged = prev.depth !== settings.depth;
    const analysisEnabled = !prev.analysis && settings.analysis;
    if (depthChanged || analysisEnabled) {
      state.lastKey = null;
      state.retryAt = 0;
      state.requestId++;
      poll();
    }
  }

  function autoplayCurrent() {
    const best = state.lastBest;
    if (!best || !state.board) return;
    if (best.placement !== state.resolvedPlacement) return;
    if (best.turn !== state.resolvedTurn || best.turn !== best.playerColor) return;
    FischerAutoplay.schedule(best.uci, best.fen, best.placement, best.remaining);
  }

  function rollWeakMove() {
    const max = Math.max(settings.adMin, settings.adMax);
    state.weakAt = settings.adMin + Math.floor(Math.random() * (max - settings.adMin + 1));
    state.weakCounter = 0;
  }

  function send(message, timeoutMs = 4000) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), timeoutMs);
      try {
        if (!chrome.runtime?.id) return finish(null);
        chrome.runtime.sendMessage(message).then(finish).catch(() => finish(null));
      } catch {
        finish(null);
      }
    });
  }

  function reportBoard(present) {
    const key = present ? "present" : "absent";
    if (state.reported === key) return;
    state.reported = key;
    send({ type: "PAGE_STATE", board: present, platform: FischerBoard.platform });
  }

  function startEngine() {
    if (state.engineStarted) return;
    state.engineStarted = true;
    send({ type: "ENGINE_START" });
  }

  function stopEngine() {
    if (!state.engineStarted) return;
    state.engineStarted = false;
    send({ type: "ENGINE_STOP" });
  }

  function gameOverText(reason, winner) {
    const who = winner ? winner[0].toUpperCase() + winner.slice(1) + " wins" : "";
    switch (reason) {
      case "checkmate": return who ? "Checkmate · " + who : "Checkmate";
      case "stalemate": return "Stalemate · draw";
      case "insufficient_material": return "Draw · insufficient material";
      case "threefold_repetition": return "Draw · repetition";
      case "draw": return "Draw";
      case "resignation": return "Resignation";
      case "timeout": return "Timeout";
      case "abandoned": return "Game abandoned";
      default: return "Game over";
    }
  }

  /* Whose turn it is, derived from the board itself: the piece diff cannot lag
     the way a clock class or a move list can. Clocks and parity are fallbacks,
     and the result is cached for the placement. */
  function resolveTurn(position) {
    if (
      state.resolvedPlacement === position.placement &&
      state.resolvedTurn &&
      state.resolvedPlayerColor === position.playerColor
    ) {
      return state.resolvedTurn;
    }

    const ours = position.playerColor;
    const theirs = ours === "w" ? "b" : "w";
    const mover = FischerBoard.movedSide(state.lastPlacement, position.placement);
    state.lastPlacement = position.placement;

    let turn;
    if (mover === ours) turn = theirs;
    else if (mover === theirs) turn = ours;
    else {
      const clock = position.clockTurn;
      const parity = position.parityTurn;
      turn = clock === ours || parity === ours ? ours : theirs;
    }

    state.resolvedPlacement = position.placement;
    state.resolvedTurn = turn;
    state.resolvedPlayerColor = position.playerColor;
    return turn;
  }

  function withTurn(fen, turn) {
    const parts = fen.split(" ");
    if (parts[1] === turn) return fen;
    parts[1] = turn;
    parts[3] = "-";
    return parts.join(" ");
  }

  function analysisBudget(position) {
    const remaining = position.remaining;
    if (Number.isFinite(remaining)) {
      if (remaining <= 5) return 150;
      if (remaining <= 10) return 250;
      if (remaining <= 30) return 450;
      if (remaining <= 60) return 800;
    }
    return FischerBoard.analysisBudget(FischerBoard.timeControl());
  }

  function teardown() {
    state.statusKey = null;
    if (state.board) {
      FischerOverlay.unmount();
      state.board = null;
    }
    state.lastKey = null;
    state.lastPlacement = null;
    state.resolvedPlacement = null;
    state.resolvedTurn = null;
    state.resolvedPlayerColor = null;
    state.lastBest = null;
    state.lastSeenPlacement = null;
    state.waitingSince = 0;
    state.analyzeInFlight = false;
    state.hasArrow = false;
    state.interactable = true;
    state.gameOver = false;
    state.requestId++;
    state.retryAt = 0;
    state.observer?.disconnect();
    state.observer = null;
    FischerAutoplay.cancel();
    reportBoard(false);
    stopEngine();
  }

  async function analyze(position, key) {
    const requestId = ++state.requestId;
    state.analyzeInFlight = true;
    state.lastAnalysisAt = Date.now();
    state.weakMove = false;

    if (settings.antidetect) {
      state.weakCounter++;
      if (state.weakCounter >= state.weakAt) {
        state.weakMove = true;
        rollWeakMove();
      }
    }

    const depth = state.weakMove ? 2 : settings.depth;
    const budget = analysisBudget(position);

    setStatus("thinking");
    const response = await send({
      type: "ANALYZE_POSITION",
      fen: position.fen,
      depth,
      moveNumber: Number(position.fen.split(" ")[5]) || 1,
      maxTimeMs: budget
    }, budget + 8000);

    if (requestId !== state.requestId) return;

    if (!response) {
      state.analyzeInFlight = false;
      state.lastKey = null;
      state.retryAt = Date.now() + RETRY_DELAY_MS;
      setStatus("error", "Extension reloaded", () => retry());
      return;
    }

    if (!response.success) {
      if (response.superseded) { state.analyzeInFlight = false; return; }
      state.analyzeInFlight = false;
      state.lastKey = null;
      state.retryAt = Date.now() + RETRY_DELAY_MS;
      setStatus("error", response.timeout ? "Engine timed out" : response.error || "Analysis failed", () => retry());
      return;
    }

    const analysis = response.data?.analysis;
    if (!analysis?.bestMove) {
      state.analyzeInFlight = false;
      state.lastKey = null;
      state.retryAt = Date.now() + RETRY_DELAY_MS;
      setStatus("error", "No move returned", () => retry());
      return;
    }

    if (key) state.lastKey = key;
    state.analyzeInFlight = false;
    state.statusKey = null;
    state.lastBest = {
      uci: analysis.bestMove,
      fen: position.fen,
      remaining: position.remaining,
      placement: position.placement,
      turn: position.fen.split(" ")[1],
      playerColor: position.playerColor
    };

    const evaluation = analysis.mate != null
      ? { type: "mate", value: analysis.mate }
      : { type: "cp", value: analysis.evaluation || 0 };

    const drew = FischerOverlay.drawResult({ uci: analysis.bestMove, evaluation, weak: state.weakMove });
    state.hasArrow = drew;
    setStatus("ready");

    if (settings.autoplay) {
      FischerAutoplay.schedule(analysis.bestMove, position.fen, position.placement, position.remaining);
    }
  }

  function retry() {
    state.lastKey = null;
    state.retryAt = 0;
    state.requestId++;
    poll();
  }

  /* Last-resort progress guarantee: our turn, no arrow, nothing in flight for
     over a second despite a cached key — ask again. */
  function ensureProgress() {
    if (!state.interactable) return;
    if (!state.board || state.analyzeInFlight) return;
    if (FischerOverlay.hasContent()) return;
    if (Date.now() - state.lastProgressAt < 250) return;
    state.lastProgressAt = Date.now();

    const position = FischerBoard.readPosition();
    if (!position) return;
    if (state.resolvedPlacement !== position.placement) return;
    if (state.resolvedTurn !== position.playerColor) return;
    if (Date.now() - state.lastAnalysisAt < PROGRESS_MS) return;

    state.lastKey = null;
    state.retryAt = 0;
    position.fen = withTurn(position.fen, state.resolvedTurn);
    state.lastAnalysisAt = Date.now();
    analyze(position, position.fen + "|" + state.resolvedTurn);
  }

  function handleBoard() {
    const position = FischerBoard.readPosition();
    if (!position || !FischerBoard.isValidPosition(position.fen)) return;

    state.lastSeenPlacement = position.placement;
    const turn = resolveTurn(position);
    position.fen = withTurn(position.fen, turn);

    const over = FischerBoard.gameResult(position.fen) || FischerBoard.uiGameOver();
    if (over) {
      if (!state.gameOver) {
        state.gameOver = true;
        state.requestId++;
        state.analyzeInFlight = false;
        FischerAutoplay.cancel();
        state.statusKey = null;
        state.hasArrow = false;
        FischerOverlay.showGameOver(gameOverText(over.reason, over.winner));
        stopEngine();
      }
      state.lastKey = position.fen;
      return;
    }

    if (state.gameOver) {
      state.gameOver = false;
      state.lastKey = null;
      FischerOverlay.clear();
      state.hasArrow = false;
      startEngine();
    }

    const key = position.fen + "|" + turn;
    if (key === state.lastKey) return;

    state.lastKey = key;
    state.requestId++;
    state.lastBest = null;
    FischerOverlay.clear();
    state.hasArrow = false;
    state.statusKey = null;

    if (turn !== position.playerColor) {
      const ours = position.playerColor;
      if (position.clockTurn === ours || position.parityTurn === ours) {
        if (!state.waitingSince) state.waitingSince = Date.now();
        else if (Date.now() - state.waitingSince > 1200) {
          state.waitingSince = 0;
          state.resolvedPlacement = null;
          state.resolvedTurn = null;
          state.resolvedPlayerColor = null;
          state.lastPlacement = null;
          state.lastKey = null;
          return;
        }
      } else {
        state.waitingSince = 0;
      }
      setStatus("waiting", null, () => {
        state.lastKey = null;
        state.lastPlacement = null;
        state.resolvedPlacement = null;
        state.resolvedTurn = null;
        state.resolvedPlayerColor = null;
        poll();
      });
      return;
    }

    if (!state.interactable) {
      setStatus("blocked");
      return;
    }
    if (Date.now() < state.retryAt) return;

    state.waitingSince = 0;
    startEngine();
    analyze(position, key);
  }

  function observeBoard(board) {
    state.observer?.disconnect();
    state.observer = new MutationObserver(tick);
    state.observer.observe(board, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "transform"]
    });
  }

  function tick() {
    if (document.hidden) return;
    if (!settings.enabled || !settings.analysis || !FischerBoard.isAnalyzablePage()) {
      teardown();
      return;
    }
    const board = FischerBoard.findBoard();
    if (!board) {
      teardown();
      return;
    }
    const interactable = FischerBoard.isBoardInteractable();
    if (interactable !== state.interactable) {
      state.interactable = interactable;
      state.lastKey = null;
      state.lastBest = null;
      state.hasArrow = false;
      state.statusKey = null;
      if (!interactable) {
        FischerAutoplay.cancel();
        if (state.board) {
          FischerOverlay.unmount();
          state.board = null;
        }
      }
      poll();
      return;
    }

    if (board !== state.board) {
      poll();
      return;
    }
    ensureProgress();
    const placement = FischerBoard.readPlacement();
    if (!placement) {
      poll();
      return;
    }
    if (placement === state.lastSeenPlacement) return;
    poll();
  }

  function poll() {
    if (!settings.enabled || !settings.analysis || !FischerBoard.isAnalyzablePage()) {
      teardown();
      return;
    }

    const board = FischerBoard.findBoard();
    if (!board) {
      teardown();
      return;
    }

    if (!state.interactable) return;

    if (board !== state.board) {
      state.board = board;
      state.lastKey = null;
      state.lastPlacement = null;
      state.resolvedPlacement = null;
      state.resolvedTurn = null;
      state.resolvedPlayerColor = null;
      state.lastBest = null;
      state.lastSeenPlacement = null;
      state.waitingSince = 0;
      state.gameOver = false;
      state.retryAt = 0;
      state.hasArrow = false;
      state.interactable = true;
      state.requestId++;
      state.analyzeInFlight = false;
      FischerOverlay.mount(board);
      FischerOverlay.setToggles({ autoplay: settings.autoplay, antidetect: settings.antidetect });
      setStatus("ready");
      observeBoard(board);
      reportBoard(true);
      startEngine();
      if (settings.antidetect) rollWeakMove();
    }

    handleBoard();
  }

  function startPolling() {
    if (state.timer) return;
    state.timer = setInterval(tick, TICK_MS);
    if (state.board && !state.observer) observeBoard(state.board);
    tick();
  }

  function stopPolling() {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    state.observer?.disconnect();
    state.observer = null;
  }

  function init() {
    FischerOverlay.onToggleChanged = (change) => {
      const patch = {};
      if (typeof change.autoplay === "boolean") {
        settings.autoplay = change.autoplay;
        patch.autoplayEnabled = change.autoplay;
      }
      if (typeof change.antidetect === "boolean") {
        settings.antidetect = change.antidetect;
        patch.antidetectEnabled = change.antidetect;
        if (change.antidetect) rollWeakMove();
      }
      FischerAutoplay.configure({
        enabled: settings.autoplay,
        delayMin: settings.delayMin,
        delayMax: settings.delayMax,
        fixedDelay: settings.fixedDelay,
        variation: settings.variation,
        timeSensitive: settings.timeSensitive,
        thinking: settings.thinking,
        onPondering: () => setStatus("pondering"),
        onPonderingEnd: () => setStatus("ready"),
        onBlocked: () => setStatus("blocked")
      });
      try {
        chrome.storage.local.set(patch);
      } catch {}
    };

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message?.type === "SETTINGS_RESPONSE" || message?.type === "SETTINGS_CHANGED") {
        onSettingsChanged(applySettings(message.settings));
        sendResponse?.({ ok: true });
      }
      return false;
    });

    chrome.storage.local.get(Object.keys(defaults())).then((stored) => {
      applySettings({ ...defaults(), ...stored });
      if (settings.enabled && settings.analysis) startPolling();
      else teardown();
    }).catch(() => startPolling());

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopPolling();
        FischerAutoplay.cancel();
      } else {
        startPolling();
      }
    });

    window.addEventListener("resize", () => FischerOverlay.refreshGeometry());
    window.addEventListener("scroll", () => FischerOverlay.refreshGeometry(), { passive: true, capture: true });
    window.addEventListener("pagehide", () => {
      stopPolling();
      teardown();
    });
    window.addEventListener("pageshow", () => {
      if (!document.hidden) startPolling();
    });
    window.addEventListener("focus", () => {
      if (!document.hidden) startPolling();
    });
  }

  init();
})();
