# trade4free

A free charting and trading screen for futures traders who use **NinjaTrader 8**.
It runs on your own computer, shows the market data your NinjaTrader connection already gives you, and lets you draw, analyse, trade and journal in one place.

- **Charts:** 11 chart types, any timeframe (ticks, seconds, minutes, hours, days, range, volume), 38 indicators, bar replay.
- **Drawings:** 34 tools (trend lines, Fibonacci, channels, shapes, text, long/short position, volume profile and more), saved per symbol.
- **Trading:** buy and sell from the chart, drag your stop loss and take profit before and after the order, see positions and orders as lines.
- **Journal:** every trade is recorded by itself, with statistics, a calendar, and notes.
- **Yours to shape:** colour themes, fully adjustable candles and lines, any chart layout you like, templates for everything.

Everything stays on your computer. Nothing is sent to any server of ours, because there is none.

> **Independent project.** trade4free is not affiliated with, endorsed by or supported by NinjaTrader, Tradovate, CME Group, any prop firm or any charting vendor. All product names belong to their owners. It is free software with no warranty: you use it, and trade with it, at your own risk.

---

## What you need

- A Windows PC.
- **NinjaTrader 8**, installed and able to log in to your data/broker connection (for example Tradovate through a prop firm).
- A web browser (Chrome, Edge, Brave or Firefox).

You do **not** need to install anything else. Without NinjaTrader the app still opens, on simulated demo prices, so you can look around.

---

## Install (about 3 minutes, once)

**1. Download**

On this GitHub page click the green **Code** button, then **Download ZIP**.
Unzip it somewhere you will keep it, for example `Documents\trade4free`. Do not run it from inside the ZIP.

**2. Run the setup**

Open the folder and double-click **`Install.cmd`**.

- If Windows shows a blue "Windows protected your PC" box, click **More info**, then **Run anyway**. (The file is a small script you can open in Notepad to read.)
- The setup copies one small add-on file into NinjaTrader and puts a **trade4free** shortcut on your desktop.

**3. Switch the add-on on in NinjaTrader**

1. Start NinjaTrader and log in.
2. In the Control Center choose **New → NinjaScript Editor**.
3. Click once inside the editor window and press **F5**. Wait for the sound. You can close the editor.

That's it. You only repeat step 3 after you update trade4free.

---

## Start it

Double-click the **trade4free** shortcut on your desktop. It:

1. starts NinjaTrader if it is not running (log in as usual),
2. starts trade4free (a small minimised window; leave it open),
3. opens trade4free in your browser at `http://localhost:5173`.

When NinjaTrader is connected, the badge at the top right turns green and says **NinjaTrader**. Until then the charts show simulated prices, clearly marked **DEMO DATA**.

**Tip:** in NinjaTrader, open your connection's settings and tick **Connect on start-up**. Then NinjaTrader logs in by itself and you can leave it minimised.

To stop trade4free, close the browser tab and the minimised "trade4free server" window.

---

## Using it

| You want to… | Do this |
|---|---|
| Change symbol | Just start typing (for example `ES`), or click the symbol at the top left |
| Change timeframe | Click a timeframe at the top, or type a number (`15`, `90s`, `2h`, `1D`) |
| Add an indicator | **Indicators** button, or press `/` |
| Draw | Pick a tool on the left. Double-click a drawing to change how it looks |
| Trade | **Trade** button. Choose the account, set quantity, stop loss and take profit, click Buy or Sell |
| Move a stop or target | Drag its line on the chart. Click the × on a line to cancel or close |
| See your trades and statistics | **Journal** button |
| Arrange several charts | Layout button (top right): presets, split, drag the borders, maximise with `Alt+Enter` |
| Change colours and style | Cog button (top right): candles, lines, scales, themes |
| Practise without risk | Choose the **Sim101** account, or use the simulated **Paper** account on demo data |

**Keyboard shortcuts:** `Alt+T` trend line, `Alt+H` horizontal line, `Alt+V` vertical line, `Alt+F` Fibonacci, `Alt+R` reset view, `Alt+A` alert, `Alt+S` screenshot, `Alt+Enter` maximise chart, `Shift`+drag measure, `Del` remove, `Ctrl+Z` / `Ctrl+Y` undo / redo.

### Trading: how it keeps you safe

- The trading panel starts on **Sim101** (NinjaTrader's simulator). It only uses a real account after you pick it yourself.
- Every order asks for confirmation and shows the account name. You can switch the confirmation off in the panel.
- Stop loss and take profit are sent as soon as your entry fills, as a linked pair: when one fills, the other is cancelled.
- Orders go through NinjaTrader, so NinjaTrader must be running and connected.
- Try every new thing on Sim101 first.

### The journal

Every fill on your accounts is recorded automatically, also trades you place directly in NinjaTrader. The journal shows profit and loss, win rate, profit factor, drawdown, an equity curve, a calendar, results by session, hour, weekday and setup, and short plain-language findings about your trading. For each trade you can add a setup, mistakes, a rating and notes, and jump to it on the chart.

### Your data and backups

Your layouts, drawings, templates, alerts and journal are stored in your browser on this computer.
To keep a copy or move to another PC: **Templates → Export all settings, drawings and journal**. Import it again from the same menu.
Clearing your browser's site data for `localhost` deletes them, so export a backup now and then.

---

## Updating

1. Download the ZIP again and unzip it over the old folder (or into a new one).
2. Double-click **`Install.cmd`** again.
3. In NinjaTrader: **New → NinjaScript Editor**, press **F5**.

Your settings and journal are kept, because they live in the browser, not in the folder.

---

## If something does not work

| Problem | What to do |
|---|---|
| The badge says **Demo data** | NinjaTrader is not running, or step 3 of the install (F5) was not done yet |
| The badge says **NinjaTrader: not logged in** | NinjaTrader is open but not connected. Connect in NinjaTrader's **Connections** menu |
| F5 shows errors in the NinjaScript Editor | Another script in your NinjaTrader has an error and blocks everything. The list at the bottom names the file; remove or fix that file, then press F5 again |
| The chart says NinjaTrader did not answer | Your connection in NinjaTrader has no data for that symbol or timeframe. Try `ES` on 5 minutes |
| The page does not open | Check that the minimised "trade4free server" window is still open. Start the shortcut again |
| Orders are refused with "only accepted from the trade4free app" | Open the app through the shortcut (address `localhost:5173`), not from another address |
| The setup says NinjaTrader 8 was not found | Start NinjaTrader once so it creates its folder in Documents, then run `Install.cmd` again |
| Candles move slowly | A candle only changes when a trade happens. In quiet hours that can be once every few seconds |

---

## Good to know

- **Your data licence:** the market data comes from your own NinjaTrader connection and is for your own use. Do not use this to pass data on to other people.
- **Prop firm rules:** orders are normal manual orders placed through NinjaTrader. Check that your firm allows third-party add-ons.
- **No advice, no warranty:** this is a tool, not financial advice. Trading futures can lose money. The software is provided as is; test on the simulator before you rely on it.
- **Licence:** MIT, see [LICENSE](LICENSE). Free to use, change and share.
- **Contracts roll by themselves:** a chart saved as `NQ` always loads the current front-month contract. Type a month (`NQ 03-27`) to pin one contract.

---

## For developers

The app is plain TypeScript with no runtime dependencies; the chart engine is a custom canvas renderer.

```
src/            the web app (TypeScript)
bridge/         Trade4FreeBridge.cs, the NinjaTrader 8 add-on (WebSocket server on 127.0.0.1:47800)
app/            the built app that Start trade4free.cmd serves (committed so no Node.js is needed to run)
tools/          server.ps1 (tiny static web server), install.ps1 (setup)
```

```
npm install
npm run dev      # development server with live reload on http://127.0.0.1:5173
npm run build    # type-check and rebuild ./app  (commit the result)
```

The bridge only listens on this computer, only accepts browser connections from `localhost`, and only accepts orders from port 5173. After changing `bridge/Trade4FreeBridge.cs`, run `Install.cmd` and recompile in NinjaTrader (F5).
