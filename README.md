<img src="icons/fischer256.png" alt="Fischer icon" width="128" height="128">

# Fischer

On-device chess cheating engine. Stockfish 19.

## Highlights

Fischer reads the board on chess.com and lichess.org, runs Stockfish 19 locally in your browser, and draws the best move as an overlay — complete with evaluation, autoplay, and a humanizer that keeps the move quality in a believable range.

## Preview

![Fischer — chess on steroids](assets/preview.png)

## Features

- **On-device engine**: Stockfish 19 lite (NNUE) runs in an offscreen document. No backend, no API keys, no cloud analysis.
- **Board overlay**: Arrow, evaluation chip, castling line and promotion marker drawn on the board, with live rescaling on resize and scroll.
- **Autoplay**: Plays the suggested move with adjustable delay ranges, optional timing randomization, low-time hurry, and an occasional 4–6 second think.
- **Humanizer**: Samples among the engine's top candidates and mixes in rating-scaled blunders, so the move stream does not read as machine-perfect.
- **Engine strength**: Elo limiter from 1320 to 3190 using Stockfish's own `UCI_Elo`, plus opening variety.
- **Discretion**: Occasionally forces a deliberately weak move on a configurable interval.
- **Two sites only**: The extension only runs on chess.com and lichess.org, and only renders while a playable board is present.
- **Local settings**: Everything is stored in `chrome.storage.local` and syncs to open tabs instantly.

## Install

1. Clone the repo:

   ```bash
   git clone https://github.com/fastdemo/fischer.git
   ```

2. Open `chrome://extensions/`.

3. Turn on Developer mode.

4. Click Load unpacked.

5. Select the extension folder.

## Usage

1. Open a game on chess.com or lichess.org.
2. Click the Fischer icon in the toolbar.
3. Set **Engine strength** — the Elo target and opening variety.
4. Toggle **Autoplay** and tune the delay range, hurry and thinking time if you want it to move for you.
5. Toggle **Blunders** to enable the humanizer and set how often it should err.
6. Optionally enable **Discretion** to sprinkle in a weak move every few moves.

The overlay appears only while the board is present and playable, and the status pill only exists while autoplay is on.

## Privacy

Fischer runs entirely in your browser. It has no backend, no analytics, and no telemetry; the only network requests are the chess.com and lichess.org pages you are already on. Settings live in `chrome.storage.local`.

## License

Apache License 2.0. See [LICENSE](LICENSE).

Bundled components keep their own licenses:

- **Stockfish 19 lite** — GPLv3, see [lib/stockfish/Copying.txt](lib/stockfish/Copying.txt).
- **Space Grotesk** — SIL Open Font License 1.1, see [fonts/OFL.txt](fonts/OFL.txt).

## Disclaimer

Not affiliated with Chess.com, Lichess, or the Stockfish project. Cheating violates their rules and they do ban accounts for it — play at your own risk.

## Credits

- **Stockfish** — the engine, by T. Romstad, M. Costalba, J. Kiiski, G. Linscott and contributors.
- **chess.js** — move validation and game-state checks.
- **Space Grotesk** — the typeface, by Florian Karsten.

Made with love by **@fastdemo** <3
