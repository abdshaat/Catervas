// The window that a person sees while Catervas is installed. The installer (installer.nsh) does the work without a
// window of its own, and this small program shows how far it is. It uses only what Windows 10 and 11 bring, and it is
// compiled by the compiler that Windows brings too (C# 5).
//
//   setup-window.exe <folder of the installer> <folder of the app> <size in KB> <number of the installer> <the app> <install or update>
//
// With the one word "awake" it shows nothing: it only keeps Linux awake while the app updates itself.
//
// It writes "shown" into the folder of the installer when its window is there, and the work begins then. A file "done"
// says that the app is in its place. This program then opens the app, waits for its window, and writes "closed" before
// it ends, so that the installer can clean up. "opened" says that it opened the app. Without that file, the installer does.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media.Animation;
using System.Windows.Shell;
using System.Windows.Threading;

static class Setup {
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window, int what, ref int value, int size);
  [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int process);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);

  static string plugins, folder, program;
  static double total;
  static Process installer;
  static Window window;
  static ProgressBar bar;
  static TextBlock text, percent;
  /// <summary>The part that is done, from 0 to 1, as it is drawn.</summary>
  static double shown = 0;
  /// <summary>What an earlier version of the app still takes. Its files go first, and only the new ones count.</summary>
  static double old = 0;
  static DateTime opened = DateTime.MinValue;
  static bool leaving = false;

  static T Find<T>(string name) where T : class { return window.FindName(name) as T; }

  [STAThread]
  static int Main(string[] given) {
    if (given.Length == 1 && given[0] == "awake") {
      KeepLinuxAwake();
      return 0;
    }
    if (given.Length < 6) return 2;
    plugins = given[0];
    folder = given[1];
    total = Math.Max(1, double.Parse(given[2], System.Globalization.CultureInfo.InvariantCulture)) * 1024;
    program = given[4];
    try { installer = Process.GetProcessById(int.Parse(given[3])); } catch (ArgumentException) { }
    using (var page = typeof(Setup).Assembly.GetManifestResourceStream("Setup.xaml")) window = (Window)XamlReader.Load(page);
    bar = Find<ProgressBar>("Bar");
    text = Find<TextBlock>("Text");
    percent = Find<TextBlock>("Percent");
    // A frame of one pixel gives the window the shadow and the round corners of Windows 11.
    WindowChrome.SetWindowChrome(window, new WindowChrome { CaptionHeight = 0, ResizeBorderThickness = new Thickness(0), GlassFrameThickness = new Thickness(0, 0, 0, 1), UseAeroCaptionButtons = false });
    window.SourceInitialized += delegate {
      int round = 2;
      try { DwmSetWindowAttribute(new WindowInteropHelper(window).Handle, 33, ref round, 4); } catch (DllNotFoundException) { }
    };
    window.MouseLeftButtonDown += delegate { try { window.DragMove(); } catch (InvalidOperationException) { } };
    Find<Button>("Minimize").Click += delegate { window.WindowState = WindowState.Minimized; };
    Find<Button>("Close").Click += delegate { window.Close(); };
    window.Closing += delegate(object sender, System.ComponentModel.CancelEventArgs asked) {
      // Alt+F4 in the middle would leave half an app without a word.
      if (!leaving && Find<StackPanel>("Failed").Visibility != Visibility.Visible) asked.Cancel = true;
    };
    if (given[5] == "update") {
      old = Size(folder);
      KeepLinuxAwake();
      Find<UIElement>("TitleInstall").Visibility = Visibility.Collapsed;
      Find<UIElement>("TitleUpdate").Visibility = Visibility.Visible;
    }
    Say("Getting ready…");
    window.Loaded += delegate {
      ((Storyboard)window.FindResource("Arrive")).Begin(window);
      if (SystemParameters.ClientAreaAnimation) ((Storyboard)window.FindResource("Live")).Begin(window);
      window.Activate();
    };
    window.ContentRendered += delegate { Mark("shown"); };
    var clock = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(120) };
    clock.Tick += delegate { Look(); };
    clock.Start();
    new Application().Run(window);
    Mark("closed");
    return 0;
  }

  static void Say(string words) { if (text.Text != words) text.Text = words; }

  static void Mark(string name) {
    try { File.WriteAllText(Path.Combine(plugins, name), ""); } catch (IOException) { } catch (UnauthorizedAccessException) { }
  }

  static double Size(string where) {
    double sum = 0;
    try {
      foreach (var file in new DirectoryInfo(where).EnumerateFiles("*", SearchOption.AllDirectories)) try { sum += file.Length; } catch (IOException) { }
    } catch (IOException) { } catch (UnauthorizedAccessException) { }
    return sum;
  }

  static void Draw(double part) {
    // It never goes back.
    shown = Math.Max(shown, Math.Min(1, part));
    bar.BeginAnimation(ProgressBar.ValueProperty, new DoubleAnimation(shown, TimeSpan.FromMilliseconds(240)));
    percent.Text = Math.Floor(shown * 100) + "%";
  }

  /// <summary>Eight times each second: how far is it?</summary>
  static void Look() {
    if (leaving || Find<StackPanel>("Failed").Visibility == Visibility.Visible) return;
    if (File.Exists(Path.Combine(plugins, "cancel"))) {
      // It came too late, and the installer went on without it.
      leaving = true;
      window.Close();
      return;
    }
    if (opened != DateTime.MinValue) {
      Draw(shown + (0.995 - shown) * 0.06);
      if (AppShows() || (DateTime.UtcNow - opened).TotalSeconds > 20) Leave();
      return;
    }
    if (File.Exists(Path.Combine(plugins, "done"))) {
      Say("Opening Catervas…");
      Draw(0.95);
      opened = DateTime.UtcNow;
      Open();
      Mark("opened");
      return;
    }
    if (installer == null || installer.HasExited) {
      Fail("Windows stopped the installation. Restart the computer, then open the installer again.");
      return;
    }
    var now = Size(folder);
    if (old > 0) {
      // The earlier version leaves first.
      if (now < old * 0.2) old = 0;
      Draw(shown + (0.08 - shown) * 0.03);
      return;
    }
    if (now < total * 0.01) { Draw(shown + (0.08 - shown) * 0.03); return; }
    Say("Copying the app to your computer…");
    // Windows makes room for a large file at once, and then nothing changes for some seconds. The line creeps on then.
    Draw(Math.Max(0.08 + 0.86 * Math.Min(1, now / total), shown + (0.94 - shown) * 0.012));
  }

  /// <summary>
  /// Catervas and its agents run in Linux while the app is replaced. Windows stops Linux 15 seconds after the last
  /// connection to it, and the old app held that connection. So this program holds one until the new app has its own.
  /// </summary>
  static void KeepLinuxAwake() {
    try {
      using (var systems = Microsoft.Win32.Registry.CurrentUser.OpenSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Lxss")) {
        if (systems == null || systems.GetValue("DefaultDistribution") == null) return;
      }
      // The Linux system that the person chose in the app, or else the main one.
      var settings = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Catervas", "settings.json");
      var chosen = File.Exists(settings) ? System.Text.RegularExpressions.Regex.Match(File.ReadAllText(settings), "\"linux\": \"([A-Za-z0-9._-]+)\"") : null;
      var wsl = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), Environment.Is64BitProcess ? "System32" : "Sysnative", "wsl.exe");
      var which = chosen != null && chosen.Success ? "--distribution " + chosen.Groups[1].Value + " " : "";
      Process.Start(new ProcessStartInfo(wsl, which + "--exec /bin/sleep 180") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.Windows) });
    } catch (Exception) {
      // The app then starts Catervas again, with the same workspaces.
    }
  }

  static void Open() {
    // This program is in front, so it can give that place to the app.
    AllowSetForegroundWindow(-1);
    try {
      // An installer that was started as administrator must not make the app one.
      var high = new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);
      if (high) Process.Start(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"), "\"" + program + "\"");
      else Process.Start(new ProcessStartInfo(program) { WorkingDirectory = folder, UseShellExecute = false });
    } catch (Exception problem) {
      Fail("Catervas is on your computer, but Windows did not open it. " + problem.Message);
    }
  }

  static bool AppShows() {
    foreach (var process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(program))) {
      using (process) try { if (process.MainWindowHandle != IntPtr.Zero && IsWindowVisible(process.MainWindowHandle)) return true; } catch (InvalidOperationException) { }
    }
    return false;
  }

  static void Leave() {
    leaving = true;
    Draw(1);
    var away = new DoubleAnimation(0, TimeSpan.FromMilliseconds(180));
    away.Completed += delegate { window.Close(); };
    window.Topmost = false;
    Find<Grid>("Everything").BeginAnimation(UIElement.OpacityProperty, away);
  }

  static void Fail(string why) {
    foreach (var each in new[] { "TitleInstall", "TitleUpdate", "Going", "Eyes" }) Find<UIElement>(each).Visibility = Visibility.Collapsed;
    foreach (var each in new[] { "TitleFailed", "Failed", "Flat" }) Find<UIElement>(each).Visibility = Visibility.Visible;
    Find<TextBlock>("Why").Text = why;
    Find<Button>("Close").Focus();
  }
}
