# trade4free

A free charting and trading screen for futures traders who use **NinjaTrader 8**.
It runs on your own computer, shows the market data your NinjaTrader connection already gives you, and lets you draw, analyse, trade and journal in one place.

- **Charts:** 11 chart types, any timeframe (ticks, seconds, minutes, hours, days, range, volume), 38 indicators, bar replay.
- **Drawings:** 34 tools (trend lines, Fibonacci, channels, shapes, text, long/short position, volume profile and more), saved per symbol.
- **Trading:** buy and sell from the chart, drag your stop loss and take profit before and after the order, see positions and orders as lines.
- **Backtesting:** replay any past day candle by candle and trade it on a paper account with your own balance, commissions, slippage and prop firm rules.
- **Journal:** every trade is recorded by itself, with statistics, a calendar, and notes.
- **Alerts:** price alerts and multi-timeframe setup alarms, with sound, and sent to your phone through Telegram if you like.
- **On your phone:** your live charts with a touch layout, reached privately through Tailscale.
- **Copy trading:** trade on one account and have your other accounts follow, with their own stop orders.
- **Yours to shape:** colour themes, fully adjustable candles and lines, any chart layout you like, templates for everything.

Everything stays on your computer. Nothing is sent to any server of ours, because there is none. The only things that ever leave it are the ones you switch on yourself: alert messages to your own Telegram bot, and the charts to your own phone.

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
   If F5 does nothing (some laptops need **Fn + F5**), right-click inside the editor and choose **Compile**, or click the Compile button in the editor's toolbar.

That's it. You only repeat step 3 after you update trade4free.

---

## Start it

Double-click the **trade4free** shortcut on your desktop. It:

1. starts NinjaTrader if it is not running (log in as usual),
2. starts trade4free (a small minimised window; leave it open),
3. opens trade4free in your default browser at `http://localhost:5173`. To use another browser, open that address in it.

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
| Trade | **Trade** button. Choose the account, pick **Buy** or **Sell** (the stop loss and take profit lines on the chart follow), set the quantity, drag the lines where you want them, then click **Place buy order** / **Place sell order** |
| Move a stop or target | Drag its line on the chart. Click the × on a line to cancel or close. Opening the trading panel puts a stop loss and take profit preview on the chart straight away, ready to drag; nothing is sent until you click the Place order button |
| See your trades and statistics | **Journal** button |
| Get alerts on your phone | **Alerts** panel, phone icon (Telegram) |
| Open the charts on your phone | Phone button (top right) |
| Copy trades to your other accounts | **Copy** button, next to Trade |
| Arrange several charts | Layout button (top right): presets, split, drag the borders, maximise with `Alt+Enter` |
| Change colours and style | Cog button (top right): candles, lines, scales, themes |
| Backtest on past days | **Backtest** button: set the start date and the account, **Start backtest**, then trade as usual. See *Backtesting* below |
| Watch a past stretch again | **Replay** button, then click the candle to start from (no trading) |
| Practise without risk | Choose the **Sim101** account, or use the simulated **Paper** account on demo data |

**Keyboard shortcuts:** `Alt+T` trend line, `Alt+H` horizontal line, `Alt+V` vertical line, `Alt+F` Fibonacci, `Alt+R` reset view, `Alt+A` alert, `Alt+S` screenshot, `Alt+Enter` maximise chart, `Shift`+drag measure, `Del` remove, `Ctrl+Z` / `Ctrl+Y` undo / redo.

### Trading: how it keeps you safe

- The trading panel starts on **Sim101** (NinjaTrader's simulator). It only uses a real account after you pick it yourself.
- Every order asks for confirmation and shows the account name. You can switch the confirmation off in the panel.
- Stop loss and take profit are sent as soon as your entry fills, as a linked pair: when one fills, the other is cancelled.
- Orders go through NinjaTrader, so NinjaTrader must be running and connected.
- Try every new thing on Sim101 first.

### Backtesting

A backtest plays a past day back candle by candle while the trading panel trades a **backtest account**: a paper account that only exists inside the backtest. Nothing it does reaches NinjaTrader. (The separate **Replay** button only plays candles back, without trading.)

1. Put the symbol and timeframe you want on the chart, then click **Backtest** in the top bar.
2. In the window, set the date and time to start at and check the account settings. Click **Start backtest**.
3. Open **Trade**. The account now reads **Backtest**. Place orders exactly as you do live: direction, quantity, drag the stop loss and take profit lines.
4. Step forward with the play button, the step button or the right arrow key. Orders fill from the candles as they appear.
5. Open the **Journal** during the backtest to see the results of the backtest account: profit and loss, win rate, average R, equity curve, calendar. They are kept apart from your real trades.
6. **End backtest** in the bar under the chart takes you back to the live chart.

**The backtest account** is set up in that same window (also reachable from the cog next to the account name, or **Backtest settings** in the bar under the chart):

- **Starting balance** and name.
- **Commission** per contract per side, with a different amount for some symbols (micros, for example).
- **Slippage** in ticks on market and stop orders.
- **Fills:** whether a limit order fills on a touch or only when price trades through it, and what happens when one candle reaches both your stop loss and your take profit (stop loss first is the cautious default).
- **Rules, as at a prop firm:** largest position, daily loss limit, maximum drawdown (trailing, end-of-day or fixed) and a profit target. Breaking the drawdown fails the account until you reset it.
- **Reset account** puts the balance back and removes that account's trades from the journal.

**How far back?** As far as your NinjaTrader data goes. With a typical futures connection, minute charts reach back several years, second charts some months, daily charts ten years or more. Far-back prices of a futures contract are joined from older contracts by NinjaTrader, so the absolute price level is shifted while the moves in points are right.

**Good to know:** a candle only shows its open, high, low and close, so what happened inside one candle is an estimate. Backtest on one-minute candles (or seconds) for the most exact fills. **Several charts, other symbols, other timeframes.** Every chart in your layout follows the backtest clock, so you can keep NQ next to ES, or a 1-minute chart next to a 15-minute one. While the backtest runs you can change the symbol, the timeframe (second, minute and hour charts) and the layout: each chart reloads at the same moment, and your positions and orders stay, also for a symbol that is no longer on screen. The active chart sets the size of a step. A candle that has not finished by the clock is shown only as far as it had got, so nothing of the future shows. Orders are filled from one-minute candles whenever NinjaTrader has them, whatever timeframe you are looking at.

### The journal

Every fill on your accounts is recorded automatically, also trades you place directly in NinjaTrader. The journal shows profit and loss, win rate, profit factor, drawdown, an equity curve, a calendar, results by session, hour, weekday and setup, and short plain-language findings about your trading. For each trade you can add a setup, mistakes, a rating and notes, and jump to it on the chart.

### Alerts on your phone (Telegram)

Open the **Alerts** panel and click the phone icon. It walks you through making your own Telegram bot (two minutes, free). After that, price alerts and A+ setup alarms are sent to your phone. The computer does the watching, so trade4free has to stay open there.

### trade4free on your phone

Click the **phone button** in the top bar, switch on **Phone access** and scan the code with your phone. The phone then shows your live charts with a touch layout: drag to scroll, pinch to zoom, hold a finger still for the crosshair, hold and let go for the chart menu. On first use it copies the charts, indicators and drawings from your computer.

- Install [Tailscale](https://tailscale.com) (free) on the computer and on the phone and sign in to the same account on both. The phone then reaches trade4free from anywhere, over your own encrypted network.
- By default only devices on your Tailscale network are accepted. Untick **Only through Tailscale** if you want to use the home Wi-Fi address instead.
- The computer has to stay on, with NinjaTrader and trade4free running.
- The phone is **view-only** unless you tick **Allow trading from the phone** on the computer.
- The link contains a secret key. Treat it like a password; **New pairing key** locks out every phone that has the old one.
- Needs version 1.5 of the NinjaTrader add-on: run `Install.cmd` again and press F5 in the NinjaScript Editor.

### Copy trading

**First, get all your accounts into NinjaTrader.** trade4free can only copy between accounts that NinjaTrader is connected to at the same moment. Several accounts under one login show up by themselves. Accounts with separate logins (for example two prop firm accounts) need this once:

1. In NinjaTrader's Control Center open **Tools → Settings** (called **Options** in older versions).
2. Under **General** tick **Multi-provider**, click OK and restart NinjaTrader.
3. Open **Connections → configure** and add one connection for each login: pick the provider on the left, click **add**, enter that login.
4. In the **Connections** menu tick every one of them, so they are all green at the same time.
5. The accounts now appear in trade4free's Copy window by themselves. The same steps are shown there under "An account is missing from the list?".

To practise first, add a second simulation account: in the Control Center's **Accounts** tab, right-click and choose **Add Simulation Account**. Connecting to different brokers at the same time can need NinjaTrader's multi-broker licence; several logins at the same provider do not.

**Then set up the copying.** Click **Copy** in the top bar, next to Trade. Choose the **leader** (the account you trade on), tick the **followers**, then press **Start copying**. Each follower trades exactly what you trade on the leader. To make one trade bigger, raise its **size ×**: 2 means double the leader's size, 3 triple.

- Whenever the leader's position changes, each follower is brought to the same position with a market order. A follower can fill a tick or so away from the leader.
- The leader's stop orders are repeated on the followers, so each account has its own stop at the exchange. Take profit orders are not repeated: when the leader's take profit fills, the followers close at market.
- A follower's own trades in a symbol the leader is not trading are left alone. In a symbol the leader trades, the follower is always corrected back to the leader's position.
- It stops by itself, leaving every position and order as it is, if a follower rejects an order, an account disconnects, or one position needs correcting too often. You get a loud message (and a Telegram message, if that is set up).
- It is always off when NinjaTrader starts. **Flatten everything** stops copying and closes every position on the leader and the followers.
- The copying runs inside NinjaTrader, so it keeps working when the trade4free tab is closed.
- Try it between Sim101 and a second simulation account first, and check your prop firm's rules on copying between accounts.
- Needs version 1.7 of the NinjaTrader add-on: run `Install.cmd` again and press F5 in the NinjaScript Editor.

### Locking yourself out

Click the padlock in the trading panel to lock an account (or all accounts) for a while: 15 minutes up to 7 days, or until the trading day ends. Until the time is up, trade4free refuses new orders on it, on the computer and on the phone.

- A lockout cannot be lifted or shortened, only made longer. NinjaTrader keeps it, so a reload or a restart does not remove it.
- You can still close positions, cancel orders and move stops and targets. Tick **Close positions and cancel orders now** to start flat.
- It only blocks orders sent from trade4free. Orders placed inside NinjaTrader itself are not blocked.
- Needs version 1.8 of the NinjaTrader add-on: run `Install.cmd` again and press F5 in the NinjaScript Editor.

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
| F5 does nothing in the NinjaScript Editor | Some laptops need **Fn + F5**. Or right-click inside the editor and choose **Compile** |
| F5 shows errors in the NinjaScript Editor | Another script in your NinjaTrader has an error and blocks everything. The list at the bottom names the file; remove or fix that file, then press F5 again |
| The chart says NinjaTrader did not answer | Your connection in NinjaTrader has no data for that symbol or timeframe. Try `ES` on 5 minutes |
| The page does not open | Check that the minimised "trade4free server" window is still open. Start the shortcut again |
| Orders are refused with "only accepted from the trade4free app" | Open the app through the shortcut (address `localhost:5173`), not from another address |
| The setup says NinjaTrader 8 was not found | Start NinjaTrader once so it creates its folder in Documents, then run `Install.cmd` again |
| The phone shows "trade4free is not running on the computer" | Start trade4free on the computer with the desktop shortcut, then reload the page on the phone |
| The phone cannot open the link | Tailscale has to be running and signed in to the same account on the computer and the phone. In the phone dialog, check that **Phone access** is on. If that is all fine, Windows Firewall is blocking NinjaTrader (the Windows question was cancelled, or said "this setting is managed by your organization"): in the `tools` folder right-click **allow-phone.ps1**, choose **Run with PowerShell** and approve the prompt |
| The phone or copy trading window asks for a newer add-on | Run `Install.cmd` again, then press F5 in NinjaTrader's NinjaScript Editor |
| Copy trading stopped by itself | The red message says why (a rejected order, a lost connection). Check every account, fix the cause, then press **Start copying** again |
| No Telegram message arrives | Open the Telegram dialog (Alerts panel, phone icon) and press **Send test**. The bot can only write to you after you have sent it a first message in Telegram |
| Candles move slowly | A candle only changes when a trade happens. In quiet hours that can be once every few seconds |

---

## Good to know

- **Your data licence:** the market data comes from your own NinjaTrader connection and is for your own use. Do not use this to pass data on to other people.
- **Prop firm rules:** orders you place yourself are normal manual orders placed through NinjaTrader. Orders sent by copy trading are marked as automated, because they are. Check that your firm allows third-party add-ons and copying between accounts.
- **Other browser tabs:** data and alarms keep running when trade4free is in a background tab. They stop if the computer sleeps or the tab is closed, so keep both awake while you rely on alerts.
- **No advice, no warranty:** this is a tool, not financial advice. Trading futures can lose money. The software is provided as is; test on the simulator before you rely on it.
- **Licence:** MIT, see [LICENSE](LICENSE). Free to use, change and share.
- **Data highs and lows:** the Liquidity indicator marks the high and low of the first 1-minute candle after the US jobs report, CPI and PPI (8:30 New York time) and the FOMC decision (14:00) as **Data high** and **Data low**, on any intraday timeframe. The release dates are a built-in list that currently runs to the end of 2027 (`src/datalevels.ts`); it needs topping up once a year.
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

The bridge only listens on this computer, only accepts browser connections from `localhost`, and only accepts orders from port 5173. While phone access is switched on it also listens on the network: it relays the app's pages, accepts a device only with the pairing key (by default only from Tailscale addresses), and treats it as view-only unless trading from the phone is allowed. Phone access and copy trading settings can only be changed from the app on the computer itself. The copier (`T4FCopier`) is written against a small broker interface, so it can be run against simulated accounts. After changing `bridge/Trade4FreeBridge.cs`, run `Install.cmd` and recompile in NinjaTrader (F5).
