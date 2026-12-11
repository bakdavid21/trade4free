// Trade4FreeBridge: serves NinjaTrader 8 market data, accounts and order entry to the trade4free charting app.
//
// Install: copy this file to  Documents\NinjaTrader 8\bin\Custom\AddOns\  and compile
// (NinjaScript Editor, F5). It listens on ws://127.0.0.1:47800/ and only accepts
// connections from this computer, unless phone access is switched on in the trade4free app.
// Phone access: the bridge then also listens on the network, hands the app's pages to the phone and
// accepts a phone only with the secret key from the pairing link. Phones are view-only unless
// trading from the phone is switched on as well. Both switches can only be changed on this computer.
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
        public const string Version = "1.8";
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
        private volatile TcpListener listener;
        private Thread acceptThread;
        private readonly object cfgLock = new object();
        /// <summary>Phones may connect (with the key).</summary>
        public volatile bool RemoteOn;
        /// <summary>Phones may place, change and cancel orders.</summary>
        public volatile bool RemoteTrade;
        /// <summary>Phones are only accepted through Tailscale (addresses 100.64.0.0/10), not from the local network.</summary>
        public volatile bool TsOnly = true;
        public volatile string Key = "";
        /// <summary>The computer's chart layout, kept in memory so a phone can copy it.</summary>
        public volatile string Layout;
        /// <summary>Copy trading. Always starts switched off.</summary>
        public readonly T4FCopier Copy = new T4FCopier(new NtCopyBroker());
        private int copyBusy, copyTick;
        private string lastCopy = "";
        private Timer flushTimer;
        private volatile bool running;
        private readonly List<T4FClient> clients = new List<T4FClient>();

        public T4FServer(int port) { this.port = port; }

        public static void Log(string msg)
        {
            try { NinjaTrader.Code.Output.Process(msg, PrintTo.OutputTab1); } catch { }
        }

        private static string CfgPath { get { return Path.Combine(NinjaTrader.Core.Globals.UserDataDir, "trade4free-bridge.cfg"); } }

        private void LoadCfg()
        {
            string copyLeader = ""; bool copyStops = true; int copyBase = 1; List<string> copyFollow = new List<string>();
            try
            {
                if (File.Exists(CfgPath))
                    foreach (string line in File.ReadAllLines(CfgPath))
                    {
                        int k = line.IndexOf('=');
                        if (k <= 0) continue;
                        string name = line.Substring(0, k).Trim(), val = line.Substring(k + 1).Trim();
                        if (name == "remote") RemoteOn = val == "1";
                        else if (name == "trade") RemoteTrade = val == "1";
                        else if (name == "scope") TsOnly = val != "all";
                        else if (name == "key") Key = val;
                        else if (name == "copyleader") copyLeader = val;
                        else if (name == "copystops") copyStops = val != "0";
                        else if (name == "copybase") int.TryParse(val, out copyBase);
                        else if (name == "copyfollow") copyFollow.Add(val);
                        else if (name == "lock")
                        {
                            int bar = val.LastIndexOf('|'); long until;
                            if (bar > 0 && long.TryParse(val.Substring(bar + 1), out until)) lock (locks) locks[val.Substring(0, bar)] = until;
                        }
                    }
            }
            catch { }
            Copy.Set(copyLeader, copyBase, copyStops, copyFollow);
            if (Key == null || Key.Length < 16) { Key = NewKey(); SaveCfg(); }
        }

        private void SaveCfg()
        {
            try { File.WriteAllLines(CfgPath, new[] { "remote=" + (RemoteOn ? "1" : "0"), "trade=" + (RemoteTrade ? "1" : "0"), "scope=" + (TsOnly ? "ts" : "all"), "key=" + Key }.Concat(Copy.CfgLines()).Concat(LockLines()).ToArray()); } catch { }
        }

        // ---- manual lockout: an account that takes no new orders from trade4free until a set time. It cannot be lifted early.
        private readonly Dictionary<string, long> locks = new Dictionary<string, long>();
        private static readonly DateTime UnixEpoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        public const int MaxLockMinutes = 7 * 24 * 60;
        public static long NowMs() { return (long)(DateTime.UtcNow - UnixEpoch).TotalMilliseconds; }

        private string[] LockLines()
        {
            long now = NowMs();
            List<string> l = new List<string>();
            lock (locks) foreach (KeyValuePair<string, long> k in locks) if (k.Value > now) l.Add("lock=" + k.Key + "|" + k.Value);
            return l.ToArray();
        }

        /// <summary>When the lockout of this account ends (Unix milliseconds), or 0 when it is not locked.</summary>
        public long LockedUntil(string account)
        {
            long until;
            lock (locks) if (!locks.TryGetValue(account ?? "", out until)) return 0;
            return until > NowMs() ? until : 0;
        }

        public static string LockText(string account, long until)
        {
            DateTime t = UnixEpoch.AddMilliseconds(until).ToLocalTime();
            return "Account " + account + " is locked out until " + t.ToString(t.Date == DateTime.Now.Date ? "HH:mm" : "ddd d MMM HH:mm", CultureInfo.InvariantCulture)
                + ". New orders are refused; you can still close positions, cancel orders and move stops and targets.";
        }

        /// <summary>Locks the account ("*" = every account) for the given minutes. A lockout can be made longer, never shorter.
        /// While copy trading runs, locking one account of the group locks the whole group. Returns the accounts that are now locked by this call.</summary>
        public List<string> Lock(string account, int minutes)
        {
            List<string> names = new List<string>();
            if (minutes < 1) return names;
            long until = NowMs() + (long)Math.Min(minutes, MaxLockMinutes) * 60000;
            try
            {
                if (account == "*") { foreach (Account a in T4FTrade.Listed()) names.Add(a.Name); }
                else { Account a = T4FTrade.Find(account); if (a != null) names.Add(a.Name); }
            }
            catch { }
            if (names.Count == 0) return names;
            if (Copy.On)
            {
                List<string> group = Copy.Members();
                if (names.Any(n => group.Contains(n))) foreach (string g in group) if (!names.Contains(g)) names.Add(g);
            }
            lock (cfgLock)
            {
                lock (locks) foreach (string n in names) { long old; if (!locks.TryGetValue(n, out old) || old < until) locks[n] = until; }
                SaveCfg();
            }
            Log("Trade4FreeBridge: locked out " + string.Join(", ", names.ToArray()) + " for " + Math.Min(minutes, MaxLockMinutes) + " minutes");
            BroadcastLocks();
            return names;
        }

        public string LocksJson()
        {
            long now = NowMs();
            StringBuilder sb = new StringBuilder(128);
            sb.Append("{\"type\":\"locks\",\"now\":").Append(now).Append(",\"max\":").Append(MaxLockMinutes).Append(",\"list\":[");
            int n = 0;
            lock (locks) foreach (KeyValuePair<string, long> k in locks)
                if (k.Value > now) { if (n++ > 0) sb.Append(','); sb.Append("{\"a\":").Append(T4FClient.Str(k.Key)).Append(",\"until\":").Append(k.Value).Append('}'); }
            return sb.Append("]}").ToString();
        }

        public void BroadcastLocks()
        {
            string json;
            try { json = LocksJson(); } catch { return; }
            T4FClient[] copy;
            lock (clients) copy = clients.ToArray();
            foreach (T4FClient c in copy) { try { c.SendView(json); } catch { } }
        }

        private static string NewKey()
        {
            const string abc = "abcdefghjkmnpqrstuvwxyz23456789";
            byte[] b = new byte[22];
            using (RandomNumberGenerator r = RandomNumberGenerator.Create()) r.GetBytes(b);
            StringBuilder sb = new StringBuilder(b.Length);
            foreach (byte x in b) sb.Append(abc[x % abc.Length]);
            return sb.ToString();
        }

        /// <summary>Listens on the network only while phone access is on.</summary>
        private void Bind()
        {
            TcpListener old = listener;
            if (old != null) { try { old.Stop(); } catch { } }
            TcpListener l = new TcpListener(RemoteOn ? IPAddress.Any : IPAddress.Loopback, port);
            l.Start();
            listener = l;
        }

        public static bool IsTailscale(IPAddress a)
        {
            if (a == null) return false;
            byte[] b = a.GetAddressBytes();
            return b.Length == 4 && b[0] == 100 && (b[1] & 0xC0) == 64;
        }

        /// <summary>remote|on, remote|off, remote|trade|on|off, remote|scope|ts|all, remote|newkey, remote|status. Only from this computer.</summary>
        public void Configure(string[] p)
        {
            lock (cfgLock)
            {
                string a = p.Length > 1 ? p[1] : "";
                bool drop = false;
                if (a == "on" || a == "off")
                {
                    bool on = a == "on";
                    if (on != RemoteOn)
                    {
                        RemoteOn = on;
                        try { Bind(); }
                        catch (Exception ex) { Log("Trade4FreeBridge: could not change phone access: " + ex.Message); RemoteOn = false; try { Bind(); } catch { } }
                        drop = true;
                        Log("Trade4FreeBridge: phone access is " + (RemoteOn ? "ON" : "off"));
                    }
                }
                else if (a == "trade" && p.Length > 2) { bool t = p[2] == "on"; if (t != RemoteTrade) { RemoteTrade = t; drop = true; Log("Trade4FreeBridge: trading from the phone is " + (t ? "ON" : "off")); } }
                else if (a == "scope" && p.Length > 2) { bool ts = p[2] != "all"; if (ts != TsOnly) { TsOnly = ts; drop = true; } }
                else if (a == "newkey") { Key = NewKey(); drop = true; }
                SaveCfg();
                if (drop) DropRemote();
            }
            BroadcastRemote();
        }

        private void DropRemote()
        {
            T4FClient[] copy;
            lock (clients) copy = clients.ToArray();
            foreach (T4FClient c in copy) if (c.Remote) { try { c.Close(); } catch { } }
        }

        public string RemoteJson()
        {
            int phones = 0;
            lock (clients) foreach (T4FClient c in clients) if (c.Remote && c.Open) phones++;
            StringBuilder sb = new StringBuilder(256);
            sb.Append("{\"type\":\"remote\",\"on\":").Append(RemoteOn ? "true" : "false").Append(",\"trade\":").Append(RemoteTrade ? "true" : "false")
              .Append(",\"tsOnly\":").Append(TsOnly ? "true" : "false").Append(",\"key\":").Append(T4FClient.Str(Key)).Append(",\"port\":").Append(port).Append(",\"phones\":").Append(phones).Append(",\"host\":");
            string host = "";
            try { host = Dns.GetHostName(); } catch { }
            sb.Append(T4FClient.Str(host)).Append(",\"ips\":[");
            int n = 0;
            try
            {
                foreach (IPAddress ip in Dns.GetHostAddresses(host))
                {
                    if (ip.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(ip)) continue;
                    string s = ip.ToString();
                    if (s.StartsWith("169.254.")) continue;
                    if (n++ > 0) sb.Append(',');
                    sb.Append(T4FClient.Str(s));
                }
            }
            catch { }
            return sb.Append("]}").ToString();
        }

        /// <summary>Tells the app on this computer about the phone access settings and how many phones are connected.</summary>
        public void BroadcastRemote()
        {
            string json;
            try { json = RemoteJson(); } catch { return; }
            T4FClient[] copy;
            lock (clients) copy = clients.ToArray();
            foreach (T4FClient c in copy) { try { if (c.LocalApp) c.Send(json); } catch { } }
        }

        /// <summary>copy|set|leader|leaderContracts|stops(1/0)|account:contracts|...   copy|on   copy|off   copy|flat.
        /// Settings and switching on only from this computer; switching off and flattening from any device that may trade.</summary>
        public void CopyCmd(string[] p, bool localApp, bool mayTrade)
        {
            string a = p.Length > 1 ? p[1] : "";
            if (a == "set" && localApp && p.Length >= 5)
            {
                List<string> fs = new List<string>();
                for (int i = 5; i < p.Length; i++) fs.Add(p[i]);
                int lead;
                if (!int.TryParse(p[3], out lead)) lead = 1;
                if (Copy.Set(p[2], lead, p[4] == "1", fs) == null) lock (cfgLock) SaveCfg();
            }
            else if (a == "on" && localApp)
            {
                string locked = Copy.Members().FirstOrDefault(m => LockedUntil(m) > 0);
                if (locked != null) Copy.Refuse("Copy trading cannot start: " + LockText(locked, LockedUntil(locked)));
                else { try { T4FTrade.Hook(); } catch { } Copy.Start(); }
            }
            else if (a == "off" && mayTrade) Copy.Stop("");
            else if (a == "flat" && mayTrade) Copy.FlattenAll();
            SendCopy(true);
        }

        public string CopyJson()
        {
            List<string> names = new List<string>();
            try { foreach (Account a in T4FTrade.Listed()) names.Add(a.Name); } catch { }
            return Copy.Json(names);
        }

        private void SendCopy(bool force)
        {
            string json;
            try { json = CopyJson(); } catch { return; }
            if (!force && json == lastCopy) return;
            lastCopy = json;
            T4FClient[] copy;
            lock (clients) copy = clients.ToArray();
            foreach (T4FClient c in copy) { try { c.SendView(json); } catch { } }
        }

        /// <summary>Runs one copier pass on NinjaTrader's dispatcher, never two at once.</summary>
        public void CopyKick()
        {
            if (!Copy.On || Interlocked.CompareExchange(ref copyBusy, 1, 0) != 0) return;
            Action run = delegate { try { Copy.Tick(); } catch { } finally { Interlocked.Exchange(ref copyBusy, 0); } };
            try { NinjaTrader.Core.Globals.RandomDispatcher.InvokeAsync(run); }
            catch { ThreadPool.QueueUserWorkItem(delegate { run(); }); }
        }

        public void Start()
        {
            LoadCfg();
            try { Bind(); }
            catch { if (!RemoteOn) throw; RemoteOn = false; Bind(); }
            running = true;
            acceptThread = new Thread(AcceptLoop);
            acceptThread.IsBackground = true;
            acceptThread.Name = "T4F accept";
            acceptThread.Start();
            flushTimer = new Timer(Flush, null, 100, 100);
            T4FTrade.Notice = Broadcast;
            T4FTrade.Exec = BroadcastExec;
            T4FTrade.Filled = CopyKick;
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
            try { Copy.Stop("NinjaTrader's add-on was reloaded or closed."); } catch { }
            T4FTrade.Notice = null;
            T4FTrade.Exec = null;
            T4FTrade.Filled = null;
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
                catch { if (!running) return; Thread.Sleep(30); } // the listener is swapped when phone access changes
            }
        }

        public void Remove(T4FClient c) { lock (clients) clients.Remove(c); }

        private void Flush(object state)
        {
            T4FClient[] copy;
            lock (clients) copy = clients.ToArray();
            foreach (T4FClient c in copy) { try { c.Flush(); } catch { } }
            CopyKick();
            if (++copyTick % 3 == 0) SendCopy(false);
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
        private volatile bool open;
        /// <summary>Connected from another device (a phone), not from this computer.</summary>
        public readonly bool Remote;
        private readonly bool viaTailscale;
        /// <summary>Handshake done and not closed.</summary>
        public bool Open { get { return open && !closed; } }
        /// <summary>The trade4free page on this computer: the only one that may change phone access.</summary>
        public bool LocalApp { get { return Open && !Remote && tradeAllowed; } }
        /// <summary>May see accounts, positions and orders.</summary>
        private bool viewAllowed;
        /// <summary>May place, change and cancel orders.</summary>
        private bool tradeAllowed;
        private volatile bool tradeOn;
        private string lastTrade;
        private int tradeTick;

        public T4FClient(T4FServer server, TcpClient tcp)
        {
            this.server = server; this.tcp = tcp;
            bool remote = true;
            try
            {
                IPAddress from = ((IPEndPoint)tcp.Client.RemoteEndPoint).Address;
                remote = !IPAddress.IsLoopback(from);
                viaTailscale = T4FServer.IsTailscale(from);
            }
            catch { }
            Remote = remote;
        }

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
            if (Remote && open) server.BroadcastRemote();
        }

        // ------------------------------------------------------------ websocket plumbing
        private void ReadLoop()
        {
            try
            {
                stream = tcp.GetStream();
                if (Remote) tcp.ReceiveTimeout = 10000;
                if (!Handshake()) { Close(); return; }
                tcp.ReceiveTimeout = 0;
                open = true;
                Thread w = new Thread(WriteLoop);
                w.IsBackground = true;
                w.Name = "T4F writer";
                w.Start();
                Send("{\"type\":\"hello\",\"app\":\"Trade4FreeBridge\",\"version\":\"" + Trade4FreeBridge.Version + "\",\"trade\":" + (viewAllowed ? "true" : "false")
                    + ",\"orders\":" + (tradeAllowed ? "true" : "false") + ",\"remote\":" + (Remote ? "true" : "false") + "}");
                if (Remote) server.BroadcastRemote(); else if (LocalApp) Send(server.RemoteJson());
                if (viewAllowed) { try { Send(server.CopyJson()); } catch { } }
                long maxLen = Remote ? 65536 : 4194304; // the computer's own app may send its chart layout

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
                    if (len > maxLen || !masked) break;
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
                        if (partial.Length > maxLen) break;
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
            string key = null, origin = null, method = "", target = "/", proto = "";
            string[] lines = sb.ToString().Split(new[] { "\r\n" }, StringSplitOptions.RemoveEmptyEntries);
            if (lines.Length > 0)
            {
                string[] rq = lines[0].Split(' ');
                if (rq.Length >= 2) { method = rq[0]; target = rq[1]; }
            }
            foreach (string line in lines)
            {
                int k = line.IndexOf(':');
                if (k <= 0) continue;
                string name = line.Substring(0, k).Trim().ToLowerInvariant(), val = line.Substring(k + 1).Trim();
                if (name == "sec-websocket-key") key = val;
                else if (name == "origin") origin = val;
                else if (name == "sec-websocket-protocol") proto = val;
            }
            bool allowed;
            if (Remote)
            {
                if (!server.RemoteOn || (server.TsOnly && !viaTailscale)) allowed = false;
                else if (key == null)
                {
                    // An ordinary page request from the phone: hand over the app that runs on this computer.
                    if (method == "GET") ProxyFile(target);
                    return false;
                }
                else
                {
                    // The pairing key travels as a sub-protocol ("t4f, k.<key>"), not in the address.
                    string given = "";
                    foreach (string part in proto.Split(',')) { string t = part.Trim(); if (t.StartsWith("k.")) given = t.Substring(2); }
                    allowed = SameText(given, server.Key);
                    if (!allowed) Thread.Sleep(500); // slows down guessing
                }
            }
            else allowed = key != null && OriginAllowed(origin);
            if (!allowed)
            {
                byte[] no = Encoding.ASCII.GetBytes("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                stream.Write(no, 0, no.Length);
                return false;
            }
            if (Remote) { viewAllowed = true; tradeAllowed = server.RemoteTrade; }
            else
            {
                Uri ou;
                tradeAllowed = !string.IsNullOrEmpty(origin) && Uri.TryCreate(origin, UriKind.Absolute, out ou) && ou.Port == Trade4FreeBridge.AppPort;
                viewAllowed = tradeAllowed;
            }
            string accept;
            using (SHA1 sha = SHA1.Create()) accept = Convert.ToBase64String(sha.ComputeHash(Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
            byte[] ok = Encoding.ASCII.GetBytes("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n"
                + (proto.IndexOf("t4f") >= 0 ? "Sec-WebSocket-Protocol: t4f\r\n" : "") + "\r\n");
            stream.Write(ok, 0, ok.Length);
            return true;
        }

        private static bool SameText(string a, string b)
        {
            if (a == null || b == null || a.Length != b.Length || b.Length == 0) return false;
            int diff = 0;
            for (int i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
            return diff == 0;
        }

        /// <summary>Relays one file of the trade4free app from the local server (127.0.0.1:5173) to the phone.</summary>
        private void ProxyFile(string target)
        {
            bool sent = false;
            try
            {
                if (target.Length > 300 || !target.StartsWith("/") || target.IndexOf("..") >= 0 || target.IndexOf('\\') >= 0) target = "/";
                using (TcpClient up = new TcpClient())
                {
                    up.Connect(IPAddress.Loopback, Trade4FreeBridge.AppPort);
                    up.ReceiveTimeout = 8000; up.SendTimeout = 8000;
                    tcp.SendTimeout = 15000;
                    NetworkStream us = up.GetStream();
                    byte[] req = Encoding.ASCII.GetBytes("GET " + target + " HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
                    us.Write(req, 0, req.Length);
                    byte[] buf = new byte[16384];
                    int r;
                    while ((r = us.Read(buf, 0, buf.Length)) > 0) { stream.Write(buf, 0, r); sent = true; }
                }
            }
            catch { }
            if (sent) return;
            try
            {
                byte[] body = Encoding.UTF8.GetBytes("trade4free is not running on the computer. Start it there with the desktop shortcut, then reload this page.");
                byte[] head = Encoding.ASCII.GetBytes("HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: " + body.Length + "\r\nConnection: close\r\n\r\n");
                stream.Write(head, 0, head.Length);
                stream.Write(body, 0, body.Length);
            }
            catch { }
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
                case "trade": tradeOn = p.Length >= 2 && p[1] == "on"; lastTrade = null; if (tradeOn && viewAllowed) Send(server.LocksJson()); break;
                case "lock":
                    {
                        // lock|account|minutes|flatten(1/0)   (account * = every account). There is no unlock.
                        if (!tradeAllowed) { Notice("error", "A lockout can only be started from a device that may trade."); break; }
                        if (p.Length < 4) break;
                        List<string> names = server.Lock(p[1], (int)D(p[2]));
                        if (names.Count == 0) { Notice("error", "No account to lock out: " + p[1]); break; }
                        Notice("info", "Locked out: " + string.Join(", ", names.ToArray()) + ".");
                        if (p[3] == "1")
                            OnNt(delegate
                            {
                                foreach (string n in names)
                                {
                                    try { Account a = T4FTrade.Find(n); if (a != null) FlattenAccount(a); }
                                    catch (Exception ex) { Notice("error", "Could not flatten " + n + ": " + ex.Message); }
                                }
                            });
                        break;
                    }
                case "execs":
                    // execs|reqId|days : fills of the last N days, for the trade journal
                    if (p.Length >= 3 && viewAllowed) Execs(int.Parse(p[1], Inv), (int)D(p[2]));
                    break;
                case "order": case "modify": case "cancel": case "flatten": case "cancelall":
                    if (!tradeAllowed) { Notice("error", Remote ? "Trading from the phone is switched off. It can be switched on in trade4free on the computer." : "Orders are only accepted from the trade4free app."); break; }
                    Trade(p);
                    break;
                case "remote": if (LocalApp) server.Configure(p); break;
                case "copy": if (viewAllowed) server.CopyCmd(p, LocalApp, tradeAllowed); break;
                case "put": if (LocalApp) server.Layout = text.Substring(Math.Min(text.Length, 4)); break;
                case "get": Send("{\"type\":\"layout\",\"data\":" + Str(server.Layout ?? "") + "}"); break;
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
            if (!tradeOn || !viewAllowed) return;
            Send("{\"type\":\"notice\",\"level\":" + Str(level) + ",\"message\":" + Str(message) + "}");
        }

        /// <summary>For devices that may see the accounts.</summary>
        public void SendView(string json) { if (Open && viewAllowed) Send(json); }

        public void SendExec(string json)
        {
            if (!tradeOn || !viewAllowed) return;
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
                                long lockedUntil = server.LockedUntil(o.Account.Name);
                                if (lockedUntil > 0 && qty > o.Quantity) { Notice("error", T4FServer.LockText(o.Account.Name, lockedUntil)); return; }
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

        private static void FlattenAccount(Account a)
        {
            List<Order> working = new List<Order>();
            lock (a.Orders) foreach (Order o in a.Orders) if (!Order.IsTerminalState(o.OrderState)) working.Add(o);
            foreach (Order o in working) T4FTrade.DropBracket(o);
            List<Instrument> list = new List<Instrument>();
            lock (a.Positions) foreach (Position pos in a.Positions) if (pos.MarketPosition != MarketPosition.Flat && !list.Contains(pos.Instrument)) list.Add(pos.Instrument);
            foreach (Order o in working) if (!list.Contains(o.Instrument)) list.Add(o.Instrument);
            if (list.Count > 0) a.Flatten(list);
        }

        /// <summary>A plain market order that only makes the open position smaller: allowed during a lockout.</summary>
        private static bool Reduces(Account a, Instrument ins, bool buy, OrderType type, int qty, double sl, double tp)
        {
            if (type != OrderType.Market || sl > 0 || tp > 0) return false;
            lock (a.Positions)
                foreach (Position pos in a.Positions)
                    if (pos.Instrument == ins && pos.MarketPosition != MarketPosition.Flat)
                        return (pos.MarketPosition == MarketPosition.Long) != buy && qty <= pos.Quantity;
            return false;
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
            long lockedUntil = server.LockedUntil(a.Name);
            if (lockedUntil > 0 && !Reduces(a, ins, buy, type, qty, sl, tp)) return T4FServer.LockText(a.Name, lockedUntil);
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
                    string snap = T4FTrade.Snapshot(viewAllowed);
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
    // ---------------------------------------------------------------- copy trading
    internal class CopyStop { public object Id; public string Symbol; public bool Sell; public int Qty; public double Price; }
    internal class CopyOrd { public bool Done; public bool Rejected; public int Filled; public int Qty; public double Price; public string Note; }

    /// <summary>What the copier needs from the broker. NinjaTrader in real use, a simulation in the tests.</summary>
    internal interface ICopyBroker
    {
        bool Connected(string account);
        /// <summary>Open positions by symbol, signed (long is positive).</summary>
        Dictionary<string, int> Positions(string account);
        /// <summary>Working stop orders.</summary>
        List<CopyStop> Stops(string account);
        object Market(string account, string symbol, int signedQty);
        object Stop(string account, string symbol, bool sell, int qty, double price);
        void Change(object order, int qty, double price);
        void Cancel(object order);
        CopyOrd State(object order);
        void FlattenAll(string account);
    }

    /// <summary>
    /// Copy trading by following the position. Every account in the group has its own number of contracts, the way a
    /// trading group is set up: with the leader on 1 and a follower on 3, the follower holds three contracts for each one
    /// the leader holds. Followers are brought in line with market orders. The leader's protective stop orders are repeated on the followers so they stay protected if this
    /// computer goes down. It always starts switched off, and it stops itself (leaving everything as it is) when an order is
    /// rejected, an account disconnects or it has to correct the same position too often.
    /// </summary>
    internal class T4FCopier
    {
        private class Mirror { public object Order; public long ChangedAt; public bool Cancelling; }
        private class Leg
        {
            public object Pending; public int Before, Sign; public long SentAt, DoneAt, HoldUntil; public bool Warned;
            public readonly Dictionary<object, Mirror> Mirrors = new Dictionary<object, Mirror>();
            public readonly Dictionary<object, double> Failed = new Dictionary<object, double>();
            public readonly List<long> Sends = new List<long>();
        }

        private readonly ICopyBroker b;
        private readonly object gate = new object();
        private readonly Dictionary<string, Leg> legs = new Dictionary<string, Leg>();
        private readonly HashSet<string> managed = new HashSet<string>();
        private readonly Dictionary<string, string> states = new Dictionary<string, string>();
        private readonly List<KeyValuePair<string, double>> followers = new List<KeyValuePair<string, double>>();
        private volatile bool on;
        private string leader = "", msg = "", level = "";
        private bool stops = true;
        /// <summary>The leader's contracts in the group; a follower's size is its own contracts divided by this.</summary>
        private int baseQty = 1;
        private int msgN;
        /// <summary>Milliseconds; replaced in the tests.</summary>
        public Func<long> Now = delegate { return DateTime.UtcNow.Ticks / 10000; };

        public T4FCopier(ICopyBroker broker) { b = broker; }
        public bool On { get { return on; } }
        /// <summary>The leader and the followers.</summary>
        public List<string> Members()
        {
            lock (gate)
            {
                List<string> l = new List<string>();
                if (leader.Length > 0) l.Add(leader);
                foreach (KeyValuePair<string, double> f in followers) l.Add(f.Key);
                return l;
            }
        }
        public void Refuse(string text) { lock (gate) Say("error", text); }

        public static int Target(int leaderQty, double ratio)
        {
            if (leaderQty == 0) return 0;
            int n = (int)Math.Round(Math.Abs(leaderQty) * ratio, MidpointRounding.AwayFromZero);
            n = Math.Max(1, Math.Min(n, 500));
            return leaderQty > 0 ? n : -n;
        }

        private void Say(string lvl, string text) { level = lvl; msg = text; msgN++; T4FServer.Log("Trade4FreeBridge copy: " + text); }

        /// <summary>Leader and its contracts, whether stops are repeated, and "account:contracts" for each follower. Refused while copying.</summary>
        public string Set(string newLeader, int newBase, bool newStops, IEnumerable<string> list)
        {
            lock (gate)
            {
                if (on) return "Stop copying before changing its settings.";
                List<KeyValuePair<string, double>> fs = new List<KeyValuePair<string, double>>();
                foreach (string item in list)
                {
                    int k = item.LastIndexOf(':');
                    if (k <= 0) continue;
                    string name = item.Substring(0, k).Trim();
                    double r;
                    if (!double.TryParse(item.Substring(k + 1), NumberStyles.Float, CultureInfo.InvariantCulture, out r)) continue;
                    r = Math.Round(r);
                    if (name.Length == 0 || name == newLeader || !(r >= 1) || fs.Any(f => f.Key == name)) continue;
                    fs.Add(new KeyValuePair<string, double>(name, Math.Min(r, 500)));
                }
                leader = newLeader ?? ""; stops = newStops; baseQty = Math.Max(1, Math.Min(newBase, 500));
                followers.Clear(); followers.AddRange(fs);
                return null;
            }
        }

        public string[] CfgLines()
        {
            lock (gate)
            {
                List<string> l = new List<string>();
                l.Add("copyleader=" + leader);
                l.Add("copybase=" + baseQty);
                l.Add("copystops=" + (stops ? "1" : "0"));
                foreach (KeyValuePair<string, double> f in followers) l.Add("copyfollow=" + f.Key + ":" + f.Value.ToString("R", CultureInfo.InvariantCulture));
                return l.ToArray();
            }
        }

        public string Start()
        {
            lock (gate)
            {
                if (on) return null;
                string err = null;
                if (leader.Length == 0) err = "Choose the leader account first.";
                else if (followers.Count == 0) err = "Choose at least one follower account.";
                else if (!b.Connected(leader)) err = "The leader account " + leader + " is not connected.";
                else foreach (KeyValuePair<string, double> f in followers) if (!b.Connected(f.Key)) { err = "The follower account " + f.Key + " is not connected."; break; }
                if (err != null) { Say("error", err); return err; }
                legs.Clear(); managed.Clear(); states.Clear();
                on = true;
                Say("info", "Copy trading is ON. Leader: " + leader + ".");
                return null;
            }
        }

        /// <summary>Stops copying. Positions and orders stay as they are.</summary>
        public void Stop(string why)
        {
            lock (gate)
            {
                if (!on) return;
                on = false;
                legs.Clear(); managed.Clear(); states.Clear();
                if (string.IsNullOrEmpty(why)) Say("info", "Copy trading is off. Positions and orders were left as they are.");
                else Say("error", "Copy trading STOPPED: " + why + " Positions and orders were left as they are, check every account.");
            }
        }

        /// <summary>Stops copying, then cancels every order and closes every position on the leader and the followers.</summary>
        public void FlattenAll()
        {
            lock (gate)
            {
                on = false;
                legs.Clear(); managed.Clear(); states.Clear();
                List<string> all = new List<string>();
                if (leader.Length > 0) all.Add(leader);
                foreach (KeyValuePair<string, double> f in followers) all.Add(f.Key);
                string failed = "";
                foreach (string a in all) { try { b.FlattenAll(a); } catch (Exception ex) { failed += " " + a + " (" + ex.Message + ")"; } }
                if (failed.Length > 0) Say("error", "Copy trading is off. Could NOT flatten:" + failed + ". Close those by hand.");
                else Say("info", "Copy trading is off. Flatten was sent to " + string.Join(", ", all.ToArray()) + ".");
            }
        }

        public string Json(IEnumerable<string> accounts)
        {
            lock (gate)
            {
                StringBuilder sb = new StringBuilder(256);
                sb.Append("{\"type\":\"copy\",\"on\":").Append(on ? "true" : "false").Append(",\"leader\":").Append(T4FClient.Str(leader))
                  .Append(",\"base\":").Append(baseQty).Append(",\"stops\":").Append(stops ? "true" : "false").Append(",\"n\":").Append(msgN).Append(",\"level\":").Append(T4FClient.Str(level))
                  .Append(",\"msg\":").Append(T4FClient.Str(msg)).Append(",\"followers\":[");
                int n = 0;
                foreach (KeyValuePair<string, double> f in followers)
                {
                    string st;
                    if (!states.TryGetValue(f.Key, out st)) st = "";
                    if (n++ > 0) sb.Append(',');
                    sb.Append("{\"name\":").Append(T4FClient.Str(f.Key)).Append(",\"qty\":").Append(T4FClient.Num(f.Value)).Append(",\"state\":").Append(T4FClient.Str(st)).Append('}');
                }
                sb.Append("],\"accounts\":[");
                n = 0;
                if (accounts != null) foreach (string a in accounts) { if (n++ > 0) sb.Append(','); sb.Append(T4FClient.Str(a)); }
                return sb.Append("]}").ToString();
            }
        }

        private static int Pos(Dictionary<string, int> d, string sym) { int v; return d.TryGetValue(sym, out v) ? v : 0; }

        /// <summary>One pass: brings every follower one step closer to the leader. Called about ten times a second and after every fill.</summary>
        public void Tick()
        {
            lock (gate)
            {
                if (!on) return;
                try
                {
                    if (!b.Connected(leader)) { Stop("the leader account " + leader + " lost its connection."); return; }
                    foreach (KeyValuePair<string, double> f in followers) if (!b.Connected(f.Key)) { Stop("the follower account " + f.Key + " lost its connection."); return; }
                    Dictionary<string, int> lp = b.Positions(leader);
                    foreach (string s in lp.Keys) managed.Add(s);
                    List<CopyStop> ls = stops ? b.Stops(leader) : new List<CopyStop>();
                    Dictionary<string, bool> idle = new Dictionary<string, bool>();
                    foreach (string s in managed) idle[s] = Pos(lp, s) == 0;
                    foreach (KeyValuePair<string, double> f in followers)
                    {
                        Dictionary<string, int> fp = b.Positions(f.Key);
                        bool ok = true;
                        foreach (string sym in managed.ToArray())
                        {
                            int l = Pos(lp, sym), p = Pos(fp, sym);
                            bool done = Step(f.Key, f.Value / baseQty, sym, l, p, ls);
                            if (!on) return;
                            if (!done) ok = false;
                            if (!done || p != 0) idle[sym] = false;
                        }
                        states[f.Key] = ok ? "ok" : "syncing";
                    }
                    foreach (KeyValuePair<string, bool> kv in idle)
                    {
                        if (!kv.Value) continue;
                        managed.Remove(kv.Key);
                        foreach (KeyValuePair<string, double> f in followers) legs.Remove(f.Key + "\n" + kv.Key);
                    }
                }
                catch (Exception ex) { Stop("unexpected error: " + ex.Message + "."); }
            }
        }

        /// <summary>True when this follower is in line with the leader on this symbol and nothing is in flight.</summary>
        private bool Step(string f, double ratio, string sym, int l, int p, List<CopyStop> ls)
        {
            long now = Now();
            string key = f + "\n" + sym;
            Leg g;
            if (!legs.TryGetValue(key, out g)) { g = new Leg(); legs[key] = g; }
            int target = Target(l, ratio);

            // 1. The leader's protective stops that should be repeated here.
            List<CopyStop> want = new List<CopyStop>();
            if (l != 0 && p != 0 && (l > 0) == (p > 0))
                foreach (CopyStop s in ls) if (s.Symbol == sym && s.Sell == (l > 0) && s.Qty > 0 && s.Price > 0) want.Add(s);

            // 2. Copies that are no longer wanted are cancelled first, and nothing else happens until they are gone.
            //    Otherwise a follower stop and a closing market order could both fill and leave the account reversed.
            bool waiting = false;
            foreach (KeyValuePair<object, Mirror> kv in g.Mirrors.ToArray())
            {
                Mirror m = kv.Value;
                CopyOrd st = b.State(m.Order);
                if (st.Done)
                {
                    g.Mirrors.Remove(kv.Key);
                    if (st.Filled > 0) g.HoldUntil = now + 2000; // the leader's own stop is about to fill too
                    else if (st.Rejected && !m.Cancelling)
                    {
                        CopyStop src = want.FirstOrDefault(w => ReferenceEquals(w.Id, kv.Key) || w.Id.Equals(kv.Key));
                        if (src != null) g.Failed[kv.Key] = src.Price;
                        Say("error", "The stop order on " + f + " (" + sym + ") was rejected" + (string.IsNullOrEmpty(st.Note) ? "" : ": " + st.Note) + ". That account is NOT protected by a stop.");
                    }
                    continue;
                }
                if (want.Any(w => w.Id.Equals(kv.Key))) continue;
                if (!m.Cancelling || now - m.ChangedAt > 3000) { b.Cancel(m.Order); m.Cancelling = true; m.ChangedAt = now; }
                waiting = true;
            }
            if (waiting) return false;

            // 3. An order that is on its way.
            if (g.Pending != null)
            {
                CopyOrd st = b.State(g.Pending);
                if (!st.Done)
                {
                    if (now - g.SentAt > 15000 && !g.Warned) { g.Warned = true; Say("error", f + " is still waiting for its " + sym + " order to fill. That account is not in line with the leader."); }
                    return false;
                }
                if (st.Rejected) { Stop("an order on " + f + " (" + sym + ") was rejected" + (string.IsNullOrEmpty(st.Note) ? "." : ": " + st.Note + ".")); return false; }
                if (g.DoneAt == 0) g.DoneAt = now;
                int expect = g.Before + g.Sign * st.Filled;
                if (p != expect && now - g.DoneAt < 3000) return false; // the position has not caught up with the fill yet
                g.Pending = null; g.DoneAt = 0; g.Warned = false;
            }

            // 4. Bring the position in line.
            int delta = target - p;
            if (delta != 0)
            {
                if (now < g.HoldUntil) return false;
                g.Sends.RemoveAll(t => now - t > 20000);
                if (g.Sends.Count >= 6) { Stop(f + " needed too many corrections on " + sym + " in a short time."); return false; }
                g.Before = p; g.SentAt = now; g.DoneAt = 0; g.Sends.Add(now);
                g.Sign = delta > 0 ? 1 : -1;
                try { g.Pending = b.Market(f, sym, delta); }
                catch (Exception ex) { g.Pending = null; Stop("could not send an order on " + f + " (" + sym + "): " + ex.Message + "."); }
                return false;
            }

            // 5. In line: repeat the leader's stops, never for more contracts than the follower holds.
            int left = Math.Abs(p);
            foreach (CopyStop s in want)
            {
                int q = Math.Min(left, Math.Max(1, (int)Math.Round(s.Qty * ratio, MidpointRounding.AwayFromZero)));
                Mirror m;
                bool have = g.Mirrors.TryGetValue(s.Id, out m);
                if (q <= 0)
                {
                    if (have && (!m.Cancelling || now - m.ChangedAt > 3000)) { b.Cancel(m.Order); m.Cancelling = true; m.ChangedAt = now; }
                    continue;
                }
                left -= q;
                if (!have)
                {
                    double bad;
                    if (g.Failed.TryGetValue(s.Id, out bad) && bad == s.Price) continue; // tried at this price already
                    try
                    {
                        m = new Mirror(); m.Order = b.Stop(f, sym, p > 0, q, s.Price); m.ChangedAt = now;
                        g.Mirrors[s.Id] = m; g.Failed.Remove(s.Id);
                    }
                    catch (Exception ex) { g.Failed[s.Id] = s.Price; Say("error", "Could not place the stop order on " + f + " (" + sym + "): " + ex.Message + ". That account is NOT protected by a stop."); }
                    continue;
                }
                if (m.Cancelling) continue;
                CopyOrd cur = b.State(m.Order);
                if ((cur.Qty != q || cur.Price != s.Price) && now - m.ChangedAt > 1500) { b.Change(m.Order, q, s.Price); m.ChangedAt = now; }
            }
            return true;
        }
    }

    /// <summary>The copier's view of NinjaTrader's accounts.</summary>
    internal class NtCopyBroker : ICopyBroker
    {
        private readonly Dictionary<string, Instrument> seen = new Dictionary<string, Instrument>();

        private Instrument Ins(string sym)
        {
            Instrument i;
            lock (seen) if (seen.TryGetValue(sym, out i)) return i;
            i = Instrument.GetInstrument(sym);
            if (i == null) throw new Exception("unknown symbol " + sym);
            return i;
        }
        private void See(Instrument i) { lock (seen) seen[i.FullName] = i; }
        private static Account Acct(string name)
        {
            Account a = T4FTrade.Find(name);
            if (a == null) throw new Exception("unknown account " + name);
            return a;
        }

        public bool Connected(string account)
        {
            Account a = T4FTrade.Find(account);
            return a != null && a.ConnectionStatus == ConnectionStatus.Connected;
        }

        public Dictionary<string, int> Positions(string account)
        {
            Account a = Acct(account);
            Dictionary<string, int> d = new Dictionary<string, int>();
            Position[] ps;
            lock (a.Positions) ps = a.Positions.ToArray();
            foreach (Position p in ps)
            {
                if (p.MarketPosition == MarketPosition.Flat || p.Quantity == 0) continue;
                See(p.Instrument);
                d[p.Instrument.FullName] = p.MarketPosition == MarketPosition.Long ? p.Quantity : -p.Quantity;
            }
            return d;
        }

        public List<CopyStop> Stops(string account)
        {
            Account a = Acct(account);
            List<CopyStop> l = new List<CopyStop>();
            Order[] os;
            lock (a.Orders) os = a.Orders.ToArray();
            foreach (Order o in os)
            {
                if (Order.IsTerminalState(o.OrderState) || (o.OrderType != OrderType.StopMarket && o.OrderType != OrderType.StopLimit)) continue;
                See(o.Instrument);
                CopyStop s = new CopyStop();
                s.Id = o; s.Symbol = o.Instrument.FullName; s.Sell = !o.IsLong; s.Qty = o.Quantity - o.Filled; s.Price = o.StopPrice;
                l.Add(s);
            }
            return l;
        }

        public object Market(string account, string symbol, int signedQty)
        {
            Account a = Acct(account);
            Order o = a.CreateOrder(Ins(symbol), signedQty > 0 ? OrderAction.Buy : OrderAction.Sell, OrderType.Market, OrderEntry.Automated, TimeInForce.Day,
                Math.Abs(signedQty), 0, 0, "", "T4F copy", NinjaTrader.Core.Globals.MaxDate, null);
            a.Submit(new[] { o });
            return o;
        }

        public object Stop(string account, string symbol, bool sell, int qty, double price)
        {
            Account a = Acct(account);
            Order o = a.CreateOrder(Ins(symbol), sell ? OrderAction.Sell : OrderAction.Buy, OrderType.StopMarket, OrderEntry.Automated, TimeInForce.Gtc,
                qty, 0, price, "", "Copy stop", NinjaTrader.Core.Globals.MaxDate, null);
            a.Submit(new[] { o });
            return o;
        }

        public void Change(object order, int qty, double price)
        {
            Order o = (Order)order;
            o.QuantityChanged = qty; o.StopPriceChanged = price; o.LimitPriceChanged = o.LimitPrice;
            o.Account.Change(new[] { o });
        }

        public void Cancel(object order) { Order o = (Order)order; o.Account.Cancel(new[] { o }); }

        public CopyOrd State(object order)
        {
            CopyOrd s = new CopyOrd();
            Order o = order as Order;
            if (o == null) return s; // being submitted
            s.Done = Order.IsTerminalState(o.OrderState); s.Rejected = o.OrderState == OrderState.Rejected;
            s.Filled = o.Filled; s.Qty = o.Quantity; s.Price = o.StopPrice; s.Note = "";
            return s;
        }

        public void FlattenAll(string account)
        {
            Account a = Acct(account);
            List<Order> working = new List<Order>();
            lock (a.Orders) foreach (Order o in a.Orders) if (!Order.IsTerminalState(o.OrderState)) working.Add(o);
            foreach (Order o in working) T4FTrade.DropBracket(o);
            List<Instrument> list = new List<Instrument>();
            lock (a.Positions) foreach (Position pos in a.Positions) if (pos.MarketPosition != MarketPosition.Flat && !list.Contains(pos.Instrument)) list.Add(pos.Instrument);
            foreach (Order o in working) if (!list.Contains(o.Instrument)) list.Add(o.Instrument);
            if (list.Count > 0) a.Flatten(list);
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
        /// <summary>Something filled on some account: the copier looks right away.</summary>
        public static Action Filled;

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

        public static void Hook()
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
            try { Action k = Filled; if (k != null) k(); } catch { }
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
