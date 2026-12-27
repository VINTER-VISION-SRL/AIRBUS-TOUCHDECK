// Takes pictures of the windows that the simulator shows besides its main window. mcdu.ts starts it and asks: "list" or
// "shot <id>", one question per line. Each answer is "<word> <length>", a line feed and so many bytes.
// The PowerShell of Windows compiles this file at each start, so it is C# 5 and needs nothing but Windows.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace TouchDeck
{
    public static class McduWindow
    {
        const string MainWindow = "Microsoft Flight Simulator";
        const int Smallest = 100;
        static readonly Stream Output = Console.OpenStandardOutput();

        delegate bool Visit(IntPtr window, IntPtr nothing);

        [StructLayout(LayoutKind.Sequential)]
        struct Box
        {
            public int Left, Top, Right, Bottom;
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

        public static void Run(string program)
        {
            // Sizes in real pixels, also when Windows shows everything larger.
            SetThreadDpiAwarenessContext(new IntPtr(-4));
            var questions = new StreamReader(Console.OpenStandardInput());
            string question;
            while ((question = questions.ReadLine()) != null)
            {
                try
                {
                    Answer(question, FindWindows(program));
                }
                catch (Exception error)
                {
                    Write("error", Encoding.UTF8.GetBytes(error.Message));
                }
            }
        }

        static void Answer(string question, List<IntPtr> windows)
        {
            if (question == "list")
            {
                var list = "";
                foreach (var window in windows) list += Id(window) + " " + Title(window) + "\n";
                Write("windows", Encoding.UTF8.GetBytes(list));
                return;
            }
            foreach (var window in windows)
            {
                if (question != "shot " + Id(window)) continue;
                if (IsIconic(window)) Write("minimised", new byte[0]);
                else Write("picture", Shoot(window));
                return;
            }
            Write("gone", new byte[0]);
        }

        // Looks again at each question, so that no number can lead to the main window or to another program.
        static List<IntPtr> FindWindows(string program)
        {
            var simulators = new List<int>();
            foreach (var process in Process.GetProcesses())
                if (process.ProcessName.StartsWith(program, StringComparison.OrdinalIgnoreCase))
                    simulators.Add(process.Id);
            var found = new List<IntPtr>();
            var titles = "";
            var knowsMain = false;
            EnumWindows((window, nothing) =>
            {
                int owner;
                GetWindowThreadProcessId(window, out owner);
                if (!simulators.Contains(owner) || !IsWindowVisible(window)) return true;
                var title = Title(window);
                if (title.IndexOf(MainWindow, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    knowsMain = true;
                    return true;
                }
                var size = Measure(window);
                if (!IsIconic(window) && (size.Width < Smallest || size.Height < Smallest)) return true;
                found.Add(window);
                titles += " \"" + title + "\"";
                return true;
            }, IntPtr.Zero);
            if (found.Count > 0 && !knowsMain)
                throw new InvalidOperationException("None of these windows is called " + MainWindow + ":" + titles);
            return found;
        }

        static byte[] Shoot(IntPtr window)
        {
            var size = Measure(window);
            using (var picture = new Bitmap(size.Width, size.Height, PixelFormat.Format24bppRgb))
            {
                using (var graphics = Graphics.FromImage(picture))
                {
                    var target = graphics.GetHdc();
                    // 1 leaves out the frame. 2 takes what the graphics card has drawn, also under other windows.
                    var done = PrintWindow(window, target, 3);
                    graphics.ReleaseHdc(target);
                    if (!done) throw new InvalidOperationException("Windows did not draw the window.");
                }
                using (var file = new MemoryStream())
                {
                    picture.Save(file, ImageFormat.Png);
                    return file.ToArray();
                }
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

        static void Write(string word, byte[] body)
        {
            var head = Encoding.ASCII.GetBytes(word + " " + body.Length + "\n");
            Output.Write(head, 0, head.Length);
            Output.Write(body, 0, body.Length);
        }
    }
}
