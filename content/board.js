/* Board reader: platform detection, position extraction, game state. */
const FischerBoard = (() => {
  const platform = window.location.hostname.includes("lichess.org") ? "lichess" : "chess.com";

  const NON_GAME_PATHS = new Set([
    "training", "analysis", "practice", "settings", "password", "features",
    "feedback", "streamer", "openings", "broadcast", "tournament", "coordinate"
  ]);

  const SAN_RE = /^([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8]([+#]|=[QRBN])?|O-O(-O)?[+#]?)$/;
  const PIECE_CODES = { wp: "P", wn: "N", wb: "B", wr: "R", wq: "Q", wk: "K", bp: "p", bn: "n", bb: "b", br: "r", bq: "q", bk: "k" };
  const LICHESS_PIECES = {
    "white king": "K", "white queen": "Q", "white rook": "R", "white bishop": "B",
    "white knight": "N", "white pawn": "P", "black king": "k", "black queen": "q",
    "black rook": "r", "black bishop": "b", "black knight": "n", "black pawn": "p"
  };

  const SELECTORS = {
    "chess.com": {
      board: ["wc-chess-board", "chess-board", ".board"],
      pieces: ".piece",
      moveList: ["wc-simple-move-list", "wc-move-list", ".move-list", "vertical-move-list", '[class*="move-list"]'],
      moveNodes: [".move-san-san", ".move-san-component", ".node", ".move", "[data-ply]"],
      clock: '[class*="clock"][class*="turn"], [class*="clock"][class*="active"], .clock-bottom.clock-player-turn, .clock-top.clock-player-turn',
      gameOver: [".game-over-modal", '[class*="game-over"]', ".modal-game-over", ".board-modal-container"],
      timeControl: [".time-selector-next-component button", '[class*="time-selector"] button'],
      timeInfo: ['[data-cy="game-info-time"]', ".game-info-time", '[class*="time-control"]', '[class*="TimeControl"]'],
      clocks: [".clock-time-monospace", ".clock-component", '[class*="clock"] [class*="time"]']
    },
    lichess: {
      board: ["cg-board"],
      pieces: "piece",
      boardWrapper: ".cg-wrap",
      flippedClass: "orientation-black",
      moveList: ["rm6", "l4x", ".tview2", ".moves", ".analyse__moves", ".round__app"],
      moveNodes: ["kwdb", "move", "san", ".move"],
      clock: ".rclock.running",
      clockWhiteClass: "rclock-white",
      gameOver: [".status", ".result-wrap .status"],
      timeSetup: [".setup", ".game__meta__infos .header .setup"],
      clocks: [".rclock .time"]
    }
  };

  const sel = SELECTORS[platform];

  function first(selectors, root = document) {
    for (const selector of selectors) {
      try {
        const node = root.querySelector(selector);
        if (node) return node;
      } catch {}
    }
    return null;
  }

  function isAnalyzablePage() {
    const path = window.location.pathname;
    if (platform === "chess.com") {
      if (window.location.hostname !== "www.chess.com" && window.location.hostname !== "chess.com") return false;
      return /^\/(game\/(live|daily|computer)\/|game\/\d+|play(\/|$)|live(\/|$)|puzzles(\/|$))/.test(path);
    }
    if (window.location.hostname !== "lichess.org") return false;
    /* The round app is the definitive signal for a live game board; URL shapes
       change (/tv, /game/<id>, plain <id>) and a strict pattern misses them. */
    if (document.querySelector(".round__app")) return true;
    const match = path.match(/^\/(?:game\/)?([A-Za-z0-9]{8})(?:\/(white|black))?\/?$/);
    return !!match && !NON_GAME_PATHS.has(match[1].toLowerCase());
  }

  function findBoard() {
    return first(sel.board);
  }

  function boardRoot(board) {
    return platform === "chess.com" ? board.shadowRoot || board : board;
  }

  function isFlipped(board) {
    if (platform === "lichess") {
      const wrap = board.closest(sel.boardWrapper) || board.parentElement?.closest(sel.boardWrapper);
      return !!wrap && wrap.classList.contains(sel.flippedClass);
    }
    return (
      board.classList.contains("flipped") ||
      board.hasAttribute("flipped") ||
      board.dataset?.flipped === "true" ||
      board.getAttribute("orientation") === "black"
    );
  }

  function squareFromClassList(classList) {
    for (const name of classList) {
      const match = name.match(/^square-(\d)(\d)$/);
      if (match) return { file: Number(match[1]), rank: Number(match[2]) };
    }
    return null;
  }

  function readChessComPieces(board) {
    const cells = Array.from({ length: 8 }, () => Array(8).fill(null));
    let count = 0;
    for (const node of boardRoot(board).querySelectorAll(sel.pieces)) {
      const classes = node.classList;
      let code = null;
      for (const name of classes) if (PIECE_CODES[name]) { code = PIECE_CODES[name]; break; }
      if (!code) continue;
      const square = squareFromClassList(classes);
      if (!square) continue;
      cells[square.rank - 1][square.file - 1] = code;
      count++;
    }
    return count ? cells : null;
  }

  let boardWidthCache = { board: null, width: 0, at: 0 };

  function boardWidth(board) {
    const now = Date.now();
    if (boardWidthCache.board === board && now - boardWidthCache.at < 250) return boardWidthCache.width;
    const width = board.getBoundingClientRect().width;
    boardWidthCache = { board, width, at: now };
    return width;
  }

  function readLichessPieces(board) {
    const squareSize = boardWidth(board) / 8;
    if (!squareSize) return null;
    const flipped = isFlipped(board);
    const cells = Array.from({ length: 8 }, () => Array(8).fill(null));
    let count = 0;

    for (const node of board.querySelectorAll(sel.pieces)) {
      const classes = Array.from(node.classList);
      const color = classes.find((c) => c === "white" || c === "black");
      const kind = classes.find((c) => LICHESS_PIECES[`${color} ${c}`]);
      if (!color || !kind) continue;

      const match = (node.style.transform || "").match(/translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\)/);
      if (!match) continue;
      const x = parseFloat(match[1]);
      const y = parseFloat(match[2]);
      let file;
      let rank;
      if (flipped) {
        file = 8 - Math.round(x / squareSize);
        rank = Math.round(y / squareSize) + 1;
      } else {
        file = Math.round(x / squareSize) + 1;
        rank = 8 - Math.round(y / squareSize);
      }
      if (file < 1 || file > 8 || rank < 1 || rank > 8) continue;
      cells[rank - 1][file - 1] = LICHESS_PIECES[`${color} ${kind}`];
      count++;
    }
    return count ? cells : null;
  }

  function cellsToFen(cells) {
    const rows = [];
    for (let rank = 8; rank >= 1; rank--) {
      let row = "";
      let empty = 0;
      for (let file = 1; file <= 8; file++) {
        const piece = cells[rank - 1][file - 1];
        if (piece) {
          if (empty) { row += empty; empty = 0; }
          row += piece;
        } else {
          empty++;
        }
      }
      if (empty) row += empty;
      rows.push(row);
    }
    return rows.join("/");
  }

  function readMoveList() {
    const container = first(sel.moveList);
    let nodes = [];
    if (container) {
      for (const selector of sel.moveNodes) {
        try {
          nodes = Array.from(container.querySelectorAll(selector));
        } catch {}
        if (nodes.length) break;
      }
      if (!nodes.length) {
        nodes = Array.from(container.querySelectorAll("*")).filter((node) => {
          if (node.children.length) return false;
          return SAN_RE.test(node.textContent.trim());
        });
      }
    } else {
      const root = platform === "lichess" ? document : first(['.play-controller-moves', ".board-layout-sidebar"], document);
      if (root) {
        nodes = Array.from(root.querySelectorAll("*")).filter((node) => {
          if (node.children.length) return false;
          return SAN_RE.test(node.textContent.trim());
        });
      }
    }
    return nodes
      .map((node) => node.textContent.trim())
      .filter((text) => text && !/^\d+\.?$/.test(text) && !/^[\s…\.]+$/.test(text));
  }

  function clockTurn(board) {
    const clock = document.querySelector(sel.clock);
    if (!clock) return null;
    const flipped = isFlipped(board);
    const ours = flipped ? "b" : "w";
    const theirs = ours === "w" ? "b" : "w";

    if (platform === "lichess") {
      /* Lichess marks the clock colour on the clock or its user row. Prefer it
         because a manually flipped board moves "bottom" away from the player. */
      if (clock.classList.contains(sel.clockWhiteClass) || clock.closest(".ruser-white")) return "w";
      if (clock.classList.contains("rclock-black") || clock.closest(".ruser-black")) return "b";
      const atBottom = clock.classList.contains("rclock-bottom") || !!clock.closest(".rclock-bottom");
      return atBottom ? ours : theirs;
    }

    const atBottom = clock.classList.contains("clock-bottom") || !!clock.closest('[class*="bottom"]');
    return atBottom ? ours : theirs;
  }

  function parityTurn(moves) {
    return moves.length % 2 === 1 ? "b" : "w";
  }

  /* Seconds left on our clock. Prefer known selectors, then fall back to the
     lowest mm:ss text near the board — the bottom of the screen is always us,
     whatever the site calls its clock elements. */
  function ourClock(board, playerColor) {
    const bottom = platform === "lichess"
      ? [
          playerColor === "b" ? ".rclock-black .time" : ".rclock-white .time",
          ".rclock-bottom .time",
          ".rclock-bottom"
        ]
      : [".clock-bottom .clock-time-monospace", ".clock-bottom"];
    for (const selector of bottom) {
      const node = document.querySelector(selector);
      if (!node) continue;
      const value = readClockSeconds(node.textContent);
      if (value || node.textContent.trim() === "0:00") return value;
    }

    const rect = board.getBoundingClientRect();
    if (!rect.width) return null;
    const found = [];
    for (const el of document.querySelectorAll("span, div, time, tick")) {
      if (el.children.length) continue;
      const text = el.textContent.trim();
      if (!/^\d{1,2}:\d{2}(\.\d+)?$/.test(text)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right < rect.left - 300 || r.left > rect.right + 300) continue;
      if (r.bottom < rect.top - 250 || r.top > rect.bottom + 250) continue;
      found.push({ top: r.top, value: readClockSeconds(text) });
    }
    if (!found.length) return null;
    found.sort((a, b) => b.top - a.top);
    return found[0].value;
  }

  function castlingRights(moves, placement) {
    let whiteKing = true, whiteQueen = true, blackKing = true, blackQueen = true;

    moves.forEach((san, index) => {
      const whiteMove = index % 2 === 0;
      if (san === "O-O" || san === "0-0") {
        if (whiteMove) { whiteKing = whiteQueen = false; } else { blackKing = blackQueen = false; }
        return;
      }
      if (san === "O-O-O" || san === "0-0-0") {
        if (whiteMove) { whiteKing = whiteQueen = false; } else { blackKing = blackQueen = false; }
        return;
      }
      if (san.startsWith("K")) {
        if (whiteMove) { whiteKing = whiteQueen = false; } else { blackKing = blackQueen = false; }
      }
      if (san.startsWith("R")) {
        const toSquare = san.slice(-2);
        if (whiteMove) {
          if (toSquare === "a1" || san.includes("a1")) whiteQueen = false;
          if (toSquare === "h1" || san.includes("h1")) whiteKing = false;
        } else {
          if (toSquare === "a8" || san.includes("a8")) blackQueen = false;
          if (toSquare === "h8" || san.includes("h8")) blackKing = false;
        }
      }
    });

    const rows = placement.split("/");
    const back = (row, file) => {
      let index = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) { index += Number(ch); continue; }
        if (index === file) return ch;
        index++;
      }
      return null;
    };
    if (back(rows[7], 4) !== "K") whiteKing = whiteQueen = false;
    if (back(rows[7], 7) !== "R") whiteKing = false;
    if (back(rows[7], 0) !== "R") whiteQueen = false;
    if (back(rows[0], 4) !== "k") blackKing = blackQueen = false;
    if (back(rows[0], 7) !== "r") blackKing = false;
    if (back(rows[0], 0) !== "r") blackQueen = false;

    let rights = "";
    if (whiteKing) rights += "K";
    if (whiteQueen) rights += "Q";
    if (blackKing) rights += "k";
    if (blackQueen) rights += "q";
    return rights || "-";
  }

  function enPassantTarget(turn, moves) {
    if (!moves.length) return "-";
    const last = moves[moves.length - 1];
    const match = last.match(/^([a-h])([27])-?\1([45])$/);
    if (!match || last.includes("x")) return "-";
    const file = match[1];
    const from = Number(match[2]);
    const to = Number(match[3]);
    if (Math.abs(to - from) !== 2) return "-";
    return file + (from === 2 ? 3 : 6);
  }

  /* A board is interactable when it is on screen, not covered, and not
     disabled. Hit-testing the centre squares catches modals, result dialogs
     and anything else sitting on top of the board. */
  let interactCache = { board: null, at: 0, value: false };

  function isBoardInteractable(force = false) {
    const board = findBoard();
    if (!board) return false;
    const now = Date.now();
    if (!force && interactCache.board === board && now - interactCache.at < 100) return interactCache.value;

    let value = false;
    const rect = board.getBoundingClientRect();
    if (rect.width >= 50 && rect.height >= 50) {
      const style = getComputedStyle(board);
      if (style.pointerEvents !== "none" && style.visibility !== "hidden" && style.display !== "none") {
        value = [[0.35, 0.45], [0.65, 0.55]].every(([fx, fy]) => {
          const el = document.elementFromPoint(rect.left + rect.width * fx, rect.top + rect.height * fy);
          if (!el) return false;
          return el === board || board.contains(el) || (el.closest && el.closest("wc-chess-board, cg-board") === board);
        });
      }
    }

    interactCache = { board, at: now, value };
    return value;
  }

  function readPlacement() {
    const board = findBoard();
    if (!board) return null;
    const cells = platform === "lichess" ? readLichessPieces(board) : readChessComPieces(board);
    return cells ? cellsToFen(cells) : null;
  }

  function readPosition() {
    const board = findBoard();
    if (!board) return null;

    const cells = platform === "lichess" ? readLichessPieces(board) : readChessComPieces(board);
    if (!cells) return null;

    const placement = cellsToFen(cells);
    const moves = readMoveList();
    const fromClock = clockTurn(board);
    const fromParity = parityTurn(moves);
    const turn = fromClock || fromParity;
    const castling = castlingRights(moves, placement);
    const enPassant = enPassantTarget(turn, moves);
    const fullmove = Math.max(1, Math.floor(moves.length / 2) + 1);
    const fen = `${placement} ${turn} ${castling} ${enPassant} 0 ${fullmove}`;
    const flipped = isFlipped(board);

    return {
      fen,
      placement,
      turn,
      clockTurn: fromClock,
      parityTurn: fromParity,
      moveCount: moves.length,
      remaining: ourClock(board, flipped ? "b" : "w"),
      playerColor: flipped ? "b" : "w",
      flipped
    };
  }

  function isValidPosition(fen) {
    if (typeof Chess === "undefined") return fen.split(" ").length === 6;
    try {
      if (!new Chess().load(fen)) return false;
    } catch {
      return false;
    }
    const cells = fen.split(" ")[0];
    let kings = 0;
    for (const ch of cells) if (ch === "K" || ch === "k") kings++;
    return kings === 2;
  }

  function gameResult(fen) {
    if (typeof Chess === "undefined") return null;
    try {
      const game = new Chess();
      if (!game.load(fen)) return null;
      if (game.in_checkmate()) return { over: true, reason: "checkmate", winner: game.turn() === "w" ? "black" : "white" };
      if (game.in_stalemate()) return { over: true, reason: "stalemate" };
      if (game.insufficient_material()) return { over: true, reason: "insufficient_material" };
      if (game.in_threefold_repetition()) return { over: true, reason: "threefold_repetition" };
      if (game.in_draw()) return { over: true, reason: "draw" };
      return null;
    } catch {
      return null;
    }
  }

  function uiGameOver() {
    const nodes = sel.gameOver;
    for (const selector of nodes) {
      const node = document.querySelector(selector);
      if (!node) continue;
      const text = node.textContent.toLowerCase();
      if (!text.trim()) continue;
      if (text.includes("abort")) return null;
      if (text.includes("checkmate")) return { over: true, reason: "checkmate" };
      if (text.includes("stalemate")) return { over: true, reason: "stalemate" };
      if (text.includes("resign")) return { over: true, reason: "resignation" };
      if (text.includes("time out") || text.includes("timeout") || text.includes("ran out")) return { over: true, reason: "timeout" };
      if (text.includes("draw") || text.includes("repetition") || text.includes("insufficient") || text.includes("agreement")) return { over: true, reason: "draw" };
      if (text.includes("left the game")) return { over: true, reason: "abandoned" };
      if (text.includes("victorious") || text.includes(" wins") || text.includes(" won")) return { over: true, reason: "ended" };
    }
    return null;
  }

  function readClockSeconds(text) {
    const parts = text.trim().split(":").map((part) => Number.parseInt(part, 10));
    if (parts.some(Number.isNaN)) return 0;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  }

  function timeControl() {
    let text = "";
    const source = first([...(sel.timeControl || []), ...(sel.timeInfo || []), ...(sel.timeSetup || [])]);
    if (source) text = source.textContent.trim();

    if (text) {
      let match = text.match(/(\d+)\s*[|+]\s*(\d+)/);
      if (match) return { base: Number(match[1]) * 60, increment: Number(match[2]) };
      match = text.match(/(\d+)\s*min/i);
      if (match) return { base: Number(match[1]) * 60, increment: 0 };
    }

    let max = 0;
    for (const selector of sel.clocks) {
      for (const node of document.querySelectorAll(selector)) {
        max = Math.max(max, readClockSeconds(node.textContent));
      }
      if (max) break;
    }
    if (max) return { base: max, increment: 0 };

    const url = window.location.href;
    if (url.includes("bullet")) return { base: 60, increment: 0 };
    if (url.includes("blitz")) return { base: 300, increment: 0 };
    if (url.includes("rapid")) return { base: 600, increment: 0 };
    return null;
  }

  function analysisBudget(time) {
    if (!time) return 2000;
    const total = time.base + 40 * time.increment;
    if (total < 180) return time.base <= 60 ? 400 : 600;
    if (total < 600) return time.base <= 180 ? 800 : 1500;
    if (total < 1800) return time.base <= 600 ? 2500 : 4000;
    return 5000;
  }

  function squareMap(placement) {
    const map = new Map();
    const rows = placement.split("/");
    for (let rank = 0; rank < 8; rank++) {
      let file = 0;
      for (const ch of rows[rank]) {
        if (/\d/.test(ch)) { file += Number(ch); continue; }
        map.set(rank + "," + file, ch);
        file++;
      }
    }
    return map;
  }

  /* Which colour made the move between two placements: 'w', 'b', or null when
     the board is unchanged or the diff is ambiguous. Independent of clocks,
     move lists, and site state. */
  function movedSide(previousPlacement, placement) {
    if (!previousPlacement || previousPlacement === placement) return null;
    const before = squareMap(previousPlacement);
    const after = squareMap(placement);
    const changed = [];
    let whiteBefore = 0, blackBefore = 0, whiteAfter = 0, blackAfter = 0;

    for (const [square, piece] of before) {
      if (piece === piece.toUpperCase()) whiteBefore++; else blackBefore++;
      if (after.get(square) !== piece) changed.push(square);
    }
    for (const [square, piece] of after) {
      if (piece === piece.toUpperCase()) whiteAfter++; else blackAfter++;
      if (!before.has(square)) changed.push(square);
    }
    if (!changed.length) return null;

    const whiteDelta = whiteAfter - whiteBefore;
    const blackDelta = blackAfter - blackBefore;

    if (blackDelta < whiteDelta) return "w";
    if (whiteDelta < blackDelta) return "b";

    let whiteGain = 0, blackGain = 0;
    for (const square of changed) {
      const piece = after.get(square);
      if (!piece) continue;
      if (piece === piece.toUpperCase()) whiteGain++; else blackGain++;
    }
    if (whiteGain && !blackGain) return "w";
    if (blackGain && !whiteGain) return "b";
    return null;
  }

  /* True when `fen` differs from `previous` only by the player's own piece move:
     the opponent has not replied yet, so analysis would be wasted. */
  function isOwnMoveOnly(previous, fen, color) {
    if (!previous || !fen || previous === fen) return false;
    const ours = color === "w" ? "b" : "w";
    const pieceSet = (placement, side) => {
      const set = new Set();
      const rows = placement.split("/");
      for (let rank = 0; rank < 8; rank++) {
        let file = 0;
        for (const ch of rows[rank]) {
          if (/\d/.test(ch)) { file += Number(ch); continue; }
          if (side === "w" ? ch === ch.toUpperCase() : ch === ch.toLowerCase()) set.add(`${rank},${file}`);
          file++;
        }
      }
      return set;
    };
    const before = pieceSet(previous.split(" ")[0], ours);
    const after = pieceSet(fen.split(" ")[0], ours);
    if (after.size < before.size - 1) return false;
    for (const square of after) if (!before.has(square)) return false;
    return true;
  }

  return {
    platform,
    isAnalyzablePage,
    findBoard,
    readPosition,
    readPlacement,
    isBoardInteractable,
    clockTurn,
    parityTurn,
    ourClock,
    isValidPosition,
    gameResult,
    uiGameOver,
    timeControl,
    analysisBudget,
    isOwnMoveOnly,
    movedSide,
    isFlipped
  };
})();
