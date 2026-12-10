<img src="icons/fischer256.png" alt="Fischer icon" width="128" height="128">

# Fischer

On-device chess cheating engine. Stockfish 19.

## Highlights

Fischer reads the board on chess.com and lichess.org, runs the latest Stockfish 19 locally on your device, and draws the best move as an overlay, with complete with eval, autoplay, and a humanizer that keeps the move quality in a believable "human" range.

## Preview

![Fischer — chess on steroids](assets/preview.png)

## Features

- **On-device engine**: Stockfish 19 Lite (NNUE) runs completely local in an offscreen document.
- **Board overlay**: Arrow, evaluation chip, castling line and promotion marker drawn on the board directly on the site itself.
- **Autoplay**: Plays the suggested move with flexible delay ranges, optional timing randomization, low-time hurry, and an occasional 4–6 second think.
- **Humanizer**: Samples among the engine's top candidates and mixes in rating-scaled blunders, so the move stream does not read as machine-perfect.
- **Engine strength**: Elo limiter from 1320 to 3190 using Stockfish's own `UCI_Elo`, plus opening variety.
- **Discretion**: Occasionally forces a deliberately weak move on a configurable interval.
- **Platforms**: The extension works for chess.com and lichess.org, anywhere a board is detected.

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
3. Set **Engine strength** - the Elo target and opening variety.
4. Toggle **Autoplay** and tune the delay range, hurry and thinking time if you want it to move for you.
5. Toggle **Blunders** to enable the humanizer and set how often it should err.
6. Optionally enable **Discretion** to sprinkle in a weak move every few moves.

The overlay appears only while the board is present and playable, and the status pill only exists while autoplay is on.

## Privacy

Fischer runs entirely in your browser. No backend, no analytics, and no telemetry. All settings live in `chrome.storage.local`.

## License

Apache License 2.0. See [LICENSE](LICENSE).

Bundled components keep their own licenses:

- **Stockfish 19 Lite** — GPLv3, see [lib/stockfish/Copying.txt](lib/stockfish/Copying.txt).
- **Space Grotesk** — SIL Open Font License 1.1, see [fonts/OFL.txt](fonts/OFL.txt).

## Disclaimer

Not affiliated with Chess.com, Lichess, or the Stockfish project. Cheating is bad, but not enough to close source this extension. Play at your own risk!

## Credits

- **Stockfish** — the engine, by T. Romstad, M. Costalba, J. Kiiski, G. Linscott and contributors.
- **chess.js** — move validation and game-state checks.
- **Space Grotesk** — the typeface, by Florian Karsten.
- **DDLC** - This extension's mascot is inspired by Natsuki from Doki Doki Literature Club!

Made with love by **@fastdemo** <3
