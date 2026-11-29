/* Autoplay: synthetic clicks on the board, promotion handling, timing. */
const FischerAutoplay = (() => {
  const VERIFY_MS = 450;
  const PROMOTION_VERIFY_MS = 800;
  const RETRY_MS = 250;
  const MAX_ATTEMPTS = 3;

  const options = { enabled: false, delayMin: 500, delayMax: 2000, fixedDelay: 1000, variation: true, timeSensitive: false, thinking: false };
  let job = null;
  let timer = null;
  let movesSinceThink = 0;
  let nextThinkAt = 12 + Math.floor(Math.random() * 4);
  let pondering = false;

  function configure(next) {
    const wasThinking = options.thinking;
    Object.assign(options, next);
    if (!options.enabled) cancel();
    if (wasThinking && !options.thinking) {
      movesSinceThink = 0;
      nextThinkAt = 12 + Math.floor(Math.random() * 4);
    }
  }

  function cancel() {
    if (timer) clearTimeout(timer);
    timer = null;
    job = null;
    if (pondering) {
      pondering = false;
      options.onPonderingEnd?.();
    }
  }

  function delay() {
    if (!options.variation) return options.fixedDelay || options.delayMin;
    const span = Math.max(0, options.delayMax - options.delayMin);
    const mean = options.delayMin + span / 2;
    const jitter = (Math.random() + Math.random() + Math.random()) / 3 - 0.5;
    return Math.round(Math.max(options.delayMin, Math.min(options.delayMax, mean + jitter * span)));
  }

  function squareCenter(square, board) {
    if (!square || square.length < 2) return null;
    const file = square.charCodeAt(0) - 96;
    const rank = Number.parseInt(square[1], 10);
    if (file < 1 || file > 8 || rank < 1 || rank > 8) return null;

    const rect = board.getBoundingClientRect();
    const size = rect.width / 8;
    if (!size) return null;
    const flipped = FischerBoard.isFlipped(board);
    return flipped
      ? { x: rect.left + (8 - file) * size + size / 2, y: rect.top + (rank - 1) * size + size / 2 }
      : { x: rect.left + (file - 1) * size + size / 2, y: rect.top + (8 - rank) * size + size / 2 };
  }

  function dispatchClick(x, y, target) {
    const base = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0, buttons: 1 };
    target.dispatchEvent(new PointerEvent("pointerdown", { ...base, pointerType: "mouse", isPrimary: true, pointerId: 1 }));
    target.dispatchEvent(new MouseEvent("mousedown", base));
    target.dispatchEvent(new PointerEvent("pointerup", { ...base, buttons: 0, pointerType: "mouse", isPrimary: true, pointerId: 1 }));
    target.dispatchEvent(new MouseEvent("mouseup", { ...base, buttons: 0 }));
    target.dispatchEvent(new MouseEvent("click", base));
  }

  function clickSquare(square, board) {
    const point = squareCenter(square, board);
    if (!point) return false;
    const overlay = document.getElementById("_hp0");
    const previous = overlay ? overlay.style.pointerEvents : null;
    if (overlay) overlay.style.pointerEvents = "none";
    const target = document.elementFromPoint(point.x, point.y);
    if (overlay) overlay.style.pointerEvents = previous;
    if (!target) return false;
    dispatchClick(point.x, point.y, target);
    return true;
  }

  function findPromotionDialog() {
    const selectors = [".promotion-window", ".promotion-menu", ".promotion-area", '[class*="promotion"]', "#promotion-choice"];
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      if (!node || !node.offsetParent) continue;
      if (FischerBoard.platform === "lichess" && node.querySelectorAll("square, piece").length < 4) continue;
      return node;
    }
    return null;
  }

  function pickPromotion(piece, dialog) {
    const type = (piece || "q").toLowerCase();
    const names = { q: "queen", r: "rook", b: "bishop", n: "knight" };

    if (FischerBoard.platform === "lichess") {
      const squares = dialog.querySelectorAll("square");
      const ordered = ["q", "n", "r", "b"];
      const target = squares[Math.max(0, ordered.indexOf(type))] || squares[0];
      if (!target) return false;
      const rect = target.getBoundingClientRect();
      dispatchClick(rect.left + rect.width / 2, rect.top + rect.height / 2, target);
      return true;
    }

    /* chess.com: div.promotion-piece elements carry classes like "whiteq",
       "blackb", appended in the order b, n, q, r — never index by guess. */
    const pieces = Array.from(dialog.querySelectorAll(".promotion-piece"));
    const colorClass = new RegExp("^(white|black)" + type + "$");
    const looksLike = (el) => {
      if (Array.from(el.classList).some((c) => colorClass.test(c))) return true;
      const label = (el.getAttribute("aria-label") || el.getAttribute("title") || "").toLowerCase();
      if (label.includes(names[type])) return true;
      return Array.from(el.querySelectorAll("*")).some((child) =>
        Array.from(child.classList).some((c) => c === type || c === names[type] || colorClass.test(c))
      );
    };

    let target = pieces.find(looksLike);
    if (!target) target = pieces.find((el) => (el.getAttribute("data-piece") || "").toLowerCase() === type);
    if (!target) {
      const order = { b: 0, n: 1, q: 2, r: 3 };
      target = pieces[order[type] ?? 2];
    }
    if (!target) return false;

    const rect = target.getBoundingClientRect();
    dispatchClick(rect.left + rect.width / 2, rect.top + rect.height / 2, target);
    return true;
  }

  function clickMove(uci, board) {
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4] : null;
    const pause = FischerBoard.platform === "lichess" ? 180 : 60;

    if (!clickSquare(from, board)) return false;
    setTimeout(() => {
      if (!clickSquare(to, board)) return;
      if (!promotion) return;
      const choose = (tries) => {
        const dialog = findPromotionDialog();
        if (dialog) { pickPromotion(promotion, dialog); return; }
        if (tries > 0) setTimeout(() => choose(tries - 1), 60);
      };
      setTimeout(() => choose(12), 60);
    }, pause);
    return true;
  }

  function attempt() {
    if (pondering) {
      pondering = false;
      options.onPonderingEnd?.();
    }
    if (!options.enabled || !job) return;
    const board = FischerBoard.findBoard();
    if (!board) { cancel(); return; }
    /* Wait for the board to be genuinely playable, then move immediately. */
    if (!FischerBoard.isBoardInteractable(true)) {
      options.onBlocked?.();
      timer = setTimeout(attempt, 250);
      return;
    }

    const live = FischerBoard.readPosition();
    if (!live || live.placement !== job.placement) { cancel(); return; }

    job.attempts++;
    clickMove(job.uci, board);
    timer = setTimeout(verify, job.uci.length > 4 ? PROMOTION_VERIFY_MS : VERIFY_MS);
  }

  /* A click can be dropped while the site is still wiring up a fresh game.
     Confirm the board actually moved; if not, click again. */
  function verify() {
    if (!job) return;
    const live = FischerBoard.readPosition();
    if (!live || live.placement !== job.placement) { job = null; return; }
    if (job.attempts >= MAX_ATTEMPTS) { job = null; return; }
    timer = setTimeout(attempt, RETRY_MS);
  }

  function schedule(uci, fen, placement, remainingSeconds) {
    if (!options.enabled || !uci) return;
    cancel();
    job = { uci, fen, placement, attempts: 0 };

    let wait = delay();
    const remaining = Number.isFinite(remainingSeconds) && remainingSeconds > 0 ? remainingSeconds : null;

    /* Occasional long think, but only while there is time to spare. */
    if (options.thinking && remaining && remaining > 30) {
      movesSinceThink++;
      if (movesSinceThink >= nextThinkAt) {
        movesSinceThink = 0;
        nextThinkAt = 12 + Math.floor(Math.random() * 4);
        wait = 4000 + Math.random() * 2000;
        pondering = true;
        options.onPondering?.();
      }
    }

    if (options.timeSensitive && remaining) {
      /* Hurry as the clock runs down: half, third, then instantly. */
      if (remaining <= 5) wait = 40;
      else if (remaining <= 10) wait = wait / 3;
      else if (remaining <= 20) wait = wait / 2;
    }
    timer = setTimeout(attempt, Math.round(wait));
  }

  return { configure, schedule, cancel };
})();
