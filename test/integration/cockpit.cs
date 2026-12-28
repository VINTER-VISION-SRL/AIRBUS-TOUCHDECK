// Plays the simulator for the tests on Windows: a cockpit as large as the monitor, with the screens of two MCDUs. A click
// on a screen with the right Alt key opens a window that shows only this screen. It reads one order per line and answers
// each one with what has happened so far, as JSON:
//   mcdu1 <text>   puts this text into the scratchpad of MCDU 1
//   pop mcdu1      opens the window of MCDU 1, as if the user had done it by hand
//   shut           closes all these windows
//   state          does nothing else
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class Cockpit
{
    const int LeftButton = 1;
    const int RightAlt = 0xA5;

    static readonly string[] Names = { "mcdu1", "mcdu2" };
    static readonly string[] Texts = { "", "" };
    static readonly List<string> Clicks = new List<string>();
    static readonly List<Window> Windows = new List<Window>();
    static Window main;

    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    static extern short GetAsyncKeyState(int key);

    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    static extern IntPtr GetWindow(IntPtr window, uint which);

    [STAThread]
    static void Main()
    {
        SetProcessDPIAware();
        // Without this, an error would wait for a click on a button.
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        main = new Window(-1);
        main.Shown += (sender, e) => new Thread(Listen) { IsBackground = true }.Start();
        // Something always moves in a cockpit.
        var clock = new System.Windows.Forms.Timer { Interval = 200 };
        clock.Tick += (sender, e) => main.Invalidate(new Rectangle(0, 0, 200, 40));
        clock.Start();
        Application.Run(main);
    }

    static void Listen()
    {
        string order;
        while ((order = Console.ReadLine()) != null)
        {
            var words = (order + " ").Split(new[] { ' ' }, 2);
            main.Invoke((Action)(() => Obey(words[0], words[1].Trim())));
        }
        // The test has ended.
        Environment.Exit(0);
    }

    static void Obey(string order, string text)
    {
        if (order == "pop") Open(Array.IndexOf(Names, text));
        if (order == "shut")
        {
            foreach (var window in Windows) window.Close();
            Windows.Clear();
        }
        var screen = Array.IndexOf(Names, order);
        if (screen >= 0) Texts[screen] = text;
        main.Refresh();
        foreach (var window in Windows) window.Refresh();
        Console.WriteLine(new JavaScriptSerializer().Serialize(new
        {
            texts = Texts,
            clicks = Clicks,
            front = GetForegroundWindow() == main.Handle,
            alt = GetAsyncKeyState(RightAlt) < 0,
            button = GetAsyncKeyState(LeftButton) < 0,
            pointer = Cursor.Position.X + "," + Cursor.Position.Y,
            cockpit = main.Width + "x" + main.Height,
            windows = Windows.Select(window => new
            {
                id = unchecked((uint)window.Handle.ToInt64()).ToString(),
                screen = Names[window.Only],
                width = window.ClientSize.Width,
                height = window.ClientSize.Height,
                behind = IsBehind(window.Handle),
                minimised = window.WindowState == FormWindowState.Minimized
            })
        }));
    }

    static void Open(int screen)
    {
        var window = new Window(screen);
        Windows.Add(window);
        window.Show();
    }

    static bool IsBehind(IntPtr window)
    {
        var next = main.Handle;
        while (next != IntPtr.Zero && next != window) next = GetWindow(next, 2);
        return next == window;
    }

    sealed class Window : Form
    {
        // The screen that the window shows alone, or -1 for the cockpit.
        public readonly int Only;

        public Window(int only)
        {
            Only = only;
            DoubleBuffered = true;
            BackColor = Color.SlateGray;
            StartPosition = FormStartPosition.Manual;
            if (only >= 0)
            {
                Location = new Point(60, 60);
                ClientSize = new Size(320, 240);
                return;
            }
            Text = "Microsoft Flight Simulator 2024 - 1.0.0.0";
            FormBorderStyle = FormBorderStyle.None;
            Bounds = Screen.PrimaryScreen.Bounds;
        }

        Rectangle Place(int screen)
        {
            if (Only >= 0) return Only == screen ? ClientRectangle : Rectangle.Empty;
            return new Rectangle((screen == 0 ? 4 : 11) * Width / 20, 6 * Height / 10, Width / 4, 3 * Height / 10);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            if (Only < 0) e.Graphics.DrawString(DateTime.Now.ToString("HH:mm:ss"), Font, Brushes.White, 9, 9);
            for (var screen = 0; screen < Names.Length; screen++)
            {
                var place = Place(screen);
                if (place.IsEmpty) continue;
                var line = place.Height / 14f;
                using (var back = new SolidBrush(screen == 0 ? Color.FromArgb(0, 0, 90) : Color.FromArgb(90, 0, 0)))
                    e.Graphics.FillRectangle(back, place);
                using (var font = new Font("Consolas", line * 0.8f, GraphicsUnit.Pixel))
                {
                    e.Graphics.DrawString("INIT", font, Brushes.White, place.Left + 5 * line, place.Top);
                    e.Graphics.DrawString("TEST/TEST", font, Brushes.Orange, place.Left, place.Top + 6 * line);
                    e.Graphics.DrawString(Texts[screen], font, Brushes.White, place.Left, place.Top + 13 * line);
                }
            }
        }

        protected override void OnMouseClick(MouseEventArgs e)
        {
            base.OnMouseClick(e);
            var screen = Place(0).Contains(e.Location) ? 0 : Place(1).Contains(e.Location) ? 1 : -1;
            var alt = GetAsyncKeyState(RightAlt) < 0;
            Clicks.Add((screen < 0 ? "nothing" : Names[screen]) + (alt ? " with Alt" : "") + (Only < 0 ? "" : " in a window"));
            if (Only < 0 && screen >= 0 && alt) Open(screen);
        }

        // The Alt key would open the menu of the window, and nothing goes on until the menu is closed.
        protected override void WndProc(ref Message message)
        {
            if (message.Msg == 0x112 && (message.WParam.ToInt64() & 0xFFF0) == 0xF100) return;
            base.WndProc(ref message);
        }
    }
}
