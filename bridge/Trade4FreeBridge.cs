// Trade4FreeBridge: serves NinjaTrader 8 market data, accounts and order entry to the trade4free charting app.
//
// Install: copy this file to  Documents\NinjaTrader 8\bin\Custom\AddOns\  and compile
// (NinjaScript Editor, F5). It listens on ws://127.0.0.1:47800/ and only accepts
// connections from this computer.
#region Using declarations
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using NinjaTrader.Cbi;
using NinjaTrader.Data;
using NinjaTrader.NinjaScript;
#endregion

namespace NinjaTrader.NinjaScript.AddOns
{
    public class Trade4FreeBridge : AddOnBase
    {
        public const int Port = 47800;
        public const string Version = "1.4";
        /// <summary>Orders are only accepted from the trade4free page served on this local port.</summary>
        public const int AppPort = 5173;
        private static readonly object startLock = new object();
        private static T4FServer server;
        private bool owner;

        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                Name = "Trade4FreeBridge";
                Description = "Serves market data and order entry to the trade4free charting app on ws://127.0.0.1:47800";
            }
            else if (State == State.Configure || State == State.Active)
            {
                lock (startLock)
                {
                    if (server != null) return;
                    try
                    {
                        server = new T4FServer(Port);
                        server.Start();
                        owner = true;
                        T4FServer.Log("Trade4FreeBridge " + Version + " listening on ws://127.0.0.1:" + Port);
                    }
                    catch (Exception ex)
                    {
                        server = null;
                        T4FServer.Log("Trade4FreeBridge could not start: " + ex.Message);
                    }
                }
            }
            else if (State == State.Terminated)
            {
                lock (startLock)
                {
                    if (!owner || server == null) return;
                    try { server.Stop(); } catch { }
                    server = null;
                    owner = false;
                }
            }
        }
    }

    internal class T4FServer
    {
        private readonly int port;
        private TcpListener listener;
        private Thread acceptThread;
        private Timer flushTimer;
        private volatile bool running;
        private readonly List<T4FClient> clients = new List<T4FClient>();

        public T4FServer(int port) { this.port = port; }

        public static void Log(string msg)
        {
            try { NinjaTrader.Code.Output.Process(msg, PrintTo.OutputTab1); } catch { }
        }

        public void Start()
        {
            listener = new TcpListener(IPAddress.Loopback, port);
            listener.Start();
            running = true;
            acceptThread = new Thread(AcceptLoop);
            acceptThread.IsBackground = true;
            acceptThread.Name = "T4F accept";
            acceptThread.Start();
            flushTimer = new Timer(Flush, null, 100, 100);
            T4FTrade.Notice = Broadcast;
            T4FTrade.Exec = BroadcastExec;
        }

        private void BroadcastExec(string json)
        {
            T4FClient[] copy;
            lock (clients) copy = clients.ToArray();
            foreach (T4FClient c in copy) { try { c.SendExec(json); } catch { } }
        }

        private void Broadcast(string level, string message)
        {
            T4FClient[] copy;
            lock (clients) copy = clients.ToArray();
            foreach (T4FClient c in copy) { try { c.Notice(level, message); } catch { } }
        }

        public void Stop()
        {
            running = false;
            T4FTrade.Notice = null;
            T4FTrade.Exec = null;
            try { T4FTrade.Unhook(); } catch { }
            try { if (flushTimer != null) flushTimer.Dispose(); } catch { }
            try { listener.Stop(); } catch { }
            T4FClient[] copy;
            lock (clients) { copy = clients.ToArray(); clients.Clear(); }
            foreach (T4FClient c in copy) c.Close();
        }

        private void AcceptLoop()
        {
            while (running)
            {
                try
                {
                    TcpClient tcp = listener.AcceptTcpClient();
                    tcp.NoDelay = true;
                    T4FClient c = new T4FClient(this, tcp);
                    lock (clients) clients.Add(c);
                    c.Start();
                }
                catch { if (!running) return; }
            }
        }

        public void Remove(T4FClient c) { lock (clients) clients.Remove(c); }

        private void Flush(object state)
        {
            T4FClient[] copy;
            lock (clients) copy = clients.ToArray();
            foreach (T4FClient c in copy) { try { c.Flush(); } catch { } }
        }
    }

    internal class T4FSub
    {
        public int Id;
        public T4FClient Client;
        public BarsRequest Request;
        public bool Daily;
        public volatile bool Ready;
        public volatile bool Dead;
        public volatile bool Dirty;
        public int LastIndex = -1;
        public long LastSend;
        // Every trade tick is streamed too: BarsRequest only raises Update in bursts.
        public MarketData Md;
        private readonly object tickLock = new object();
        private double tickPrice, tickHigh, tickLow; private long tickVolume; private DateTime tickTime; private bool tickDirty; private long tickSent;

        public void OnTick(object sender, MarketDataEventArgs e)
        {
            if (e.MarketDataType != MarketDataType.Last || Dead || !Ready) return;
            bool send;
            lock (tickLock)
            {
                if (!tickDirty) { tickHigh = e.Price; tickLow = e.Price; tickVolume = 0; }
                else { if (e.Price > tickHigh) tickHigh = e.Price; if (e.Price < tickLow) tickLow = e.Price; }
                tickPrice = e.Price; tickVolume += e.Volume; tickTime = e.Time; tickDirty = true;
                send = unchecked(Environment.TickCount - tickSent) >= 40;
            }
            if (send) FlushTick();
        }

        public void FlushTick()
        {
            if (Client.Slow) return; // keeps accumulating until the client catches up
            double p, hi, lo; long v; DateTime t;
            lock (tickLock)
            {
                if (!tickDirty) return;
                p = tickPrice; hi = tickHigh; lo = tickLow; v = tickVolume; t = tickTime; tickDirty = false; tickSent = Environment.TickCount;
            }
            try { Client.SendTick(this, p, hi, lo, v, t); } catch { }
        }

        public void OnUpdate(object sender, BarsUpdateEventArgs e)
        {
            if (!Ready || Dead) return;
            try
            {
                if (e.MaxIndex > LastIndex)
                {
                    int from = Math.Max(e.MinIndex, Math.Max(LastIndex, 0));
                    for (int i = from; i <= e.MaxIndex; i++) Client.SendBar(this, e.BarsSeries, i);
                    LastIndex = e.MaxIndex;
                    LastSend = Environment.TickCount;
                    Dirty = false;
                }
                else if (!Client.Slow && unchecked(Environment.TickCount - LastSend) >= 100)
                {
                    Client.SendBar(this, e.BarsSeries, e.MaxIndex);
                    LastSend = Environment.TickCount;
                    Dirty = false;
                }
                else Dirty = true;
            }
            catch { }
        }

        public void Dispose()
        {
            Dead = true;
            BarsRequest r = Request;
            Request = null;
            MarketData md = Md;
            Md = null;
            if (md != null) { try { md.Update -= OnTick; } catch { } }
            if (r == null) return;
            try { r.Update -= OnUpdate; } catch { }
            try { r.Dispose(); } catch { }
        }
    }

    internal class T4FQuote
    {
        public string Symbol;
        public T4FClient Client;
        public Instrument Instrument;
        public MarketData Data;
        public double Last = double.NaN;
        public double PrevClose = double.NaN;
        public volatile bool Dirty;

        public void OnData(object sender, MarketDataEventArgs e)
        {
            if (e.MarketDataType == MarketDataType.Last) { Last = e.Price; Dirty = true; }
            else if (e.MarketDataType == MarketDataType.LastClose || (e.MarketDataType == MarketDataType.Settlement && double.IsNaN(PrevClose))) { PrevClose = e.Price; Dirty = true; }
        }

        public void Dispose()
        {
            try { if (Data != null) Data.Update -= OnData; } catch { }
            Data = null;
        }
    }

    internal class T4FClient
    {
        private static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
        private readonly T4FServer server;
        private readonly TcpClient tcp;
        private NetworkStream stream;
        private readonly BlockingCollection<byte[]> queue = new BlockingCollection<byte[]>(new ConcurrentQueue<byte[]>());
        private readonly Dictionary<int, T4FSub> subs = new Dictionary<int, T4FSub>();
        private readonly Dictionary<string, T4FQuote> quotes = new Dictionary<string, T4FQuote>();
        private volatile bool closed;
        private bool tradeAllowed;
        private volatile bool tradeOn;
        private string lastTrade;
        private int tradeTick;

        public T4FClient(T4FServer server, TcpClient tcp) { this.server = server; this.tcp = tcp; }

        public void Start()
        {
            Thread t = new Thread(ReadLoop);
            t.IsBackground = true;
            t.Name = "T4F client";
            t.Start();
        }

        public void Close()
        {
            if (closed) return;
            closed = true;
            T4FSub[] s; T4FQuote[] q;
            lock (subs) { s = subs.Values.ToArray(); subs.Clear(); }
            lock (quotes) { q = quotes.Values.ToArray(); quotes.Clear(); }
            foreach (T4FSub x in s) x.Dispose();
            foreach (T4FQuote x in q) x.Dispose();
            try { queue.CompleteAdding(); } catch { }
            try { tcp.Close(); } catch { }
            server.Remove(this);
        }

        // ------------------------------------------------------------ websocket plumbing
        private void ReadLoop()
        {
            try
            {
                stream = tcp.GetStream();
                if (!Handshake()) { Close(); return; }
                Thread w = new Thread(WriteLoop);
                w.IsBackground = true;
                w.Name = "T4F writer";
                w.Start();
                Send("{\"type\":\"hello\",\"app\":\"Trade4FreeBridge\",\"version\":\"" + Trade4FreeBridge.Version + "\",\"trade\":" + (tradeAllowed ? "true" : "false") + "}");

                MemoryStream partial = new MemoryStream();
                byte[] head = new byte[2];
                while (!closed)
                {
                    if (!ReadExact(head, 2)) break;
                    bool fin = (head[0] & 0x80) != 0;
                    int op = head[0] & 0x0F;
                    bool masked = (head[1] & 0x80) != 0;
                    long len = head[1] & 0x7F;
                    if (len == 126) { byte[] b = new byte[2]; if (!ReadExact(b, 2)) break; len = (b[0] << 8) | b[1]; }
                    else if (len == 127) { byte[] b = new byte[8]; if (!ReadExact(b, 8)) break; len = 0; for (int i = 0; i < 8; i++) len = (len << 8) | b[i]; }
                    if (len > 65536 || !masked) break;
                    byte[] mask = new byte[4];
                    if (!ReadExact(mask, 4)) break;
                    byte[] payload = new byte[len];
                    if (len > 0 && !ReadExact(payload, (int)len)) break;
                    for (int i = 0; i < payload.Length; i++) payload[i] ^= mask[i & 3];

                    if (op == 8) break;
                    if (op == 9) { Enqueue(Frame(0x8A, payload)); continue; }
                    if (op == 10) continue;
                    if (op == 1 || op == 0)
                    {
                        partial.Write(payload, 0, payload.Length);
                        if (partial.Length > 65536) break;
                        if (!fin) continue;
                        string text = Encoding.UTF8.GetString(partial.ToArray());
                        partial.SetLength(0);
                        try { Handle(text); } catch (Exception ex) { Send("{\"type\":\"error\",\"id\":0,\"message\":" + Str(ex.Message) + "}"); }
                    }
                }
            }
            catch { }
            Close();
        }

        private bool ReadExact(byte[] buf, int n)
        {
            int got = 0;
            while (got < n)
            {
                int r = stream.Read(buf, got, n - got);
                if (r <= 0) return false;
                got += r;
            }
            return true;
        }

        private static bool OriginAllowed(string origin)
        {
            if (string.IsNullOrEmpty(origin)) return true; // not a browser
            Uri u;
            if (!Uri.TryCreate(origin, UriKind.Absolute, out u)) return false;
            string h = u.Host.ToLowerInvariant();
            return h == "localhost" || h == "127.0.0.1" || h == "[::1]" || h == "::1" || h.EndsWith(".localhost");
        }

        private bool Handshake()
        {
            StringBuilder sb = new StringBuilder();
            byte[] one = new byte[1];
            while (sb.Length < 8192)
            {
                if (stream.Read(one, 0, 1) <= 0) return false;
                sb.Append((char)one[0]);
                int n = sb.Length;
                if (n >= 4 && sb[n - 1] == '\n' && sb[n - 2] == '\r' && sb[n - 3] == '\n' && sb[n - 4] == '\r') break;
            }
            string key = null, origin = null;
            foreach (string line in sb.ToString().Split(new[] { "\r\n" }, StringSplitOptions.RemoveEmptyEntries))
            {
                int k = line.IndexOf(':');
                if (k <= 0) continue;
                string name = line.Substring(0, k).Trim().ToLowerInvariant(), val = line.Substring(k + 1).Trim();
                if (name == "sec-websocket-key") key = val;
                else if (name == "origin") origin = val;
            }
            if (key == null || !OriginAllowed(origin))
            {
                byte[] no = Encoding.ASCII.GetBytes("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                stream.Write(no, 0, no.Length);
                return false;
            }
            Uri ou;
            tradeAllowed = !string.IsNullOrEmpty(origin) && Uri.TryCreate(origin, UriKind.Absolute, out ou) && ou.Port == Trade4FreeBridge.AppPort;
            string accept;
            using (SHA1 sha = SHA1.Create()) accept = Convert.ToBase64String(sha.ComputeHash(Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
            byte[] ok = Encoding.ASCII.GetBytes("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
            stream.Write(ok, 0, ok.Length);
            return true;
        }

        private static byte[] Frame(byte first, byte[] payload)
        {
            int n = payload.Length;
            byte[] f;
            int o;
            if (n < 126) { f = new byte[2 + n]; f[1] = (byte)n; o = 2; }
            else if (n < 65536) { f = new byte[4 + n]; f[1] = 126; f[2] = (byte)(n >> 8); f[3] = (byte)n; o = 4; }
            else
            {
                f = new byte[10 + n]; f[1] = 127;
                long l = n;
                for (int i = 0; i < 8; i++) f[9 - i] = (byte)(l >> (8 * i));
                o = 10;
            }
            f[0] = first;
            Buffer.BlockCopy(payload, 0, f, o, n);
            return f;
        }

        private void Enqueue(byte[] frame)
        {
            if (closed) return;
            if (queue.Count > 20000) { Close(); return; } // client is not reading
            try { queue.Add(frame); } catch { }
        }

        public void Send(string json) { Enqueue(Frame(0x81, Encoding.UTF8.GetBytes(json))); }

        /// <summary>The client is not reading (a browser tab asleep in the background). Price updates that the next one
        /// replaces anyway are skipped meanwhile, so the backlog stays small and the connection is not dropped.</summary>
        public bool Slow { get { return queue.Count > 1500; } }

        private void WriteLoop()
        {
            try
            {
                foreach (byte[] f in queue.GetConsumingEnumerable()) stream.Write(f, 0, f.Length);
            }
            catch { }
            Close();
        }

        // ------------------------------------------------------------ helpers
        internal static string Str(string s)
        {
            if (s == null) return "\"\"";
            StringBuilder sb = new StringBuilder(s.Length + 2);
            sb.Append('"');
            foreach (char c in s)
            {
                if (c == '"' || c == '\\') { sb.Append('\\'); sb.Append(c); }
                else if (c < 32) sb.Append(' ');
                else sb.Append(c);
            }
            sb.Append('"');
            return sb.ToString();
        }

        internal static string Num(double d)
        {
            if (double.IsNaN(d) || double.IsInfinity(d)) return "0";
            return d.ToString("R", Inv);
        }

        internal static long ToMs(DateTime t, bool daily)
        {
            DateTime utc;
            if (daily) utc = new DateTime(t.Year, t.Month, t.Day, 0, 0, 0, DateTimeKind.Utc);
            else
            {
                try { utc = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(t, DateTimeKind.Unspecified), NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo); }
                catch { utc = DateTime.SpecifyKind(t, DateTimeKind.Local).ToUniversalTime(); }
            }
            return (long)(utc - Epoch).TotalMilliseconds;
        }

        private static DateTime FromMs(long ms)
        {
            DateTime utc = Epoch.AddMilliseconds(ms);
            try { return TimeZoneInfo.ConvertTimeFromUtc(utc, NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo); }
            catch { return utc.ToLocalTime(); }
        }

        private static void AppendBar(StringBuilder sb, Bars bars, int i, bool daily)
        {
            sb.Append('[').Append(ToMs(bars.GetTime(i), daily)).Append(',').Append(Num(bars.GetOpen(i))).Append(',').Append(Num(bars.GetHigh(i))).Append(',')
              .Append(Num(bars.GetLow(i))).Append(',').Append(Num(bars.GetClose(i))).Append(',').Append(bars.GetVolume(i)).Append(']');
        }

        public void SendBar(T4FSub sub, BarsSeries s, int i)
        {
            if (i < 0 || i >= s.Count) return;
            StringBuilder sb = new StringBuilder(128);
            sb.Append("{\"type\":\"bar\",\"id\":").Append(sub.Id).Append(",\"i\":").Append(i).Append(",\"b\":[")
              .Append(ToMs(s.GetTime(i), sub.Daily)).Append(',').Append(Num(s.GetOpen(i))).Append(',').Append(Num(s.GetHigh(i))).Append(',')
              .Append(Num(s.GetLow(i))).Append(',').Append(Num(s.GetClose(i))).Append(',').Append(s.GetVolume(i)).Append("]}");
            Send(sb.ToString());
        }

        public void SendTick(T4FSub sub, double p, double hi, double lo, long v, DateTime t)
        {
            Send("{\"type\":\"tick\",\"id\":" + sub.Id + ",\"p\":" + Num(p) + ",\"h\":" + Num(hi) + ",\"l\":" + Num(lo) + ",\"v\":" + v + ",\"t\":" + ToMs(t, false) + "}");
        }

        /// <summary>Accepts "ES 03-27" or a bare root like "ES" (resolved to the front month).</summary>
        private static Instrument Resolve(string symbol)
        {
            symbol = (symbol ?? "").Trim();
            if (symbol.Length == 0) return null;
            Instrument ins = null;
            if (symbol.IndexOf(' ') < 0)
            {
                MasterInstrument mi = null;
                try { mi = MasterInstrument.All.ToArray().FirstOrDefault(m => m.InstrumentType == InstrumentType.Future && string.Equals(m.Name, symbol, StringComparison.OrdinalIgnoreCase)); } catch { }
                if (mi != null)
                {
                    try { ins = Instrument.GetInstrument(mi.Name + " " + mi.GetNextExpiry(DateTime.Now).ToString("MM-yy", Inv)); } catch { }
                }
            }
            if (ins == null) { try { ins = Instrument.GetInstrument(symbol); } catch { } }
            if (ins == null && symbol != symbol.ToUpperInvariant()) { try { ins = Instrument.GetInstrument(symbol.ToUpperInvariant()); } catch { } }
            return ins;
        }

        private static string InfoJson(Instrument ins)
        {
            MasterInstrument mi = ins.MasterInstrument;
            return "{\"symbol\":" + Str(ins.FullName) + ",\"description\":" + Str(mi.Description) + ",\"exchange\":" + Str(ins.Exchange.ToString())
                 + ",\"type\":" + Str(mi.InstrumentType.ToString().ToLowerInvariant()) + ",\"tickSize\":" + Num(mi.TickSize) + ",\"pointValue\":" + Num(mi.PointValue) + "}";
        }

        private void Error(int id, string message) { Send("{\"type\":\"error\",\"id\":" + id + ",\"message\":" + Str(message) + "}"); }

        private static bool ParsePeriod(string unit, out BarsPeriodType type)
        {
            switch ((unit ?? "").ToLowerInvariant())
            {
                case "tick": type = BarsPeriodType.Tick; return true;
                case "volume": type = BarsPeriodType.Volume; return true;
                case "range": type = BarsPeriodType.Range; return true;
                case "second": type = BarsPeriodType.Second; return true;
                case "minute": type = BarsPeriodType.Minute; return true;
                case "day": type = BarsPeriodType.Day; return true;
                case "week": type = BarsPeriodType.Week; return true;
                case "month": type = BarsPeriodType.Month; return true;
            }
            type = BarsPeriodType.Minute;
            return false;
        }

        // ------------------------------------------------------------ protocol
        private void Handle(string text)
        {
            string[] p = text.Split('|');
            switch (p[0])
            {
                case "sub": if (p.Length >= 6) Subscribe(int.Parse(p[1], Inv), p[2], p[3], int.Parse(p[4], Inv), int.Parse(p[5], Inv)); break;
                case "unsub": if (p.Length >= 2) Unsubscribe(int.Parse(p[1], Inv)); break;
                case "more": if (p.Length >= 5) More(int.Parse(p[1], Inv), int.Parse(p[2], Inv), long.Parse(p[3], Inv), long.Parse(p[4], Inv)); break;
                case "search": if (p.Length >= 3) Search(int.Parse(p[1], Inv), p[2]); break;
                case "quote": if (p.Length >= 2) Quote(p[1]); break;
                case "unquote": if (p.Length >= 2) Unquote(p[1]); break;
                case "ping": Send("{\"type\":\"pong\"}"); break;
                case "trade": tradeOn = p.Length >= 2 && p[1] == "on"; lastTrade = null; break;
                case "execs":
                    // execs|reqId|days : fills of the last N days, for the trade journal
                    if (p.Length >= 3 && tradeAllowed) Execs(int.Parse(p[1], Inv), (int)D(p[2]));
                    break;
                case "order": case "modify": case "cancel": case "flatten": case "cancelall":
                    if (!tradeAllowed) { Notice("error", "Orders are only accepted from the trade4free app."); break; }
                    Trade(p);
                    break;
            }
        }

        private static void OnNt(Action a)
        {
            try { NinjaTrader.Core.Globals.RandomDispatcher.InvokeAsync(a); }
            catch { ThreadPool.QueueUserWorkItem(delegate { a(); }); }
        }

        private void Subscribe(int id, string symbol, string unit, int value, int count)
        {
            BarsPeriodType type;
            if (!ParsePeriod(unit, out type) || value < 1) { Error(id, "Unsupported timeframe"); return; }
            Unsubscribe(id);
            T4FSub sub = new T4FSub();
            sub.Id = id; sub.Client = this;
            sub.Daily = type == BarsPeriodType.Day || type == BarsPeriodType.Week || type == BarsPeriodType.Month;
            lock (subs) subs[id] = sub;
            count = Math.Max(50, Math.Min(count, 20000));

            OnNt(delegate
            {
                try
                {
                    if (sub.Dead || closed) return;
                    Instrument ins = Resolve(symbol);
                    if (ins == null) { Error(id, "Unknown symbol: " + symbol); return; }
                    BarsRequest req = new BarsRequest(ins, count);
                    req.BarsPeriod = new BarsPeriod { BarsPeriodType = type, Value = value };
                    req.TradingHours = ins.MasterInstrument.TradingHours;
                    req.Update += sub.OnUpdate;
                    sub.Request = req;
                    req.Request(delegate(BarsRequest r, ErrorCode code, string message)
                    {
                        try
                        {
                            if (sub.Dead || closed) { sub.Dispose(); return; }
                            if (code != ErrorCode.NoError) { Error(id, string.IsNullOrEmpty(message) ? code.ToString() : message); return; }
                            Bars bars = r.Bars;
                            int n = bars.Count;
                            StringBuilder sb = new StringBuilder(64 * n + 256);
                            sb.Append("{\"type\":\"hist\",\"id\":").Append(id).Append(",\"info\":").Append(InfoJson(ins)).Append(",\"bars\":[");
                            for (int i = 0; i < n; i++) { if (i > 0) sb.Append(','); AppendBar(sb, bars, i, sub.Daily); }
                            sb.Append("]}");
                            Send(sb.ToString());
                            sub.LastIndex = n - 1;
                            sub.Ready = true;
                            try { MarketData md = new MarketData(ins); sub.Md = md; md.Update += sub.OnTick; if (sub.Dead) sub.Dispose(); } catch { }
                        }
                        catch (Exception ex) { Error(id, ex.Message); }
                    });
                }
                catch (Exception ex) { Error(id, ex.Message); }
            });
        }

        private void Unsubscribe(int id)
        {
            T4FSub sub;
            lock (subs) { if (!subs.TryGetValue(id, out sub)) return; subs.Remove(id); }
            sub.Dead = true;
            OnNt(delegate { sub.Dispose(); });
        }

        private void More(int id, int reqId, long fromMs, long toMs)
        {
            T4FSub sub;
            lock (subs) subs.TryGetValue(id, out sub);
            string empty = "{\"type\":\"more\",\"id\":" + id + ",\"reqId\":" + reqId + ",\"bars\":[]}";
            if (sub == null || sub.Request == null) { Send(empty); return; }
            Instrument ins = sub.Request.Instrument;
            BarsPeriod period = sub.Request.BarsPeriod;
            bool daily = sub.Daily;

            OnNt(delegate
            {
                try
                {
                    BarsRequest req = new BarsRequest(ins, FromMs(fromMs), FromMs(toMs));
                    req.BarsPeriod = new BarsPeriod { BarsPeriodType = period.BarsPeriodType, Value = period.Value };
                    req.TradingHours = ins.MasterInstrument.TradingHours;
                    req.Request(delegate(BarsRequest r, ErrorCode code, string message)
                    {
                        try
                        {
                            if (code != ErrorCode.NoError) { Send(empty); return; }
                            Bars bars = r.Bars;
                            int n = bars.Count;
                            StringBuilder sb = new StringBuilder(64 * n + 128);
                            sb.Append("{\"type\":\"more\",\"id\":").Append(id).Append(",\"reqId\":").Append(reqId).Append(",\"bars\":[");
                            for (int i = 0; i < n; i++) { if (i > 0) sb.Append(','); AppendBar(sb, bars, i, daily); }
                            sb.Append("]}");
                            Send(sb.ToString());
                        }
                        catch { Send(empty); }
                        finally { try { r.Dispose(); } catch { } }
                    });
                }
                catch { Send(empty); }
            });
        }

        private void Search(int reqId, string text)
        {
            text = (text ?? "").Trim();
            StringBuilder sb = new StringBuilder(2048);
            sb.Append("{\"type\":\"search\",\"reqId\":").Append(reqId).Append(",\"results\":[");
            int count = 0;
            try
            {
                MasterInstrument[] all = MasterInstrument.All.ToArray();
                IEnumerable<MasterInstrument> hits = all
                    .Where(m => m != null && m.Name != null && (text.Length == 0
                        ? m.InstrumentType == InstrumentType.Future
                        : m.Name.StartsWith(text.Split(' ')[0], StringComparison.OrdinalIgnoreCase) || (text.Length >= 3 && m.Description != null && m.Description.IndexOf(text, StringComparison.OrdinalIgnoreCase) >= 0)))
                    .OrderBy(m => m.InstrumentType == InstrumentType.Future ? 0 : 1)
                    .ThenBy(m => string.Equals(m.Name, text, StringComparison.OrdinalIgnoreCase) ? 0 : 1)
                    .ThenBy(m => m.Name.Length).ThenBy(m => m.Name)
                    .Take(50);
                DateTime now = DateTime.Now;
                foreach (MasterInstrument m in hits)
                {
                    string sym = m.Name;
                    if (m.InstrumentType == InstrumentType.Future)
                    {
                        try { sym = m.Name + " " + m.GetNextExpiry(now).ToString("MM-yy", Inv); } catch { continue; }
                    }
                    string ex = "";
                    try { if (m.Exchanges != null && m.Exchanges.Count > 0) ex = m.Exchanges[0].ToString(); } catch { }
                    if (count++ > 0) sb.Append(',');
                    sb.Append("{\"symbol\":").Append(Str(sym)).Append(",\"description\":").Append(Str(m.Description)).Append(",\"exchange\":").Append(Str(ex))
                      .Append(",\"type\":").Append(Str(m.InstrumentType.ToString().ToLowerInvariant())).Append(",\"tickSize\":").Append(Num(m.TickSize)).Append(",\"pointValue\":").Append(Num(m.PointValue)).Append('}');
                }
            }
            catch { }
            sb.Append("]}");
            Send(sb.ToString());
        }

        private void Quote(string symbol)
        {
            lock (quotes) { if (quotes.ContainsKey(symbol)) return; }
            T4FQuote q = new T4FQuote();
            q.Symbol = symbol; q.Client = this;
            lock (quotes) quotes[symbol] = q;
            OnNt(delegate
            {
                try
                {
                    Instrument ins = Resolve(symbol);
                    if (ins == null || closed) return;
                    q.Instrument = ins;
                    MarketData md = new MarketData(ins);
                    q.Data = md;
                    if (md.Last != null) q.Last = md.Last.Price;
                    if (md.LastClose != null) q.PrevClose = md.LastClose.Price;
                    else if (md.Settlement != null) q.PrevClose = md.Settlement.Price;
                    md.Update += q.OnData;
                    q.Dirty = !double.IsNaN(q.Last);
                }
                catch { }
            });
        }

        private void Unquote(string symbol)
        {
            T4FQuote q;
            lock (quotes) { if (!quotes.TryGetValue(symbol, out q)) return; quotes.Remove(symbol); }
            OnNt(delegate { q.Dispose(); });
        }

        public void Notice(string level, string message)
        {
            if (!tradeOn || !tradeAllowed) return;
            Send("{\"type\":\"notice\",\"level\":" + Str(level) + ",\"message\":" + Str(message) + "}");
        }

        public void SendExec(string json)
        {
            if (!tradeOn || !tradeAllowed) return;
            Send("{\"type\":\"exec\",\"e\":" + json + "}");
        }

        private void Execs(int reqId, int days)
        {
            days = Math.Max(1, Math.Min(days, 400));
            OnNt(delegate
            {
                StringBuilder sb = new StringBuilder(4096);
                sb.Append("{\"type\":\"execs\",\"reqId\":").Append(reqId).Append(",\"list\":[");
                int n = 0;
                try
                {
                    HashSet<string> seen = new HashSet<string>();
                    foreach (Account a in T4FTrade.Listed())
                    {
                        List<Execution> all = new List<Execution>();
                        try { all.AddRange(Execution.DbGet(a, DateTime.Now.AddDays(-days), DateTime.Now.AddDays(1))); } catch { }
                        try { lock (a.Executions) all.AddRange(a.Executions); } catch { }
                        foreach (Execution e in all)
                        {
                            string json = T4FTrade.ExecJson(e);
                            if (json == null || !seen.Add(a.Name + "|" + e.ExecutionId)) continue;
                            if (n++ > 0) sb.Append(',');
                            sb.Append(json);
                        }
                    }
                }
                catch { }
                sb.Append("]}");
                Send(sb.ToString());
            });
        }

        private static double D(string s) { double d; return double.TryParse(s, NumberStyles.Float, Inv, out d) ? d : 0; }

        private void Trade(string[] p)
        {
            OnNt(delegate
            {
                try
                {
                    switch (p[0])
                    {
                        case "order":
                            {
                                // order|reqId|account|symbol|side|type|qty|limit|stop|stopLoss|takeProfit
                                if (p.Length < 11) return;
                                int reqId = int.Parse(p[1], Inv);
                                string err = PlaceOrder(p);
                                Send("{\"type\":\"orderack\",\"reqId\":" + reqId + ",\"ok\":" + (err == null ? "true" : "false") + ",\"message\":" + Str(err ?? "") + "}");
                                break;
                            }
                        case "modify":
                            {
                                // modify|id|qty|limit|stop   (0 keeps the current value)
                                if (p.Length < 5) return;
                                Order o = T4FTrade.Get(int.Parse(p[1], Inv));
                                if (o == null || Order.IsTerminalState(o.OrderState)) { Notice("error", "That order is no longer working."); return; }
                                int qty = (int)D(p[2]); double limit = D(p[3]), stop = D(p[4]);
                                MasterInstrument mi = o.Instrument.MasterInstrument;
                                o.QuantityChanged = qty > 0 ? qty : o.Quantity;
                                o.LimitPriceChanged = limit > 0 ? mi.RoundToTickSize(limit) : o.LimitPrice;
                                o.StopPriceChanged = stop > 0 ? mi.RoundToTickSize(stop) : o.StopPrice;
                                o.Account.Change(new[] { o });
                                break;
                            }
                        case "cancel":
                            {
                                if (p.Length < 2) return;
                                Order o = T4FTrade.Get(int.Parse(p[1], Inv));
                                if (o == null) return;
                                T4FTrade.DropBracket(o);
                                o.Account.Cancel(new[] { o });
                                break;
                            }
                        case "flatten":
                        case "cancelall":
                            {
                                // flatten|account|symbol   cancelall|account|symbol   (symbol * = everything)
                                if (p.Length < 3) return;
                                Account a = T4FTrade.Find(p[1]);
                                if (a == null) { Notice("error", "Unknown account: " + p[1]); return; }
                                Instrument ins = p[2] == "*" ? null : Resolve(p[2]);
                                if (p[2] != "*" && ins == null) { Notice("error", "Unknown symbol: " + p[2]); return; }
                                List<Order> working = new List<Order>();
                                lock (a.Orders) foreach (Order o in a.Orders) if (!Order.IsTerminalState(o.OrderState) && (ins == null || o.Instrument == ins)) working.Add(o);
                                foreach (Order o in working) T4FTrade.DropBracket(o);
                                if (p[0] == "cancelall") { if (working.Count > 0) a.Cancel(working); return; }
                                List<Instrument> list = new List<Instrument>();
                                if (ins != null) list.Add(ins);
                                else
                                {
                                    lock (a.Positions) foreach (Position pos in a.Positions) if (pos.MarketPosition != MarketPosition.Flat && !list.Contains(pos.Instrument)) list.Add(pos.Instrument);
                                    foreach (Order o in working) if (!list.Contains(o.Instrument)) list.Add(o.Instrument);
                                }
                                if (list.Count > 0) a.Flatten(list);
                                break;
                            }
                    }
                }
                catch (Exception ex) { Notice("error", ex.Message); }
            });
        }

        /// <summary>Returns null on success, otherwise the reason the order was not sent.</summary>
        private string PlaceOrder(string[] p)
        {
            Account a = T4FTrade.Find(p[2]);
            if (a == null) return "Unknown account: " + p[2];
            if (a.ConnectionStatus != ConnectionStatus.Connected) return "Account " + a.Name + " is not connected.";
            Instrument ins = Resolve(p[3]);
            if (ins == null) return "Unknown symbol: " + p[3];
            bool buy;
            if (p[4] == "buy") buy = true; else if (p[4] == "sell") buy = false; else return "Unknown side";
            OrderType type;
            switch (p[5])
            {
                case "market": type = OrderType.Market; break;
                case "limit": type = OrderType.Limit; break;
                case "stop": type = OrderType.StopMarket; break;
                case "stoplimit": type = OrderType.StopLimit; break;
                default: return "Unknown order type";
            }
            int qty = (int)D(p[6]);
            if (qty < 1 || qty > 500) return "Quantity must be between 1 and 500.";
            MasterInstrument mi = ins.MasterInstrument;
            double limit = mi.RoundToTickSize(D(p[7])), stop = mi.RoundToTickSize(D(p[8]));
            double sl = mi.RoundToTickSize(D(p[9])), tp = mi.RoundToTickSize(D(p[10]));
            if ((type == OrderType.Limit || type == OrderType.StopLimit) && limit <= 0) return "A limit price is required.";
            if ((type == OrderType.StopMarket || type == OrderType.StopLimit) && stop <= 0) return "A stop price is required.";
            if (type == OrderType.Market || type == OrderType.StopMarket) limit = 0;
            if (type == OrderType.Market || type == OrderType.Limit) stop = 0;
            double entry = type == OrderType.Limit ? limit : stop;
            if (entry > 0)
            {
                if (sl > 0 && (buy ? sl >= entry : sl <= entry)) return "The stop loss is on the wrong side of the entry price.";
                if (tp > 0 && (buy ? tp <= entry : tp >= entry)) return "The take profit is on the wrong side of the entry price.";
            }
            if (sl > 0 && tp > 0 && (buy ? sl >= tp : sl <= tp)) return "Stop loss and take profit are the wrong way round.";
            Order o = a.CreateOrder(ins, buy ? OrderAction.Buy : OrderAction.Sell, type, OrderEntry.Manual, type == OrderType.Market ? TimeInForce.Day : TimeInForce.Gtc,
                qty, limit, stop, "", "T4F", NinjaTrader.Core.Globals.MaxDate, null);
            if (sl > 0 || tp > 0) T4FTrade.AddBracket(o, sl, tp);
            a.Submit(new[] { o });
            return null;
        }

        private int quoteTick;

        /// <summary>Called every 100 ms: sends throttled bar updates and quotes.</summary>
        public void Flush()
        {
            if (closed) return;
            T4FSub[] s;
            lock (subs) s = subs.Values.ToArray();
            foreach (T4FSub sub in s)
            {
                if (sub.Ready && !sub.Dead) sub.FlushTick();
                if (!sub.Dirty || !sub.Ready || sub.Dead || Slow) continue;
                BarsRequest r = sub.Request;
                if (r == null || r.Bars == null) continue;
                sub.Dirty = false;
                sub.LastSend = Environment.TickCount;
                try { SendBar(sub, r.Bars.BarsSeries, sub.LastIndex); } catch { }
            }
            if (++tradeTick % 5 == 0 && tradeOn)
            {
                try
                {
                    string snap = T4FTrade.Snapshot(tradeAllowed);
                    if (snap != lastTrade) { lastTrade = snap; Send(snap); }
                }
                catch { }
            }
            if (++quoteTick % 3 != 0) return;
            T4FQuote[] qs;
            lock (quotes) qs = quotes.Values.ToArray();
            foreach (T4FQuote q in qs)
            {
                if (!q.Dirty || q.Instrument == null || double.IsNaN(q.Last)) continue;
                q.Dirty = false;
                Send("{\"type\":\"quote\",\"symbol\":" + Str(q.Symbol) + ",\"last\":" + Num(q.Last) + ",\"prevClose\":" + Num(q.PrevClose) + ",\"tick\":" + Num(q.Instrument.MasterInstrument.TickSize) + "}");
            }
        }
    }
    /// <summary>Accounts, positions, working orders and attached stop loss / take profit orders.</summary>
    internal static class T4FTrade
    {
        private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
        private static readonly object sync = new object();
        private static readonly HashSet<Account> hooked = new HashSet<Account>();
        private static readonly Dictionary<Order, int> ids = new Dictionary<Order, int>();
        private static readonly Dictionary<int, Order> byId = new Dictionary<int, Order>();
        private static readonly Dictionary<Order, double[]> brackets = new Dictionary<Order, double[]>();
        private static int nextId = 1;
        public static Action<string, string> Notice;
        public static Action<string> Exec;

        private static Account[] Accounts() { lock (Account.All) return Account.All.ToArray(); }

        public static Account Find(string name)
        {
            foreach (Account a in Accounts()) if (a.Name == name) return a;
            return null;
        }

        public static Order Get(int id) { Order o; lock (sync) return byId.TryGetValue(id, out o) ? o : null; }

        private static int IdOf(Order o)
        {
            lock (sync)
            {
                int id;
                if (ids.TryGetValue(o, out id)) return id;
                id = nextId++;
                ids[o] = id; byId[id] = o;
                return id;
            }
        }

        public static void AddBracket(Order entry, double sl, double tp) { lock (sync) brackets[entry] = new[] { sl, tp }; }
        public static void DropBracket(Order entry) { lock (sync) brackets.Remove(entry); }

        private static void Hook()
        {
            foreach (Account a in Accounts())
            {
                lock (sync) { if (!hooked.Add(a)) continue; }
                a.OrderUpdate += OnOrder;
                a.ExecutionUpdate += OnExecution;
            }
        }

        public static void Unhook()
        {
            Account[] list;
            lock (sync) { list = hooked.ToArray(); hooked.Clear(); ids.Clear(); byId.Clear(); brackets.Clear(); }
            foreach (Account a in list) { try { a.OrderUpdate -= OnOrder; } catch { } try { a.ExecutionUpdate -= OnExecution; } catch { } }
        }

        /// <summary>Accounts shown to the app: connected ones plus Sim101.</summary>
        public static List<Account> Listed()
        {
            List<Account> list = new List<Account>();
            foreach (Account a in Accounts())
            {
                if (a.Name == "Backtest" || (a.ConnectionStatus != ConnectionStatus.Connected && a.Name != "Sim101")) continue;
                list.Add(a);
            }
            return list;
        }

        public static string ExecJson(Execution e)
        {
            try
            {
                if (e == null || e.IsSod || e.Instrument == null || e.Account == null || e.Quantity <= 0 || e.MarketPosition == MarketPosition.Flat) return null;
                MasterInstrument mi = e.Instrument.MasterInstrument;
                return "{\"id\":" + T4FClient.Str(e.ExecutionId) + ",\"account\":" + T4FClient.Str(e.Account.Name) + ",\"symbol\":" + T4FClient.Str(e.Instrument.FullName)
                     + ",\"t\":" + T4FClient.ToMs(e.Time, false) + ",\"side\":" + (e.MarketPosition == MarketPosition.Long ? "\"buy\"" : "\"sell\"") + ",\"qty\":" + e.Quantity
                     + ",\"price\":" + T4FClient.Num(e.Price) + ",\"comm\":" + T4FClient.Num(e.Commission) + ",\"name\":" + T4FClient.Str(e.Name)
                     + ",\"tick\":" + T4FClient.Num(mi.TickSize) + ",\"pv\":" + T4FClient.Num(mi.PointValue) + "}";
            }
            catch { return null; }
        }

        private static void OnExecution(object sender, ExecutionEventArgs e)
        {
            try
            {
                Action<string> x = Exec;
                if (x == null) return;
                string json = ExecJson(e.Execution);
                if (json != null) x(json);
            }
            catch { }
        }

        private static void Say(string level, string message) { Action<string, string> n = Notice; if (n != null) n(level, message); }

        private static void OnOrder(object sender, OrderEventArgs e)
        {
            try
            {
                Order o = e.Order;
                if (o == null) return;
                string what = (o.IsLong ? "Buy " : "Sell ") + o.Quantity + " " + o.Instrument.FullName;
                if (e.OrderState == OrderState.Rejected) Say("error", "Rejected: " + what + (string.IsNullOrEmpty(e.Comment) ? "" : " (" + e.Comment + ")"));
                else if (e.OrderState == OrderState.Filled) Say("fill", "Filled: " + what + " @ " + o.Instrument.MasterInstrument.FormatPrice(e.AverageFillPrice));
                if (!Order.IsTerminalState(e.OrderState)) return;
                double[] br = null;
                lock (sync)
                {
                    if (brackets.TryGetValue(o, out br)) brackets.Remove(o);
                    int id;
                    if (ids.TryGetValue(o, out id)) { ids.Remove(o); byId.Remove(id); }
                }
                if (br == null || e.Filled < 1) return;
                int qty = e.Filled;
                double sl = br[0], tp = br[1];
                NinjaTrader.Core.Globals.RandomDispatcher.InvokeAsync(new Action(delegate
                {
                    try
                    {
                        Account a = o.Account;
                        OrderAction exit = o.IsLong ? OrderAction.Sell : OrderAction.Buy;
                        string oco = sl > 0 && tp > 0 ? "T4F" + Guid.NewGuid().ToString("N") : "";
                        List<Order> list = new List<Order>();
                        if (sl > 0) list.Add(a.CreateOrder(o.Instrument, exit, OrderType.StopMarket, OrderEntry.Manual, TimeInForce.Gtc, qty, 0, sl, oco, "Stop loss", NinjaTrader.Core.Globals.MaxDate, null));
                        if (tp > 0) list.Add(a.CreateOrder(o.Instrument, exit, OrderType.Limit, OrderEntry.Manual, TimeInForce.Gtc, qty, tp, 0, oco, "Take profit", NinjaTrader.Core.Globals.MaxDate, null));
                        a.Submit(list);
                    }
                    catch (Exception ex) { Say("error", "Could not place the stop loss / take profit: " + ex.Message + ". The position is NOT protected."); }
                }));
            }
            catch { }
        }

        private static double Item(Account a, AccountItem item)
        {
            try { return a.Get(item, Currency.UsDollar); } catch { return 0; }
        }

        public static string Snapshot(bool withAccounts)
        {
            Hook();
            StringBuilder sb = new StringBuilder(1024);
            sb.Append("{\"type\":\"trade\",\"conns\":[");
            int n = 0;
            try
            {
                Connection[] conns;
                lock (Connection.Connections) conns = Connection.Connections.ToArray();
                foreach (Connection c in conns)
                {
                    if (n++ > 0) sb.Append(',');
                    sb.Append("{\"name\":").Append(T4FClient.Str(c.Options.Name)).Append(",\"status\":").Append(T4FClient.Str(c.Status.ToString()))
                      .Append(",\"price\":").Append(T4FClient.Str(c.PriceStatus.ToString())).Append('}');
                }
            }
            catch { }
            sb.Append("],\"accounts\":[");
            n = 0;
            if (withAccounts)
            {
                foreach (Account a in Accounts())
                {
                    bool connected = a.ConnectionStatus == ConnectionStatus.Connected;
                    if (a.Name == "Backtest" || (!connected && a.Name != "Sim101")) continue;
                    if (n++ > 0) sb.Append(',');
                    sb.Append("{\"name\":").Append(T4FClient.Str(a.Name)).Append(",\"connected\":").Append(connected ? "true" : "false")
                      .Append(",\"cash\":").Append(T4FClient.Num(Item(a, AccountItem.CashValue)))
                      .Append(",\"netliq\":").Append(T4FClient.Num(Item(a, AccountItem.NetLiquidation)))
                      .Append(",\"realized\":").Append(T4FClient.Num(Item(a, AccountItem.RealizedProfitLoss)))
                      .Append(",\"unrealized\":").Append(T4FClient.Num(Item(a, AccountItem.UnrealizedProfitLoss)))
                      .Append(",\"positions\":[");
                    Position[] ps; Order[] os;
                    lock (a.Positions) ps = a.Positions.ToArray();
                    lock (a.Orders) os = a.Orders.ToArray();
                    int k = 0;
                    foreach (Position p in ps)
                    {
                        if (p.MarketPosition == MarketPosition.Flat || p.Quantity == 0) continue;
                        double pnl = 0;
                        try { pnl = p.GetUnrealizedProfitLoss(PerformanceUnit.Currency, double.MinValue); } catch { }
                        if (k++ > 0) sb.Append(',');
                        MasterInstrument mi = p.Instrument.MasterInstrument;
                        sb.Append("{\"symbol\":").Append(T4FClient.Str(p.Instrument.FullName)).Append(",\"qty\":").Append(p.MarketPosition == MarketPosition.Long ? p.Quantity : -p.Quantity)
                          .Append(",\"avg\":").Append(T4FClient.Num(p.AveragePrice)).Append(",\"pnl\":").Append(T4FClient.Num(Math.Round(pnl, 2)))
                          .Append(",\"tick\":").Append(T4FClient.Num(mi.TickSize)).Append(",\"pv\":").Append(T4FClient.Num(mi.PointValue)).Append('}');
                    }
                    sb.Append("],\"orders\":[");
                    k = 0;
                    foreach (Order o in os)
                    {
                        if (Order.IsTerminalState(o.OrderState)) continue;
                        if (k++ > 0) sb.Append(',');
                        string type = o.OrderType == OrderType.Limit ? "limit" : o.OrderType == OrderType.StopMarket ? "stop" : o.OrderType == OrderType.StopLimit ? "stoplimit" : o.OrderType == OrderType.Market ? "market" : "other";
                        sb.Append("{\"id\":").Append(IdOf(o)).Append(",\"symbol\":").Append(T4FClient.Str(o.Instrument.FullName)).Append(",\"side\":").Append(o.IsLong ? "\"buy\"" : "\"sell\"")
                          .Append(",\"type\":\"").Append(type).Append("\",\"qty\":").Append(o.Quantity).Append(",\"filled\":").Append(o.Filled)
                          .Append(",\"limit\":").Append(T4FClient.Num(o.LimitPrice)).Append(",\"stop\":").Append(T4FClient.Num(o.StopPrice))
                          .Append(",\"state\":").Append(T4FClient.Str(o.OrderState.ToString())).Append(",\"name\":").Append(T4FClient.Str(o.Name))
                          .Append(",\"tick\":").Append(T4FClient.Num(o.Instrument.MasterInstrument.TickSize)).Append(",\"pv\":").Append(T4FClient.Num(o.Instrument.MasterInstrument.PointValue)).Append('}');
                    }
                    sb.Append("]}");
                }
            }
            sb.Append("]}");
            return sb.ToString();
        }
    }
}
