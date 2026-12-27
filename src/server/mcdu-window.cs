// Takes pictures of the windows of the simulator and opens new ones. mcdu.ts starts it and asks one question per line:
//   list          the windows besides the main window
//   shot <id>     the picture in one of them
//   look          remembers pictures of all windows, also of the main window, which has the number 0
//   find          the places where something came and went during the last four looks
//   cockpit       the main window in the last look
//   pop <x> <y>   opens the screen at this place of the main window in a window of its own
//   hide <id>     puts a window behind the simulator
// Each answer is "<word> <length>", a line feed and so many bytes.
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
        static string simulator;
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

        public static void Run(string program)
        {
            // Sizes in real pixels, also when Windows shows everything larger.
            SetThreadDpiAwarenessContext(new IntPtr(-4));
            simulator = program;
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

        // In some display modes of the simulator, Windows gives only one colour.
        static bool IsBlank(Bitmap picture)
        {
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

        // The letter is only in the third look. So the pixels count that were different there and nowhere else.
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
                    if (!Differ(rows[1], rows[2], x * 3)) continue;
                    if (Differ(rows[1], rows[0], x * 3) || Differ(rows[1], rows[3], x * 3)) continue;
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
                if (GetForegroundWindow() != main)
                {
                    Write("behind");
                    return;
                }
                // The simulator sees the mouse only when it moves.
                SetCursorPos(spot.X - 2, spot.Y);
                Thread.Sleep(50);
                SetCursorPos(spot.X, spot.Y);
                mouse_event(1, 1, 0, 0, UIntPtr.Zero);
                Thread.Sleep(300);
                if (GetAncestor(WindowFromPoint(spot), 2) != main)
                {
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

        static Bitmap Draw(IntPtr window)
        {
            var size = Measure(window);
            var picture = new Bitmap(size.Width, size.Height, PixelFormat.Format24bppRgb);
            using (var graphics = Graphics.FromImage(picture))
            {
                var target = graphics.GetHdc();
                // 1 leaves out the frame. 2 takes what the graphics card has drawn, also under other windows.
                var done = PrintWindow(window, target, 3);
                graphics.ReleaseHdc(target);
                if (!done) throw new InvalidOperationException("Windows did not draw the window.");
            }
            return picture;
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
    }
}
