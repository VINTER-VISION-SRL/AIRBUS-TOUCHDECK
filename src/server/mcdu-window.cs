// Takes pictures of the windows of the simulator and opens new ones. mcdu.ts starts it and asks one question per line:
//   list          the windows besides the main window
//   shot <id>     the picture in one of them
//   look          remembers pictures of all windows, also of the main window, which has the number 0
//   find          the places where something came and went during the last four looks
//   cockpit       the main window in the last look
//   pop <x> <y>   opens the screen at this place of the main window in a window of its own
//   hide <id>     puts a window behind the simulator
// Each answer is "<word> <length>", a line feed and so many bytes. An answer with the word "log" is a line for the log
// and comes before the answer itself.
// The PowerShell of Windows compiles this file at each start, so it is C# 5 and needs nothing but Windows.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace TouchDeck
{
    public static class McduWindow
    {
        const string MainWindow = "Microsoft Flight Simulator";
        const string MainId = "0";
        const int Smallest = 100;
        // The longer side of a window that TouchDeck has opened. Its small letters are easy to read then.
        const double Readable = 900;
        const byte RightAlt = 0xA5;
        const byte RightAltScan = 0x38;

        static readonly Stream Output = Console.OpenStandardOutput();
        static readonly List<Dictionary<string, Bitmap>> Looks = new List<Dictionary<string, Bitmap>>();
        // The windows that need the second way to take a picture, and what the log knows about each window.
        static readonly Dictionary<IntPtr, bool> SecondWay = new Dictionary<IntPtr, bool>();
        static readonly Dictionary<IntPtr, string> Noted = new Dictionary<IntPtr, string>();
        // When the other way was tried last.
        static readonly Dictionary<IntPtr, DateTime> Tried = new Dictionary<IntPtr, DateTime>();
        static readonly TimeSpan Rest = TimeSpan.FromSeconds(5);
        static string simulator;
        static bool blind;
        static IntPtr main;

        delegate bool Visit(IntPtr window, IntPtr nothing);

        [StructLayout(LayoutKind.Sequential)]
        struct Box
        {
            public int Left, Top, Right, Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct Place
        {
            public int X, Y;
        }

        [DllImport("user32.dll")]
        static extern bool EnumWindows(Visit visit, IntPtr nothing);

        [DllImport("user32.dll")]
        static extern uint GetWindowThreadProcessId(IntPtr window, out int process);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern int GetWindowText(IntPtr window, StringBuilder text, int size);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern int GetClassName(IntPtr window, StringBuilder name, int size);

        [DllImport("user32.dll")]
        static extern bool GetClientRect(IntPtr window, out Box box);

        [DllImport("user32.dll")]
        static extern bool IsWindowVisible(IntPtr window);

        [DllImport("user32.dll")]
        static extern bool IsIconic(IntPtr window);

        [DllImport("user32.dll")]
        static extern bool PrintWindow(IntPtr window, IntPtr target, uint flags);

        [DllImport("user32.dll")]
        static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

        [DllImport("user32.dll")]
        static extern bool GetWindowRect(IntPtr window, out Box box);

        [DllImport("user32.dll")]
        static extern bool ClientToScreen(IntPtr window, ref Place place);

        [DllImport("user32.dll")]
        static extern bool ShowWindow(IntPtr window, int how);

        [DllImport("user32.dll")]
        static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);

        [DllImport("user32.dll")]
        static extern bool SetForegroundWindow(IntPtr window);

        [DllImport("user32.dll")]
        static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        static extern IntPtr WindowFromPoint(Place place);

        [DllImport("user32.dll")]
        static extern IntPtr GetAncestor(IntPtr window, uint which);

        [DllImport("user32.dll")]
        static extern bool GetCursorPos(out Place place);

        [DllImport("user32.dll")]
        static extern bool SetCursorPos(int x, int y);

        [DllImport("user32.dll")]
        static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);

        [DllImport("user32.dll")]
        static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);

        // `noPrints` is for the tests: as if PrintWindow gave only empty pictures.
        public static void Run(string program, bool noPrints)
        {
            // Sizes in real pixels, also when Windows shows everything larger.
            SetThreadDpiAwarenessContext(new IntPtr(-4));
            simulator = program;
            blind = noPrints;
            var questions = new StreamReader(Console.OpenStandardInput());
            string question;
            while ((question = questions.ReadLine()) != null)
            {
                try
                {
                    Answer(question.Split(' '), FindWindows());
                }
                catch (Exception error)
                {
                    Write("error", Encoding.UTF8.GetBytes(error.Message));
                }
            }
        }

        static void Answer(string[] question, List<IntPtr> windows)
        {
            switch (question[0])
            {
                case "list":
                    var list = "";
                    foreach (var window in windows) list += Id(window) + " " + Title(window) + "\n";
                    Write("windows", Encoding.UTF8.GetBytes(list));
                    return;
                case "look":
                    Look(windows);
                    return;
                case "find":
                    Write("places", Encoding.ASCII.GetBytes(Find()));
                    return;
                case "cockpit":
                    Write("cockpit", Cockpit());
                    return;
                case "pop":
                    Pop(Number(question[1]), Number(question[2]), windows);
                    return;
            }
            foreach (var window in windows)
            {
                if (question[1] != Id(window)) continue;
                if (question[0] == "hide") Hide(window);
                else if (IsIconic(window)) Write("minimised");
                else Write("picture", Shoot(window));
                return;
            }
            Write("gone");
        }

        // Looks again at each question, so that no number can lead to the main window or to another program.
        static List<IntPtr> FindWindows()
        {
            var simulators = new List<int>();
            foreach (var process in Process.GetProcesses())
                if (process.ProcessName.StartsWith(simulator, StringComparison.OrdinalIgnoreCase))
                    simulators.Add(process.Id);
            var found = new List<IntPtr>();
            var titles = "";
            main = IntPtr.Zero;
            EnumWindows((window, nothing) =>
            {
                int owner;
                GetWindowThreadProcessId(window, out owner);
                if (!simulators.Contains(owner) || !IsWindowVisible(window)) return true;
                var title = Title(window);
                if (title.IndexOf(MainWindow, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    if (main == IntPtr.Zero) main = window;
                    return true;
                }
                var size = Measure(window);
                if (!IsIconic(window) && (size.Width < Smallest || size.Height < Smallest)) return true;
                found.Add(window);
                titles += " \"" + title + "\"";
                return true;
            }, IntPtr.Zero);
            if (found.Count > 0 && main == IntPtr.Zero)
                throw new InvalidOperationException("None of these windows is called " + MainWindow + ":" + titles);
            return found;
        }

        static void Look(List<IntPtr> windows)
        {
            if (!Restore()) return;
            var look = new Dictionary<string, Bitmap>();
            look[MainId] = Draw(main);
            foreach (var window in windows)
                if (!IsIconic(window)) look[Id(window)] = Draw(window);
            Looks.Add(look);
            if (Looks.Count > 4)
            {
                foreach (var old in Looks[0].Values) old.Dispose();
                Looks.RemoveAt(0);
            }
            Write("looked", Encoding.ASCII.GetBytes(IsBlank(look[MainId]) ? "blank" : ""));
        }

        // Without a main window it says so and gives false.
        static bool Restore()
        {
            if (main == IntPtr.Zero)
            {
                Write("missing");
                return false;
            }
            if (IsIconic(main))
            {
                ShowWindow(main, 9);
                Thread.Sleep(1000);
            }
            return true;
        }

        // In some display modes of the simulator, Windows gives only one colour, or nothing.
        static bool IsBlank(Bitmap picture)
        {
            if (picture == null) return true;
            var first = picture.GetPixel(0, 0);
            for (var x = 0; x < 20; x++)
                for (var y = 0; y < 20; y++)
                    if (picture.GetPixel(x * picture.Width / 20, y * picture.Height / 20) != first) return false;
            return true;
        }

        // One line for each window: its number, the place, and the changed pixels there and in the whole window.
        static string Find()
        {
            var places = "";
            if (Looks.Count < 4) return places;
            foreach (var id in Looks[3].Keys)
            {
                var looks = new Bitmap[4];
                var complete = true;
                for (var i = 0; i < 4 && complete; i++)
                    complete = Looks[i].TryGetValue(id, out looks[i]) && looks[i].Size == Looks[3][id].Size;
                // A letter takes a larger part of a window that shows nothing but its screen.
                if (complete) places += id + " " + Densest(looks, id == MainId ? 96 : 24) + "\n";
            }
            return places;
        }

        // The letter is in the first and in the third look. A clock or a flashing light has another rhythm.
        static string Densest(Bitmap[] looks, int cells)
        {
            var area = new Rectangle(Point.Empty, looks[0].Size);
            var cell = Math.Max(8, area.Width / cells);
            // Of each cell: how many pixels, and the sums of their x and y.
            var counts = new long[area.Width / cell + 2, area.Height / cell + 2, 3];
            long all = 0;
            var data = new BitmapData[4];
            var rows = new byte[4][];
            for (var i = 0; i < 4; i++)
            {
                data[i] = looks[i].LockBits(area, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
                rows[i] = new byte[data[i].Stride];
            }
            for (var y = 0; y < area.Height; y++)
            {
                for (var i = 0; i < 4; i++)
                    Marshal.Copy(IntPtr.Add(data[i].Scan0, y * data[i].Stride), rows[i], 0, rows[i].Length);
                for (var x = 0; x < area.Width; x++)
                {
                    if (!Differ(rows[0], rows[1], x * 3)) continue;
                    if (Differ(rows[0], rows[2], x * 3) || Differ(rows[1], rows[3], x * 3)) continue;
                    all++;
                    counts[x / cell, y / cell, 0]++;
                    counts[x / cell, y / cell, 1] += x;
                    counts[x / cell, y / cell, 2] += y;
                }
            }
            for (var i = 0; i < 4; i++) looks[i].UnlockBits(data[i]);

            // A letter can lie on the border of two cells, so four neighbours count together.
            var best = new long[3];
            for (var x = 0; x <= area.Width / cell; x++)
            {
                for (var y = 0; y <= area.Height / cell; y++)
                {
                    var sum = new long[3];
                    for (var i = 0; i < 3; i++)
                        sum[i] = counts[x, y, i] + counts[x + 1, y, i] + counts[x, y + 1, i] + counts[x + 1, y + 1, i];
                    if (sum[0] > best[0]) best = sum;
                }
            }
            var near = Math.Max(1.0, best[0]);
            return string.Format(CultureInfo.InvariantCulture, "{0:F4} {1:F4} {2} {3}",
                best[1] / near / area.Width, best[2] / near / area.Height, best[0], all);
        }

        static bool Differ(byte[] one, byte[] two, int at)
        {
            var blue = Math.Abs(one[at] - two[at]);
            var green = Math.Abs(one[at + 1] - two[at + 1]);
            var red = Math.Abs(one[at + 2] - two[at + 2]);
            return blue + green + red > 100;
        }

        static byte[] Cockpit()
        {
            var picture = Looks[Looks.Count - 1][MainId];
            var width = Math.Min(picture.Width, 1600);
            using (var small = new Bitmap(picture, width, picture.Height * width / picture.Width))
                return Save(small, ImageFormat.Jpeg);
        }

        // The simulator opens a screen in a window of its own when somebody clicks it and holds the right Alt key.
        static void Pop(double x, double y, List<IntPtr> before)
        {
            if (!Restore()) return;
            var size = Measure(main);
            var spot = new Place { X = (int)(x * (size.Width - 1)), Y = (int)(y * (size.Height - 1)) };
            ClientToScreen(main, ref spot);
            Place old;
            GetCursorPos(out old);
            var pressed = false;
            // Windows lets a program bring another one to the front only right after a key.
            keybd_event(RightAlt, RightAltScan, 1, UIntPtr.Zero);
            try
            {
                SetForegroundWindow(main);
                Thread.Sleep(300);
                var front = GetForegroundWindow();
                if (front != main)
                {
                    Note("In front of the simulator is " + Describe(front) + ".");
                    Write("behind");
                    return;
                }
                // The simulator sees the mouse only when it moves.
                SetCursorPos(spot.X - 2, spot.Y);
                Thread.Sleep(50);
                SetCursorPos(spot.X, spot.Y);
                mouse_event(1, 1, 0, 0, UIntPtr.Zero);
                Thread.Sleep(300);
                var over = GetAncestor(WindowFromPoint(spot), 2);
                if (over != main)
                {
                    Note("Over the simulator lies " + Describe(over) + ".");
                    Write("covered");
                    return;
                }
                pressed = true;
                mouse_event(2, 0, 0, 0, UIntPtr.Zero);
                Thread.Sleep(150);
            }
            finally
            {
                if (pressed) mouse_event(4, 0, 0, 0, UIntPtr.Zero);
                Thread.Sleep(200);
                keybd_event(RightAlt, RightAltScan, 3, UIntPtr.Zero);
                SetCursorPos(old.X, old.Y);
            }
            for (var i = 0; i < 50; i++)
            {
                Thread.Sleep(100);
                foreach (var window in FindWindows())
                {
                    if (before.Contains(window)) continue;
                    Write("opened", Encoding.ASCII.GetBytes(Id(window)));
                    return;
                }
            }
            var others = "";
            foreach (var window in FindWindows()) others += " " + Describe(window);
            others += " " + Describe(main);
            Note("A click at " + spot.X + ", " + spot.Y + " opened no window. There are:" + others);
            Write("nothing");
        }

        // Behind the simulator it is in nobody's way, and Windows still has its picture. A minimised one has none.
        static void Hide(IntPtr window)
        {
            if (IsIconic(window)) ShowWindow(window, 4);
            Box outer, place;
            GetWindowRect(window, out outer);
            GetWindowRect(main, out place);
            var inner = Measure(window);
            var scale = Math.Max(1, Readable / Math.Max(inner.Width, inner.Height));
            var width = (int)(inner.Width * scale) + outer.Right - outer.Left - inner.Width;
            var height = (int)(inner.Height * scale) + outer.Bottom - outer.Top - inner.Height;
            SetWindowPos(window, new IntPtr(1), place.Left, place.Top, width, height, 0x10);
            SetForegroundWindow(main);
            Write("hidden");
        }

        static byte[] Shoot(IntPtr window)
        {
            using (var picture = Draw(window)) return Save(picture, ImageFormat.Png);
        }

        // PrintWindow leaves no trace on the monitor, but gives an empty picture of some windows that the graphics card
        // draws. Then the second way may help, and the window keeps it.
        static Bitmap Draw(IntPtr window)
        {
            bool second;
            SecondWay.TryGetValue(window, out second);
            var trouble = "";
            var picture = Take(window, second, ref trouble);
            DateTime last;
            // A display that is switched off is empty both ways. It is enough to try that now and then.
            if (picture == null
                || IsBlank(picture) && (!Tried.TryGetValue(window, out last) || DateTime.Now - last > Rest))
            {
                Tried[window] = DateTime.Now;
                var other = Take(window, !second, ref trouble);
                if (picture == null || other != null && (!IsBlank(other) || Brightness(other) > Brightness(picture)))
                {
                    if (picture != null) picture.Dispose();
                    picture = other;
                    second = !second;
                }
                else if (other != null) other.Dispose();
            }
            if (picture == null) throw new InvalidOperationException("Windows did not draw the window." + trouble);
            SecondWay[window] = second;
            var way = IsBlank(picture) ? "empty" : second ? "by Windows Graphics Capture" : "by PrintWindow";
            string noted;
            if (!Noted.TryGetValue(window, out noted) || noted != way)
            {
                Noted[window] = way;
                var light = ", brightness " + Brightness(picture) + ".";
                Note("Picture of " + Describe(window) + ": " + way + light + trouble);
            }
            return picture;
        }

        static Bitmap Take(IntPtr window, bool second, ref string trouble)
        {
            try
            {
                return second ? Capture.Draw(window) : Print(window);
            }
            catch (Exception error)
            {
                var way = second ? "Windows Graphics Capture, " + Capture.Step : "PrintWindow";
                trouble += " " + way + ": " + error.Message;
                return null;
            }
        }

        static Bitmap Print(IntPtr window)
        {
            var size = Measure(window);
            var picture = new Bitmap(size.Width, size.Height, PixelFormat.Format24bppRgb);
            if (blind) return picture;
            using (var graphics = Graphics.FromImage(picture))
            {
                var target = graphics.GetHdc();
                // 1 leaves out the frame. 2 takes what the graphics card has drawn, also under other windows.
                var done = PrintWindow(window, target, 3);
                graphics.ReleaseHdc(target);
                if (!done) throw new InvalidOperationException("no picture.");
            }
            return picture;
        }

        static int Brightness(Bitmap picture)
        {
            var sum = 0;
            for (var x = 0; x < 20; x++)
            {
                for (var y = 0; y < 20; y++)
                {
                    var colour = picture.GetPixel(x * picture.Width / 20, y * picture.Height / 20);
                    sum += colour.R + colour.G + colour.B;
                }
            }
            return sum / 1200;
        }

        static string Describe(IntPtr window)
        {
            int owner;
            GetWindowThreadProcessId(window, out owner);
            var program = "";
            foreach (var process in Process.GetProcesses())
                if (process.Id == owner) program = process.ProcessName;
            var kind = new StringBuilder(200);
            GetClassName(window, kind, kind.Capacity);
            var size = Measure(window);
            var text = program + " " + Id(window) + " (" + kind + ", " + size.Width + " x " + size.Height;
            // The titles of other programs are private.
            var own = program.StartsWith(simulator, StringComparison.OrdinalIgnoreCase);
            return text + (own ? ", \"" + Title(window) + "\")" : ")");
        }

        static byte[] Save(Image picture, ImageFormat format)
        {
            using (var file = new MemoryStream())
            {
                picture.Save(file, format);
                return file.ToArray();
            }
        }

        static string Id(IntPtr window)
        {
            return unchecked((uint)window.ToInt64()).ToString();
        }

        static string Title(IntPtr window)
        {
            var text = new StringBuilder(200);
            GetWindowText(window, text, text.Capacity);
            return text.Replace('\r', ' ').Replace('\n', ' ').ToString();
        }

        static Size Measure(IntPtr window)
        {
            Box box;
            GetClientRect(window, out box);
            return new Size(box.Right, box.Bottom);
        }

        static double Number(string text)
        {
            return double.Parse(text, CultureInfo.InvariantCulture);
        }

        static void Note(string text)
        {
            Write("log", Encoding.UTF8.GetBytes(text));
        }

        static void Write(string word)
        {
            Write(word, new byte[0]);
        }

        static void Write(string word, byte[] body)
        {
            var head = Encoding.ASCII.GetBytes(word + " " + body.Length + "\n");
            Output.Write(head, 0, head.Length);
            Output.Write(body, 0, body.Length);
        }

        // The second way, Windows Graphics Capture: the picture that the graphics card has for the desktop. No assembly of
        // Windows PowerShell knows it, so each method is called by its number in the table of its object.
        static class Capture
        {
            const int Bgra = 87;
            const int WaitMs = 1000;

            // What it did last, for the log.
            public static string Step = "";
            static IntPtr card, context, device;
            // Everything that has to be released after a picture.
            static readonly List<IntPtr> Used = new List<IntPtr>();

            [StructLayout(LayoutKind.Sequential)]
            struct Extent
            {
                public int Width, Height;
            }

            [StructLayout(LayoutKind.Sequential)]
            struct Texture
            {
                public int Width, Height, Levels, Layers, Format, Samples, Quality, Usage, Binding, Access, Other;
            }

            [StructLayout(LayoutKind.Sequential)]
            struct Memory
            {
                public IntPtr Start;
                public int Row, Depth;
            }

            delegate int Act(IntPtr it);
            delegate int Set(IntPtr it, byte value);
            delegate int Get(IntPtr it, out IntPtr result);
            delegate int GetExtent(IntPtr it, out Extent extent);
            delegate int GetAs(IntPtr it, ref Guid kind, out IntPtr result);
            delegate int GetItem(IntPtr it, IntPtr window, ref Guid kind, out IntPtr item);
            delegate int GetPool(IntPtr it, IntPtr card, int format, int pictures, Extent extent, out IntPtr pool);
            delegate int GetSession(IntPtr it, IntPtr item, out IntPtr session);
            delegate void GetTexture(IntPtr it, out Texture texture);
            delegate int NewTexture(IntPtr it, ref Texture texture, IntPtr content, out IntPtr result);
            delegate void CopyTexture(IntPtr it, IntPtr target, IntPtr source);
            delegate int Map(IntPtr it, IntPtr texture, int part, int how, int flags, out Memory memory);
            delegate void Unmap(IntPtr it, IntPtr texture, int part);

            [DllImport("combase.dll")]
            static extern int RoInitialize(int how);

            [DllImport("combase.dll")]
            static extern int RoGetActivationFactory(
                [MarshalAs(UnmanagedType.HString)] string name, ref Guid kind, out IntPtr factory);

            [DllImport("d3d11.dll")]
            static extern int D3D11CreateDevice(IntPtr adapter, int driver, IntPtr software, int flags, IntPtr levels,
                int count, int version, out IntPtr card, IntPtr level, out IntPtr context);

            [DllImport("d3d11.dll")]
            static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr card, out IntPtr device);

            [DllImport("dwmapi.dll")]
            static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out Box box, int size);

            public static Bitmap Draw(IntPtr window)
            {
                // The youngest one is closed first.
                var open = new List<IntPtr>();
                try
                {
                    if (device == IntPtr.Zero) Begin();

                    Step = "window";
                    var items = Factory("GraphicsCaptureItem", "3628E81B-3CAC-4C60-B7F4-23CE0E0C3356");
                    var kind = new Guid("79C3F95B-31F7-4EC2-A464-632EF5D30760");
                    IntPtr item;
                    Use(Method<GetItem>(items, 3)(items, window, ref kind, out item), item);
                    Extent extent;
                    Check(Method<GetExtent>(item, 7)(item, out extent));

                    Step = "session";
                    var pools = Factory("Direct3D11CaptureFramePool", "589B103F-6BBC-5DF5-A991-02E28B3B66D5");
                    IntPtr pool, session;
                    Use(Method<GetPool>(pools, 6)(pools, device, Bgra, 1, extent, out pool), pool);
                    open.Insert(0, pool);
                    Use(Method<GetSession>(pool, 10)(pool, item, out session), session);
                    open.Insert(0, session);
                    // Without the mouse, and without a coloured frame on the monitor. An old Windows does not know that.
                    const string Mouse = "2C39AE40-7D2E-5044-804E-8B6799D4CF9E";
                    const string Frame = "F2CDD966-22AE-5EA1-9596-3A289344C3BE";
                    foreach (var wish in new[] { Mouse, Frame })
                    {
                        kind = new Guid(wish);
                        IntPtr options;
                        if (Marshal.QueryInterface(session, ref kind, out options) < 0) continue;
                        Used.Add(options);
                        Method<Set>(options, 7)(options, 0);
                    }
                    Check(Method<Act>(session, 6)(session));

                    Step = "picture";
                    var frame = IntPtr.Zero;
                    for (var end = Environment.TickCount + WaitMs; frame == IntPtr.Zero; Thread.Sleep(5))
                    {
                        Check(Method<Get>(pool, 7)(pool, out frame));
                        if (Environment.TickCount - end > 0) break;
                    }
                    if (frame == IntPtr.Zero) throw new InvalidOperationException("no picture.");
                    Used.Add(frame);
                    open.Insert(0, frame);
                    IntPtr surface;
                    Use(Method<Get>(frame, 6)(frame, out surface), surface);

                    Step = "copy";
                    return Copy(window, surface);
                }
                finally
                {
                    foreach (var it in open)
                    {
                        var closable = As(it, "30D5A829-7FA4-4026-83BB-D75BAE4EA99E");
                        Method<Act>(closable, 6)(closable);
                    }
                    for (var i = Used.Count - 1; i >= 0; i--) Marshal.Release(Used[i]);
                    Used.Clear();
                }
            }

            // The graphics card, or the processor when there is none.
            static void Begin()
            {
                Step = "graphics card";
                RoInitialize(1);
                var none = IntPtr.Zero;
                if (D3D11CreateDevice(none, 1, none, 0x20, none, 0, 7, out card, none, out context) < 0)
                    Check(D3D11CreateDevice(none, 5, none, 0x20, none, 0, 7, out card, none, out context));
                IntPtr inner;
                var it = As(card, "54EC77FA-1377-44E6-8C32-88FD5F44C84C");
                Use(CreateDirect3D11DeviceFromDXGIDevice(it, out inner), inner);
                var found = As(inner, "A37624AB-8D5F-4650-9D3E-9EAE3D9BC670");
                Marshal.AddRef(found);
                device = found;
            }

            // The picture has the frame of the window, too. Only the part inside it is wanted.
            static Bitmap Copy(IntPtr window, IntPtr surface)
            {
                var access = As(surface, "A9B3D012-3DF2-4EE3-B8D1-8695F457D3C1");
                var kind = new Guid("6F15AAF2-D208-4E89-9AB4-489535D34F9C");
                IntPtr texture, copy;
                Use(Method<GetAs>(access, 3)(access, ref kind, out texture), texture);
                Texture look;
                Method<GetTexture>(texture, 10)(texture, out look);
                // The processor can read only a copy that is made for it.
                look.Usage = 3;
                look.Binding = 0;
                look.Access = 0x20000;
                look.Other = 0;
                Use(Method<NewTexture>(card, 5)(card, ref look, IntPtr.Zero, out copy), copy);
                Method<CopyTexture>(context, 47)(context, copy, texture);
                Memory memory;
                Check(Method<Map>(context, 14)(context, copy, 0, 1, 0, out memory));
                try
                {
                    Box outer;
                    Check(DwmGetWindowAttribute(window, 9, out outer, 16));
                    var corner = new Place();
                    ClientToScreen(window, ref corner);
                    var part = new Rectangle(new Point(corner.X - outer.Left, corner.Y - outer.Top), Measure(window));
                    part.Intersect(new Rectangle(0, 0, look.Width, look.Height));
                    var picture = new Bitmap(part.Width, part.Height, PixelFormat.Format24bppRgb);
                    var format = PixelFormat.Format32bppRgb;
                    using (var all = new Bitmap(look.Width, look.Height, memory.Row, format, memory.Start))
                    using (var graphics = Graphics.FromImage(picture))
                        graphics.DrawImage(all, new Rectangle(Point.Empty, part.Size), part, GraphicsUnit.Pixel);
                    return picture;
                }
                finally
                {
                    Method<Unmap>(context, 15)(context, copy, 0);
                }
            }

            static IntPtr Factory(string name, string kind)
            {
                var id = new Guid(kind);
                IntPtr factory;
                return Use(RoGetActivationFactory("Windows.Graphics.Capture." + name, ref id, out factory), factory);
            }

            static IntPtr As(IntPtr it, string kind)
            {
                var id = new Guid(kind);
                IntPtr other;
                return Use(Marshal.QueryInterface(it, ref id, out other), other);
            }

            static IntPtr Use(int result, IntPtr it)
            {
                Check(result);
                Used.Add(it);
                return it;
            }

            static void Check(int result)
            {
                if (result < 0) Marshal.ThrowExceptionForHR(result);
            }

            static T Method<T>(IntPtr it, int number)
            {
                var table = Marshal.ReadIntPtr(it);
                return Marshal.GetDelegateForFunctionPointer<T>(Marshal.ReadIntPtr(table, number * IntPtr.Size));
            }
        }
    }
}
