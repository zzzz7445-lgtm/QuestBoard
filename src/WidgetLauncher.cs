using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;

class WidgetForm : Form
{
    const int TITLE_H = 34;
    const int GRIP = 6;
    const int HTCAPTION = 2;
    const int WM_HOTKEY = 0x0312;
    const int HK_ID = 99;

    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hWnd, int id, uint mod, uint vk);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hWnd, int id);
    [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtra);

    WebView2 webView;
    Panel titleBar;
    Process server;
    NotifyIcon tray;
    bool pinned = true;
    Button pinBtn;

    public WidgetForm()
    {
        this.FormBorderStyle = FormBorderStyle.None;
        this.StartPosition = FormStartPosition.Manual;
        var scr = Screen.PrimaryScreen.WorkingArea;
        this.Size = new Size(400, 720);
        this.Location = new Point(scr.Right - 416, scr.Top + 16);
        this.TopMost = true;
        this.ShowInTaskbar = false;
        this.Text = "Quest Board";
        var icoPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "QuestBoard.ico");
        if (File.Exists(icoPath)) this.Icon = new Icon(icoPath);
        this.MinimumSize = new Size(320, 400);
        this.DoubleBuffered = true;

        // 둥근 모서리
        this.Region = MakeRoundRegion(this.Width, this.Height, 14);
        this.Resize += (s, e) => this.Region = MakeRoundRegion(this.Width, this.Height, 14);

        // ── 네이티브 타이틀 바 ──
        titleBar = new Panel();
        titleBar.Dock = DockStyle.Top;
        titleBar.Height = TITLE_H;
        titleBar.BackColor = Color.FromArgb(108, 196, 161);
        titleBar.Cursor = Cursors.SizeAll;
        titleBar.MouseDown += TitleBar_MouseDown;
        // 더블클릭은 WndProc WM_NCLBUTTONDBLCLK에서 처리
        titleBar.Paint += TitleBar_Paint;

        // 버튼들: 우→좌: X(0) 최대화(1) 최소화(2) 새로고침(3) 설정(4) 눈(5) 압정(6)
        MakeTitleBtn("X", 0, (s, e) => { CloseSubWindow(); this.Hide(); });
        MakeMaxBtn(1);
        MakeTitleBtn("\u2014", 2, (s, e) => { CloseSubWindow(); this.Hide(); });
        MakeTitleBtn("\u21BB", 3, (s, e) => {
            if (webView.CoreWebView2 != null) webView.CoreWebView2.Reload();
            UnregisterHotKey(this.Handle, HK_ID);
            RegisterConfiguredHotkey();
        });
        MakeGearBtn(4, (s, e) => {
            OpenSubWindow("http://localhost:3456/settings.html", "Quest Board - Settings", 520, 620);
        });
        MakeEyeBtn(5);
        pinBtn = MakePinBtn(6);
        pinBtn.Click += (s, e) => {
            pinned = !pinned;
            this.TopMost = pinned;
            if (subForm != null && subForm.Visible) subForm.TopMost = pinned;
            pinBtn.Invalidate();
        };

        // ── WebView2 ──
        webView = new WebView2();
        webView.Dock = DockStyle.Fill;

        this.Opacity = 1.0;

        this.Controls.Add(webView);
        this.Controls.Add(titleBar);

        StartServer();

        // 단축키 등록 (config에서 읽기)
        RegisterConfiguredHotkey();

        this.Load += async (s, e) => {
            var env = await Microsoft.Web.WebView2.Core.CoreWebView2Environment.CreateAsync(
                null, Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "webview2_data"), null);
            await webView.EnsureCoreWebView2Async(env);
            webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            webView.Source = new Uri("http://localhost:3456?widget=1");

            webView.CoreWebView2.WebMessageReceived += (s2, e2) => {
                string msg = e2.WebMessageAsJson.Trim('"');
                if (msg == "open:routine") {
                    OpenSubWindow("http://localhost:3456/routine.html", "Quest Board", 480, 640);
                }
                else if (msg.StartsWith("open:list")) {
                    string filter = msg.Length > 9 ? msg.Substring(10) : "";
                    string url = "http://localhost:3456/list.html" + (filter.Length > 0 ? "#" + filter : "");
                    // date: 형식도 지원
                    OpenSubWindow(url, "Quest Board", 480, 640);
                }
            };
        };

        SetupTray();
    }

    void DrawBtnBg(Graphics g, int w, int h)
    {
        var r = new Rectangle(4, 5, w - 8, h - 10);
        var path = new GraphicsPath();
        int rad = 6;
        path.AddArc(r.X, r.Y, rad, rad, 180, 90);
        path.AddArc(r.Right - rad, r.Y, rad, rad, 270, 90);
        path.AddArc(r.Right - rad, r.Bottom - rad, rad, rad, 0, 90);
        path.AddArc(r.X, r.Bottom - rad, rad, rad, 90, 90);
        path.CloseFigure();
        g.FillPath(new SolidBrush(Color.FromArgb(35, 255, 255, 255)), path);
        g.DrawPath(new Pen(Color.FromArgb(60, 255, 255, 255), 0.8f), path);
    }

    Button MakeTitleBtn(string text, int index, EventHandler click)
    {
        var btn = new Button();
        btn.FlatStyle = FlatStyle.Flat;
        btn.FlatAppearance.BorderSize = 0;
        btn.FlatAppearance.MouseOverBackColor = Color.Transparent;
        btn.BackColor = Color.Transparent;
        btn.ForeColor = Color.White;
        btn.Font = new Font("Segoe UI Symbol", 9f, FontStyle.Bold);
        btn.Text = "";
        btn.Size = new Size(34, TITLE_H);
        string btnText = text;
        btn.Paint += (s, e) => {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            DrawBtnBg(g, btn.Width, btn.Height);
            var f = new Font("Segoe UI Symbol", 9f, FontStyle.Bold);
            var sz = g.MeasureString(btnText, f);
            g.DrawString(btnText, f, Brushes.White, (btn.Width - sz.Width)/2, (btn.Height - sz.Height)/2);
        };
        btn.Anchor = AnchorStyles.Top | AnchorStyles.Right;
        btn.Location = new Point(this.Width - 36 - (index * 34), 0);
        btn.Cursor = Cursors.Hand;
        btn.Click += click;
        titleBar.Controls.Add(btn);

        // 리사이즈 시 위치 조정
        this.Resize += (s, e) => btn.Location = new Point(this.Width - 36 - (index * 34), 0);
        return btn;
    }

    Panel opacityPanel;
    bool opacityVisible = false;

    // 최대화
    bool maximized = false;
    Rectangle savedBounds;
    Button maxBtn;

    void MakeMaxBtn(int index)
    {
        maxBtn = new Button();
        maxBtn.FlatStyle = FlatStyle.Flat;
        maxBtn.FlatAppearance.BorderSize = 0;
        maxBtn.FlatAppearance.MouseOverBackColor = Color.FromArgb(90, 180, 140);
        maxBtn.BackColor = Color.Transparent;
        maxBtn.Size = new Size(34, TITLE_H);
        maxBtn.Anchor = AnchorStyles.Top | AnchorStyles.Right;
        maxBtn.Location = new Point(this.Width - 36 - (index * 34), 0);
        maxBtn.Cursor = Cursors.Hand;
        this.Resize += (s, e) => { if (!maximized) maxBtn.Location = new Point(this.Width - 36 - (index * 34), 0); };
        maxBtn.Text = "";
        maxBtn.Click += (s, e) => ToggleMaximize();
        maxBtn.Paint += (s, e) => {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            DrawBtnBg(g, maxBtn.Width, maxBtn.Height);
            float cx = maxBtn.Width / 2f, cy = maxBtn.Height / 2f;
            using (var pen = new Pen(Color.White, 1.3f))
            {
                if (!maximized) {
                    // 최대화 아이콘: □
                    g.DrawRectangle(pen, cx - 5, cy - 5, 10, 10);
                } else {
                    // 복원 아이콘: ⧉ (겹친 사각형)
                    g.DrawRectangle(pen, cx - 3, cy - 6, 9, 9);
                    g.DrawRectangle(pen, cx - 6, cy - 3, 9, 9);
                }
            }
        };
        titleBar.Controls.Add(maxBtn);
    }

    void ToggleMaximize()
    {
        try {
            var scr = Screen.FromControl(this).WorkingArea;
            if (!maximized) {
                savedBounds = this.Bounds;
                maximized = true;

                int halfW = scr.Width / 2;
                this.Bounds = new Rectangle(scr.Left, scr.Top, halfW, scr.Height);
                this.Region = MakeRoundRegion(halfW, scr.Height, 1);

                webView.ZoomFactor = 1.4;

                // 사이드뷰도 확장
                if (subForm == null) InitSubWindow();
                if (subReady && subWv != null) {
                    subForm.Bounds = new Rectangle(scr.Left + halfW, scr.Top, halfW, scr.Height);
                    subForm.Region = MakeRoundRegion(halfW, scr.Height, 1);
                    subForm.Visible = true;
                    subForm.TopMost = pinned;
                    subWv.ZoomFactor = 1.3;
                }
            } else {
                maximized = false;
                var curScr2 = Screen.FromControl(this).WorkingArea;
                int rx = savedBounds.X;
                if (rx < curScr2.Left) rx = curScr2.Left;
                if (rx + savedBounds.Width > curScr2.Right) rx = curScr2.Right - savedBounds.Width;
                this.Bounds = new Rectangle(rx, savedBounds.Y, savedBounds.Width, savedBounds.Height);
                this.Region = MakeRoundRegion(savedBounds.Width, savedBounds.Height, 14);

                webView.ZoomFactor = 1.0;

                if (subForm != null && subForm.Visible) {
                    subForm.Height = savedBounds.Height;
                    subForm.Width = savedBounds.Width;
                    subForm.Location = new Point(savedBounds.Right, savedBounds.Top);
                    subForm.Region = MakeRoundRegion(savedBounds.Width, savedBounds.Height, 14);
                    subWv.ZoomFactor = 1.0;
                }
            }
            maxBtn.Invalidate();
        } catch {}
    }

    void MakeEyeBtn(int index)
    {
        var btn = new Button();
        btn.FlatStyle = FlatStyle.Flat;
        btn.FlatAppearance.BorderSize = 0;
        btn.FlatAppearance.MouseOverBackColor = Color.FromArgb(90, 180, 140);
        btn.BackColor = Color.Transparent;
        btn.Size = new Size(34, TITLE_H);
        btn.Anchor = AnchorStyles.Top | AnchorStyles.Right;
        btn.Location = new Point(this.Width - 36 - (index * 34), 0);
        btn.Cursor = Cursors.Hand;
        this.Resize += (s, e) => btn.Location = new Point(this.Width - 36 - (index * 34), 0);

        // 슬라이더 패널 (타이틀바 아래에 숨겨놓음)
        opacityPanel = new Panel();
        int sliderW = 34 * 3; // 압정~설정 정도 너비
        opacityPanel.Size = new Size(sliderW, 26);
        opacityPanel.Location = new Point(this.Width - 36 - (5 * 34), TITLE_H);
        opacityPanel.BackColor = Color.FromArgb(90, 170, 140);
        opacityPanel.Visible = false;
        this.Resize += (s, e) => opacityPanel.Location = new Point(this.Width - 36 - (5 * 34), TITLE_H);

        var slider = new OpacitySlider();
        slider.Size = new Size(sliderW - 16, 18);
        slider.Location = new Point(8, 4);
        slider.BackColor = Color.FromArgb(90, 170, 140);
        slider.ValueChanged += (v) => { this.Opacity = v; if (subForm != null && subForm.Visible) subForm.Opacity = v; };
        opacityPanel.Controls.Add(slider);

        btn.Click += (s, e) => {
            opacityVisible = !opacityVisible;
            opacityPanel.Visible = opacityVisible;
            opacityPanel.BringToFront();
        };

        btn.Paint += (s, e) => {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            DrawBtnBg(g, btn.Width, btn.Height);
            float cx = btn.Width / 2f, cy = btn.Height / 2f;
            byte alpha = (byte)(this.Opacity * 255);
            var eyeColor = Color.FromArgb(alpha, 255, 255, 255);
            using (var pen = new Pen(eyeColor, 1.5f))
            {
                g.DrawArc(pen, cx - 8, cy - 4, 16, 10, 200, 140);
                g.DrawArc(pen, cx - 8, cy - 6, 16, 10, 20, 140);
                g.FillEllipse(new SolidBrush(eyeColor), cx - 3, cy - 3, 6, 6);
            }
        };

        titleBar.Controls.Add(btn);
        this.Controls.Add(opacityPanel);
    }

    void MakeGearBtn(int index, EventHandler click)
    {
        var btn = new Button();
        btn.FlatStyle = FlatStyle.Flat;
        btn.FlatAppearance.BorderSize = 0;
        btn.FlatAppearance.MouseOverBackColor = Color.FromArgb(90, 180, 140);
        btn.BackColor = Color.Transparent;
        btn.Size = new Size(34, TITLE_H);
        btn.Anchor = AnchorStyles.Top | AnchorStyles.Right;
        btn.Location = new Point(this.Width - 36 - (index * 34), 0);
        btn.Cursor = Cursors.Hand;
        btn.Click += click;
        this.Resize += (s, e) => btn.Location = new Point(this.Width - 36 - (index * 34), 0);
        btn.Paint += (s, e) => {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            DrawBtnBg(g, btn.Width, btn.Height);
            float cx = btn.Width / 2f, cy = btn.Height / 2f;
            float r = 5f, ir = 2.5f;
            int teeth = 8;
            var path = new GraphicsPath();
            for (int i = 0; i < teeth; i++) {
                double a1 = Math.PI * 2 * i / teeth - Math.PI / 2;
                double a2 = Math.PI * 2 * (i + 0.35) / teeth - Math.PI / 2;
                double a3 = Math.PI * 2 * (i + 0.5) / teeth - Math.PI / 2;
                double a4 = Math.PI * 2 * (i + 0.85) / teeth - Math.PI / 2;
                float outerR = r + 2.5f;
                if (i == 0) path.AddLine(cx + (float)(Math.Cos(a1)*outerR), cy + (float)(Math.Sin(a1)*outerR),
                    cx + (float)(Math.Cos(a2)*outerR), cy + (float)(Math.Sin(a2)*outerR));
                else path.AddLine(path.GetLastPoint(), new PointF(cx + (float)(Math.Cos(a1)*outerR), cy + (float)(Math.Sin(a1)*outerR)));
                path.AddLine(path.GetLastPoint(), new PointF(cx + (float)(Math.Cos(a2)*outerR), cy + (float)(Math.Sin(a2)*outerR)));
                path.AddLine(path.GetLastPoint(), new PointF(cx + (float)(Math.Cos(a3)*r), cy + (float)(Math.Sin(a3)*r)));
                path.AddLine(path.GetLastPoint(), new PointF(cx + (float)(Math.Cos(a4)*r), cy + (float)(Math.Sin(a4)*r)));
            }
            path.CloseFigure();
            g.DrawPath(new Pen(Color.White, 1.3f), path);
            // 중앙 원
            g.DrawEllipse(new Pen(Color.White, 1.3f), cx - ir, cy - ir, ir * 2, ir * 2);
        };
        titleBar.Controls.Add(btn);
    }

    Button MakePinBtn(int index)
    {
        var btn = new Button();
        btn.FlatStyle = FlatStyle.Flat;
        btn.FlatAppearance.BorderSize = 0;
        btn.FlatAppearance.MouseOverBackColor = Color.FromArgb(90, 180, 140);
        btn.BackColor = Color.Transparent;
        btn.Size = new Size(34, TITLE_H);
        btn.Anchor = AnchorStyles.Top | AnchorStyles.Right;
        btn.Location = new Point(this.Width - 36 - (index * 34), 0);
        btn.Cursor = Cursors.Hand;
        this.Resize += (s, e) => btn.Location = new Point(this.Width - 36 - (index * 34), 0);
        btn.Font = new Font("Segoe UI Emoji", 12f);
        btn.Text = "\uD83D\uDCCC"; // 📌
        btn.ForeColor = Color.White;
        btn.Paint += (s, e) => {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            DrawBtnBg(g, btn.Width, btn.Height);
            var f = new Font("Segoe UI Emoji", 11f);
            var txt = "\uD83D\uDCCC";
            var sz = g.MeasureString(txt, f);
            Color pinColor = pinned ? Color.FromArgb(230, 50, 50) : Color.FromArgb(120, 255, 255, 255);
            using (var brush = new SolidBrush(pinColor))
                g.DrawString(txt, f, brush, (btn.Width - sz.Width) / 2, (btn.Height - sz.Height) / 2);
        };
        btn.Text = "";
        titleBar.Controls.Add(btn);
        return btn;
    }

    // 서브 윈도우 (1개만 유지)
    Form subForm;
    WebView2 subWv;
    bool subReady = false;
    bool subAnimating = false;
    int subStep = 30;

    void InitSubWindow()
    {
        subForm = new Form();
        subForm.FormBorderStyle = FormBorderStyle.None;
        subForm.StartPosition = FormStartPosition.Manual;
        subForm.ShowInTaskbar = false;
        subForm.TopMost = pinned;
        subForm.BackColor = Color.FromArgb(232, 244, 242);
        subForm.Size = new Size(0, this.Height);
        subForm.Location = new Point(this.Right, this.Top);
        subForm.Visible = false;

        subWv = new WebView2();
        subWv.Dock = DockStyle.Fill;
        subForm.Controls.Add(subWv);

        // 메인 창 이동 시 서브도 따라감
        this.LocationChanged += (s, e) => {
            if (subForm != null && subForm.Visible) subForm.Location = new Point(this.Right, this.Top);
        };
        this.SizeChanged += (s, e) => {
            if (subForm != null && subForm.Visible) {
                subForm.Location = new Point(this.Right, this.Top);
                subForm.Height = this.Height;
            }
        };

        subForm.Load += async (s, e) => {
            var env = await Microsoft.Web.WebView2.Core.CoreWebView2Environment.CreateAsync(
                null, Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "webview2_data"), null);
            await subWv.EnsureCoreWebView2Async(env);
            subWv.CoreWebView2.WebMessageReceived += (s2, e2) => {
                string smsg = e2.WebMessageAsJson.Trim('"');
                if (smsg == "close") CloseSubWindow();
                else if (smsg == "refresh" && webView.CoreWebView2 != null) {
                    webView.CoreWebView2.ExecuteScriptAsync("if(typeof refresh==='function')refresh()");
                }
                else if (smsg.StartsWith("selectDate:") && webView.CoreWebView2 != null) {
                    webView.CoreWebView2.PostWebMessageAsString(smsg);
                }
                else if (smsg.StartsWith("open:detail:")) {
                    string id = smsg.Substring(12);
                    OpenDetailWindow(id);
                }
            };
            subReady = true;
        };
        subForm.Show();
        subForm.Hide();
    }

    void OpenSubWindow(string url, string title, int w, int h)
    {
        if (subForm == null) InitSubWindow();
        if (subAnimating) return;

        // 이미 열려있으면
        if (subForm.Visible && subReady)
        {
            string currentBase = subWv.Source != null ? subWv.Source.GetLeftPart(UriPartial.Path) : "";
            string newBase = url.Contains("#") ? url.Substring(0, url.IndexOf("#")) : url;
            string hash = url.Contains("#") ? url.Substring(url.IndexOf("#") + 1) : "";

            if (currentBase == newBase && hash.Length > 0) {
                // 같은 페이지면 hash만 변경
                subWv.CoreWebView2.ExecuteScriptAsync("location.hash='" + hash + "';");
            } else {
                // 다른 페이지면 전체 네비게이트
                subWv.CoreWebView2.Navigate(url);
            }
            return;
        }

        // 위치/크기 설정
        subForm.Height = this.Height;
        subForm.Location = new Point(this.Right, this.Top);
        subForm.Width = 0;
        subForm.Region = MakeRoundRegion(1, subForm.Height, 14);
        subForm.Visible = true;

        if (subReady) subWv.Source = new Uri(url);

        // 열기 애니메이션
        subAnimating = true;
        int targetW = this.Width;
        var timer = new System.Windows.Forms.Timer();
        timer.Interval = 8;
        timer.Tick += (s, e) => {
            int nw = subForm.Width + subStep;
            if (nw >= targetW) {
                nw = targetW;
                timer.Stop();
                timer.Dispose();
                subAnimating = false;
            }
            subForm.Width = nw;
            subForm.Region = MakeRoundRegion(nw, subForm.Height, 14);
        };
        timer.Start();

        if (!subReady) {
            // WebView2 초기화 완료 후 URL 로드
            var waitTimer = new System.Windows.Forms.Timer();
            waitTimer.Interval = 100;
            waitTimer.Tick += (s, e) => {
                if (subReady) { subWv.Source = new Uri(url); waitTimer.Stop(); waitTimer.Dispose(); }
            };
            waitTimer.Start();
        }
    }

    void OpenDetailWindow(string id)
    {
        var f = new Form();
        f.Text = "Quest Board - Detail";
        f.Size = new Size(420, 720);
        f.StartPosition = FormStartPosition.CenterScreen;
        f.TopMost = true;
        f.FormBorderStyle = FormBorderStyle.None;
        f.BackColor = Color.FromArgb(232, 244, 242);
        f.Region = MakeRoundRegion(420, 720, 14);

        var tb = new Panel();
        tb.Dock = DockStyle.Top;
        tb.Height = 30;
        tb.BackColor = Color.FromArgb(108, 196, 161);
        tb.Cursor = Cursors.SizeAll;
        tb.MouseDown += (s, e) => {
            if (e.Button == MouseButtons.Left) {
                NativeMethods.ReleaseCapture();
                NativeMethods.SendMessage(f.Handle, 0xA1, 2, 0);
            }
        };

        var wv = new WebView2();
        wv.Dock = DockStyle.Fill;
        f.Controls.Add(wv);
        f.Controls.Add(tb);

        f.Load += async (s, e) => {
            var env = await Microsoft.Web.WebView2.Core.CoreWebView2Environment.CreateAsync(
                null, Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "webview2_data"), null);
            await wv.EnsureCoreWebView2Async(env);
            wv.CoreWebView2.WebMessageReceived += (s3, e3) => {
                string dm = e3.WebMessageAsJson.Trim('"');
                if (dm == "close") f.Close();
                else if (dm == "refresh" && webView.CoreWebView2 != null)
                    webView.CoreWebView2.ExecuteScriptAsync("if(typeof refresh==='function')refresh()");
            };
            wv.Source = new Uri("http://localhost:3456/detail.html?id=" + id);
        };

        f.FormClosing += (s, e) => { try { wv.Dispose(); } catch {} };
        f.Show();
    }

    void DisposeSubWindow()
    {
        try {
            if (subWv != null) { subWv.Dispose(); subWv = null; }
            if (subForm != null) { subForm.Dispose(); subForm = null; }
            subReady = false;
        } catch {}
    }

    void CloseSubWindow()
    {
        if (subForm == null || !subForm.Visible || subAnimating) return;
        subAnimating = true;
        var timer = new System.Windows.Forms.Timer();
        timer.Interval = 8;
        timer.Tick += (s, e) => {
            int nw = subForm.Width - subStep;
            if (nw <= 0) {
                timer.Stop();
                timer.Dispose();
                subForm.Visible = false;
                subAnimating = false;
                // 메모리 해제
                DisposeSubWindow();
                return;
            }
            subForm.Width = nw;
            subForm.Region = MakeRoundRegion(nw, subForm.Height, 14);
        };
        timer.Start();
    }

    Icon CreateTrayIcon()
    {
        var bmp = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            // 배경: 둥근 민트 사각형
            using (var brush = new SolidBrush(Color.FromArgb(108, 196, 161)))
                g.FillRectangle(brush, 2, 2, 28, 28);
            // 체크리스트 줄 3개
            using (var pen = new Pen(Color.White, 2f))
            {
                // 줄 1 + 체크
                g.DrawLine(pen, 14, 9, 26, 9);
                g.DrawLine(pen, 6, 9, 8, 11);
                g.DrawLine(pen, 8, 11, 12, 7);
                // 줄 2 + 체크
                g.DrawLine(pen, 14, 16, 26, 16);
                g.DrawLine(pen, 6, 16, 8, 18);
                g.DrawLine(pen, 8, 18, 12, 14);
                // 줄 3 (미완료)
                g.DrawLine(pen, 14, 23, 26, 23);
                g.DrawRectangle(pen, 6, 21, 5, 5);
            }
        }
        return Icon.FromHandle(bmp.GetHicon());
    }

    static PrivateFontCollection pfc;
    static FontFamily juaFamily;

    static void LoadCustomFont()
    {
        if (pfc != null) return;
        pfc = new PrivateFontCollection();
        var fontPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "fonts", "Jua-Regular.ttf");
        if (File.Exists(fontPath)) {
            pfc.AddFontFile(fontPath);
            juaFamily = pfc.Families[0];
        }
    }

    void TitleBar_Paint(object sender, PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.AntiAlias;

        LoadCustomFont();
        Font font;
        if (juaFamily != null)
            font = new Font(juaFamily, 14f, FontStyle.Regular);
        else
            font = new Font("Georgia", 13f, FontStyle.Bold | FontStyle.Italic);

        // 글자별 파스텔 색상
        string[] letters = {"Q","u","e","s","t"," ","B","o","a","r","d"};
        Color[] colors = {
            Color.FromArgb(242,136,155),  // Q 핑크
            Color.FromArgb(252,229,136),  // u 옐로우
            Color.FromArgb(205,180,240),  // e 라벤더
            Color.FromArgb(251,196,160),  // s 오렌지
            Color.White,                   // t 화이트
            Color.White,                   // 공백
            Color.FromArgb(242,136,155),  // B 핑크
            Color.FromArgb(252,229,136),  // o 옐로우
            Color.FromArgb(205,180,240),  // a 라벤더
            Color.FromArgb(251,196,160),  // r 오렌지
            Color.White,                   // d 화이트
        };
        float x = 8;
        for (int i = 0; i < letters.Length; i++) {
            using (var brush = new SolidBrush(colors[i]))
                g.DrawString(letters[i], font, brush, x, 6);
            x += g.MeasureString(letters[i], font).Width - 5;
        }
    }

    void RegisterConfiguredHotkey()
    {
        uint mod = 2 | 4; // Ctrl+Shift 기본
        uint vk = 0x51;   // Q 기본
        try {
            var cfgPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "deadline", "data", "config.json");
            if (File.Exists(cfgPath)) {
                var json = File.ReadAllText(cfgPath);
                // hotkey 블록만 추출
                var hkMatch = System.Text.RegularExpressions.Regex.Match(json, "\"hotkey\"\\s*:\\s*\\{([^}]+)\\}");
                if (hkMatch.Success) {
                    string hkBlock = hkMatch.Groups[1].Value;
                    var modMatch = System.Text.RegularExpressions.Regex.Match(hkBlock, "\"mod\"\\s*:\\s*\"([^\"]*?)\"");
                    var keyMatch = System.Text.RegularExpressions.Regex.Match(hkBlock, "\"key\"\\s*:\\s*\"([^\"]+)\"");
                    if (modMatch.Success) {
                        string m = modMatch.Groups[1].Value;
                        mod = 0;
                        if (m.Contains("Ctrl")) mod |= 2;
                        if (m.Contains("Alt")) mod |= 1;
                        if (m.Contains("Shift")) mod |= 4;
                    }
                    if (keyMatch.Success) {
                        string k = keyMatch.Groups[1].Value;
                        if (k.Length == 1) {
                            vk = (uint)char.ToUpper(k[0]);
                        } else if (k.StartsWith("F") && k.Length >= 2) {
                            int fn;
                            if (int.TryParse(k.Substring(1), out fn) && fn >= 1 && fn <= 12) {
                                vk = (uint)(0x6F + fn);
                            }
                        }
                    }
                }
            }
        } catch {}
        RegisterHotKey(this.Handle, HK_ID, mod, vk);
    }

    void OnQuickAdd()
    {
        // 키 떼기
        keybd_event(0x10, 0, 2, UIntPtr.Zero);
        keybd_event(0x11, 0, 2, UIntPtr.Zero);
        keybd_event(0x12, 0, 2, UIntPtr.Zero);
        Thread.Sleep(50);

        // Ctrl+C
        keybd_event(0x11, 0, 0, UIntPtr.Zero);
        keybd_event(0x43, 0, 0, UIntPtr.Zero);
        Thread.Sleep(30);
        keybd_event(0x43, 0, 2, UIntPtr.Zero);
        keybd_event(0x11, 0, 2, UIntPtr.Zero);
        Thread.Sleep(200);

        // 클립보드 읽기
        string text = "";
        var t = new Thread(() => {
            if (Clipboard.ContainsText()) text = Clipboard.GetText();
        });
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        t.Join();

        if (string.IsNullOrWhiteSpace(text)) return;

        // JSON escape
        var sb = new StringBuilder(text);
        sb.Replace("\\", "\\\\");
        sb.Replace("\"", "\\\"");
        sb.Replace("\r\n", "\\n");
        sb.Replace("\n", "\\n");
        sb.Replace("\t", "\\t");

        // 비동기 API 호출 (블로킹 안 함)
        var apiThread = new Thread(() => {
            try
            {
                using (var wc = new WebClient())
                {
                    wc.Encoding = Encoding.UTF8;
                    wc.Headers["Content-Type"] = "application/json; charset=utf-8";
                    wc.UploadString("http://localhost:3456/api/quick-add", "{\"text\":\"" + sb + "\"}");
                }
            } catch {}
        });
        apiThread.Start();

        tray.ShowBalloonTip(1500, "Quest Board", "Quest 대기 등록!", ToolTipIcon.Info);

        // 메인뷰 즉시 새로고침
        if (webView.CoreWebView2 != null)
            webView.CoreWebView2.ExecuteScriptAsync("if(typeof refresh==='function')refresh()");
    }

    // ── 타이틀바 드래그 ──
    DateTime lastTitleClick = DateTime.MinValue;

    void TitleBar_MouseDown(object sender, MouseEventArgs e)
    {
        if (e.Button == MouseButtons.Left)
        {
            // 더블클릭 감지 (300ms 이내)
            var now = DateTime.Now;
            if ((now - lastTitleClick).TotalMilliseconds < 300)
            {
                lastTitleClick = DateTime.MinValue;
                ToggleMaximize();
                return;
            }
            lastTitleClick = now;

            if (maximized) {
                maximized = false;
                int oldW = savedBounds.Width, oldH = savedBounds.Height;
                var mouse = Control.MousePosition;
                var curScr = Screen.FromPoint(mouse).WorkingArea;
                // 화면 안에 들어오도록 보정
                int newX = mouse.X - oldW / 2;
                if (newX < curScr.Left) newX = curScr.Left;
                if (newX + oldW > curScr.Right) newX = curScr.Right - oldW;
                this.Size = new Size(oldW, oldH);
                this.Location = new Point(newX, mouse.Y - 10);
                this.Region = MakeRoundRegion(oldW, oldH, 14);

                webView.ZoomFactor = 1.0;
                if (subForm != null && subForm.Visible) {
                    subForm.Height = oldH;
                    subForm.Width = oldW;
                    subForm.Location = new Point(this.Right, this.Top);
                    subForm.Region = MakeRoundRegion(oldW, oldH, 14);
                    subWv.ZoomFactor = 1.0;
                }
                maxBtn.Invalidate();
            }
            NativeMethods.ReleaseCapture();
            NativeMethods.SendMessage(this.Handle, 0xA1, HTCAPTION, 0);
        }
    }

    static class NativeMethods
    {
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        public static extern int ReleaseCapture();
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        public static extern int SendMessage(IntPtr hWnd, int Msg, int wParam, int lParam);
    }

    // ── 가장자리 리사이즈 ──
    protected override void WndProc(ref Message m)
    {
        // 타이틀바 더블클릭 → 최대화/복원
        if (m.Msg == 0x00A3) // WM_NCLBUTTONDBLCLK
        {
            ToggleMaximize();
            return;
        }
        if (m.Msg == WM_HOTKEY && m.WParam.ToInt32() == HK_ID)
        {
            OnQuickAdd();
            return;
        }
        if (m.Msg == 0x84)
        {
            var pos = this.PointToClient(new Point(m.LParam.ToInt32()));
            int x = pos.X, y = pos.Y, w = this.Width, h = this.Height;

            if (x < GRIP && y < GRIP) { m.Result = (IntPtr)13; return; }
            if (x > w - GRIP && y < GRIP) { m.Result = (IntPtr)14; return; }
            if (x < GRIP && y > h - GRIP) { m.Result = (IntPtr)16; return; }
            if (x > w - GRIP && y > h - GRIP) { m.Result = (IntPtr)17; return; }
            if (x < GRIP) { m.Result = (IntPtr)10; return; }
            if (x > w - GRIP) { m.Result = (IntPtr)11; return; }
            if (y < GRIP) { m.Result = (IntPtr)12; return; }
            if (y > h - GRIP) { m.Result = (IntPtr)15; return; }
        }
        base.WndProc(ref m);
    }

    System.Drawing.Region MakeRoundRegion(int w, int h, int r)
    {
        var path = new GraphicsPath();
        path.AddArc(0, 0, r * 2, r * 2, 180, 90);
        path.AddArc(w - r * 2, 0, r * 2, r * 2, 270, 90);
        path.AddArc(w - r * 2, h - r * 2, r * 2, r * 2, 0, 90);
        path.AddArc(0, h - r * 2, r * 2, r * 2, 90, 90);
        path.CloseAllFigures();
        return new System.Drawing.Region(path);
    }

    void StartServer()
    {
        server = new Process();
        var bundledNode = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "node.exe");
        server.StartInfo.FileName = File.Exists(bundledNode) ? bundledNode : "node";
        server.StartInfo.Arguments = "main.js";
        server.StartInfo.WorkingDirectory = AppDomain.CurrentDomain.BaseDirectory;
        server.StartInfo.WindowStyle = ProcessWindowStyle.Hidden;
        server.StartInfo.CreateNoWindow = true;
        server.Start();
        Thread.Sleep(2000);
    }

    void SetupTray()
    {
        tray = new NotifyIcon();
        tray.Text = "Quest Board";
        var trayIcoPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "QuestBoard.ico");
        tray.Icon = File.Exists(trayIcoPath) ? new Icon(trayIcoPath) : CreateTrayIcon();
        tray.Visible = true;

        var menuPin = new ToolStripMenuItem("항상 위 ON");
        menuPin.Click += (s, e) => {
            pinned = !pinned;
            this.TopMost = pinned;
            menuPin.Text = pinned ? "항상 위 ON" : "항상 위 OFF";
        };

        var menu = new ContextMenuStrip();
        menu.Items.Add(menuPin);
        menu.Items.Add("최소화", null, (s, e) => { CloseSubWindow(); this.Hide(); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("종료", null, (s, e) => this.Close());
        tray.ContextMenuStrip = menu;
        tray.DoubleClick += (s, e) => {
            CloseSubWindow();
            this.Show();
            this.WindowState = FormWindowState.Normal;
            this.TopMost = pinned;
            this.Activate();
        };
    }

    protected override void OnDeactivate(EventArgs e)
    {
        base.OnDeactivate(e);
        // 위젯이 포커스 잃으면 사이드뷰도 닫기 (단, 사이드뷰 자체에 포커스 간 건 제외)
        if (subForm != null && subForm.Visible && !subForm.Focused) {
            // 사이드뷰가 포커스를 받은 게 아니면 닫기
        }
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (this.WindowState == FormWindowState.Minimized) {
            CloseSubWindow();
            this.Hide();
            this.WindowState = FormWindowState.Normal;
        }
    }

    protected override void OnVisibleChanged(EventArgs e)
    {
        base.OnVisibleChanged(e);
        if (!this.Visible) {
            CloseSubWindow();
            // 메모리 절약: 숨길 때 WebView2 메모리 줄이기
            try {
                if (webView != null && webView.CoreWebView2 != null)
                    webView.CoreWebView2.MemoryUsageTargetLevel = Microsoft.Web.WebView2.Core.CoreWebView2MemoryUsageTargetLevel.Low;
            } catch {}
        } else {
            // 복원 시 메모리 정상화
            try {
                if (webView != null && webView.CoreWebView2 != null)
                    webView.CoreWebView2.MemoryUsageTargetLevel = Microsoft.Web.WebView2.Core.CoreWebView2MemoryUsageTargetLevel.Normal;
            } catch {}
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        UnregisterHotKey(this.Handle, HK_ID);
        CloseSubWindow();
        try { server.Kill(); } catch {}
        tray.Visible = false;
        tray.Dispose();
        base.OnFormClosing(e);
    }

    // ── Opacity changed delegate ──
    public delegate void OpacityChangedHandler(double value);
}

class OpacitySlider : Control
{
    double val = 1.0;
    bool dragging = false;
    public event WidgetForm.OpacityChangedHandler ValueChanged;

    public OpacitySlider()
    {
        this.DoubleBuffered = true;
        this.Cursor = Cursors.Hand;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;

        int trackY = this.Height / 2;
        int trackL = 8, trackR = this.Width - 8;
        float thumbX = trackL + (float)(val - 0.3) / 0.7f * (trackR - trackL);

        // 트랙 배경
        using (var pen = new Pen(Color.FromArgb(80, 255, 255, 255), 3f))
            g.DrawLine(pen, trackL, trackY, trackR, trackY);
        // 활성 구간
        using (var pen = new Pen(Color.White, 3f))
            g.DrawLine(pen, trackL, trackY, thumbX, trackY);
        // thumb
        g.FillEllipse(Brushes.White, thumbX - 5, trackY - 5, 10, 10);
        g.DrawEllipse(new Pen(Color.FromArgb(60, 170, 140), 1f), thumbX - 5, trackY - 5, 10, 10);
    }

    void UpdateFromMouse(int x)
    {
        int trackL = 8, trackR = this.Width - 8;
        double ratio = (double)(x - trackL) / (trackR - trackL);
        if (ratio < 0) ratio = 0;
        if (ratio > 1) ratio = 1;
        val = 0.3 + ratio * 0.7;
        this.Invalidate();
        if (ValueChanged != null) ValueChanged(val);
    }

    protected override void OnMouseDown(MouseEventArgs e) { dragging = true; UpdateFromMouse(e.X); }
    protected override void OnMouseMove(MouseEventArgs e) { if (dragging) UpdateFromMouse(e.X); }
    protected override void OnMouseUp(MouseEventArgs e) { dragging = false; }
}

class Program
{
    [STAThread]
    static void Main()
    {
        var self = Process.GetCurrentProcess();
        foreach (var p in Process.GetProcessesByName(self.ProcessName))
            if (p.Id != self.Id) try { p.Kill(); } catch {}

        Application.EnableVisualStyles();
        Application.Run(new WidgetForm());
    }
}
