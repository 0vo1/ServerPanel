# ServerPanel 1.01 — پنل VPN فول‌پروتکل و فول‌لوکیشن با ظاهر Windows 1.01

پنل مدیریت سرور با الهام از رابط کاربری **Windows 1.01 (1985)**، با ایده‌گرفته از [Aral-Panel](https://github.com/0vo1/Aral-Panel) (اشتراک هوشمند و خروجی چندفرمتی) و [3x-ui](https://github.com/MHSanaei/3x-ui) (مدیریت اینباندهای Xray، کاربران، حجم و انقضا). مناسب سرورهای لینوکس و سرورهای [instabox.sh](https://instabox.sh).

![protocols](https://img.shields.io/badge/protocols-13-blue) ![templates](https://img.shields.io/badge/config%20templates-25-green) ![locations](https://img.shields.io/badge/locations-12%20built--in%20%2B%20unlimited-orange) ![default%20configs](https://img.shields.io/badge/auto%20default%20configs-300-red)

---

## ✨ امکانات

- **رابط کاربری رترو Windows 1.01 EGA**: صفحه ورود، دسکتاپ فیروزه‌ای، پنجره‌های کاشی‌کاری‌شده (Tiled)، نوار آیکون پایین، منوها، ماشین‌حساب کلاسیک، تم‌های EGA / CGA / Hercules / Amber و افکت CRT.
- **فول پروتکل (۱۳ پروتکل، ۲۵ نوع کانفیگ)**:
  - VLESS: `TCP+Reality (Vision)`، `TCP+TLS`، `WS+TLS`، `gRPC+TLS`، `XHTTP+TLS`، `HTTPUpgrade+TLS`، `TCP`
  - VMess: `WS+TLS`، `TCP+TLS`، `gRPC+TLS`
  - Trojan: `TCP+TLS`، `WS+TLS`، `gRPC+TLS`
  - Shadowsocks: `2022-blake3-aes-256-gcm`، `aes-256-gcm`، `chacha20-ietf-poly1305`
  - WireGuard، SOCKS5، HTTP Proxy
  - Hysteria2، TUIC v5، AnyTLS، NaiveProxy، MTProto (پروکسی تلگرام)، SSH
  - پروتکل‌های Xray به‌طور کامل در کانفیگ Xray نوشته می‌شوند. برای پروتکل‌های خارجی (Hysteria2 / TUIC / AnyTLS / Naive / MTProto / SSH) لینک کلاینت، اشتراک و **اسنیپت کانفیگ سرور** (hysteria-server.yaml، sing-box-tuic.json و ...) هم تولید می‌شود.
- **فول لوکیشن**: ۱۲ لوکیشن پیش‌فرض (آلمان، هلند، فنلاند، فرانسه، انگلیس، آمریکا، کانادا، ترکیه، امارات، سوئد، ژاپن، سنگاپور) + کاتالوگ ۵۰ کشور دیگر + لوکیشن دلخواه. برای هر لوکیشن می‌توانید Endpoint، SNI و **Outbound** (مستقیم یا از طریق رله SOCKS5/HTTP) تعیین کنید.
- **کانفیگ‌های پیش‌فرض خودکار**: در اولین اجرا، برای **هر ۲۵ نوع کانفیگ × هر ۱۲ لوکیشن = ۳۰۰ کانفیگ آماده** با کلاینت پیش‌فرض ساخته می‌شود. با اضافه‌کردن لوکیشن جدید، ۲۵ کانفیگ آن هم خودکار ساخته می‌شود.
- **اشتراک هوشمند**: لینک هر کلاینت + لینک اشتراک اختصاصی با سه فرمت:
  - `?format=base64` برای v2rayNG، Hiddify، V2Box، Streisand
  - `?format=clash` برای Clash Meta / Mihomo / FlClash
  - `?format=singbox` برای sing-box / Karing / NekoBox
  - خروجی کلی همه کانفیگ‌ها: `/sub/all/<token>?format=...` و دکمه Export در پنل
- **مدیریت Xray-core**: ساخت خودکار کانفیگ، اجرا/توقف/ری‌استارت، بررسی صحت با `xray run`، دریافت ترافیک کاربران از Stats API. اگر Xray نصب نباشد، پنل در حالت «panel-only» کار می‌کند و همه لینک‌ها را می‌سازد.
- **Keep-Alive برای InstaBox (حل مشکل خاموش/پاز شدن سرور)**: ایجنت `keep.py` داخل خود پنل قرار دارد (`KEEP.EXE`): هر ۶۰ ثانیه با instabox-sdk دستور `true` را روی باکس اجرا می‌کند تا باکس idle نشود. کانفیگ از داخل پنل، Start/Stop/Restart، لاگ زنده و اجرای خودکار بعد از ری‌استارت پنل.
- **CLI داخلی (TERMINAL.EXE)**: `STATUS`، `INBOUNDS`، `CLIENTS`، `LOCATIONS`، `CONFIGS`، `XRAY RESTART`، `KEEPALIVE STATUS`، `IP` و ...
- **بدون وابستگی pip برای خود پنل**: بک‌اند فقط با کتابخانه استاندارد Python 3 (فقط برای Keep-Alive بسته `instabox-sdk` نصب می‌شود).

---

## 🚀 نصب یک‌خطی روی سرور لینوکس

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/0vo1/ServerPanel/main/install.sh)
```

نصب همراه با Keep-Alive از همان ابتدا (برای سرورهای instabox.sh):

```bash
INSTABOX_API_KEY="api key" BOX_NAME="box name" \
  bash <(curl -fsSL https://raw.githubusercontent.com/0vo1/ServerPanel/main/install.sh)
```

یا نصب از روی همین ریپازیتوری (بدون دانلود از گیت‌هاب):

```bash
git clone https://github.com/0vo1/ServerPanel.git && cd ServerPanel
sudo bash install.sh
```

### متغیرهای قابل تنظیم

| متغیر | پیش‌فرض | توضیح |
|---|---|---|
| `PANEL_PORT` | `2083` | پورت وب پنل |
| `PANEL_PASSWORD` | تصادفی ۱۶ رقمی | رمز عبور admin (در خروجی نصب چاپ می‌شود) |
| `PANEL_HOST` | `auto` | IP یا دامنه‌ای که در کانفیگ‌ها نوشته می‌شود |
| `PANEL_SUB_BASE` | خالی | آدرس پایه اشتراک‌ها (مثلاً `https://vpn.example.com:2083`) |
| `REALITY_DEST` | `www.cloudflare.com:443` | مقصد استتار Reality |
| `INSTABOX_API_KEY` / `BOX_NAME` | خالی | فعال‌سازی Keep-Alive در نصب |
| `KEEP_INTERVAL` | `60` | فاصله اجرای دستور keep-alive (ثانیه) |
| `SP_DIR` | `/opt/serverpanel` | مسیر نصب |
| `SKIP_XRAY=1` | — | نصب نکردن Xray (حالت panel-only) |
| `SKIP_FIREWALL=1` | — | دست نزدن به فایروال |

### نصب‌کننده چه کارهایی انجام می‌دهد؟

1. نصب پیش‌نیازها (`python3`، `curl`، `openssl`، `tar`) با apt/dnf/yum/apk/pacman
2. دانلود و نصب آخرین نسخه **Xray-core** در `/usr/local/bin/xray` (سازگار با x86_64 / arm64 / armv7)
3. ساخت **گواهی TLS خودامضا** در `/opt/serverpanel/data/tls/`
4. نوشتن `/etc/serverpanel/panel.env` (با دسترسی 600) و کپی فایل‌ها در `/opt/serverpanel`
5. ساخت سرویس systemd با نام `serverpanel` (ری‌استارت خودکار) — یا اجرای nohup اگر systemd نبود
6. تنظیم Keep-Alive (نصب `instabox-sdk` و فعال‌سازی اجرای خودکار ایجنت)
7. باز کردن پورت‌ها در ufw / firewalld: پنل، `21000-23000` و `30000-30100` (TCP و UDP)
8. چاپ آدرس پنل، نام کاربری و رمز عبور

پس از نصب: وارد پنل شوید → `CONTROL.EXE` → مقدار **Public host** را روی IP یا دامنه سرور تنظیم کنید → Apply. سپس در `CONFIGS.EXE` کانفیگ‌ها آماده‌اند.

حذف پنل:

```bash
sudo bash /opt/serverpanel/uninstall.sh          # حذف کامل
sudo KEEP_DATA=1 bash /opt/serverpanel/uninstall.sh  # حفظ داده‌ها
```

---

## 🖥️ پنجره‌های پنل

| فایل در SP-DOS Executive | پنجره | کار |
|---|---|---|
| `SYSDASH.EXE` | System Dashboard | آمار لحظه‌ای (CPU، RAM، Disk، Uptime)، نمودار EGA کانفیگ‌ها به تفکیک پروتکل، وضعیت Xray و Keep-Alive، رویدادها |
| `INBOUNDS.EXE` | Inbounds | ساخت/ویرایش/حذف/تغییر وضعیت اینباندها، فیلتر لوکیشن و پروتکل، تنظیمات پیشرفته (SNI، path، gRPC، XHTTP، Reality dest، obfs و ...) |
| `CLIENTS.EXE` | Clients | مدیریت کاربران (ایمیل، حجم، تاریخ انقضا، محدودیت دستگاه)، کپی لینک و لینک اشتراک |
| `CONFIGS.EXE` / `SUBS.EXE` | Configs & Subscriptions | ۳۰۰ کانفیگ پیش‌فرض، کپی/دانلود لینک، نمایش کامل کانفیگ، لینک‌های اشتراک سه‌فرمتی و Export گروهی |
| `LOCATIONS.EXE` | Locations | افزودن/ویرایش لوکیشن، Endpoint، SNI، Outbound (direct/socks/http)، ساخت خودکار ۲۵ کانفیگ |
| `KEEP.EXE` | InstaBox Keep-Alive | تنظیم API Key و Box Name، Start/Stop/Restart، لاگ زنده |
| `CONTROL.EXE` | Control Panel | تم‌های EGA/CGA/Hercules/Amber، CRT، صدای PC Speaker، نام سایت، Public host، ساب‌بیس، رمز عبور، توکن اشتراک، سرویس Xray |
| `TERMINAL.EXE` | Terminal | دستورات داخلی (`HELP` را تایپ کنید) |
| `NOTEPAD.EXE` | Notepad | مشاهده گزارش‌ها، README، `XRAY-CONFIG.JSON` و خروجی‌ها |

---

## 🗂️ ساختار پروژه

```
install.sh                 نصب‌کننده یک‌خطی لینوکس
uninstall.sh               حذف پنل
serverpanel/
  server.py                وب‌سرور و JSON API + مسیرهای اشتراک (/sub/...)
  store.py                 ذخیره وضعیت، لوکیشن‌ها، اینباندها، کلاینت‌ها، ساخت پیش‌فرض‌ها
  catalog.py               قالب‌های پروتکل و کاتالوگ لوکیشن‌ها
  links.py                 ساخت لینک‌ها، اشتراک base64/Clash/Sing-box، اسنیپت سرور
  xray.py                  ساخت کانفیگ Xray، اجرا/توقف، جمع‌آوری آمار ترافیک
  keepalive.py             مدیریت ایجنت InstaBox (keep.py)
  crypto.py                X25519 (Reality/WireGuard)، UUID، هش رمز
web/
  index.html               پوسته رترو Windows 1.01
  style.css                استایل EGA/CGA/CRT
  app.js                   منطق پنجره‌ها، فرم‌ها، API
data/                      (خودکار) state.json، xray/config.json، keep.py، keepalive.env، tls/
```

### API (خلاصه)

- `POST /api/login` → توکن (یا کوکی `sp_session`)
- `GET /api/overview`، `GET /api/locations`، `GET /api/inbounds`، `GET /api/clients`، `GET /api/configs`
- `POST/PUT/DELETE /api/inbounds[/:id]`، `POST /api/inbounds/:id/clients`، `PUT/DELETE /api/inbounds/:id/clients/:cid`
- `POST/PUT/DELETE /api/locations[/:id]`، `POST /api/defaults/generate`
- `GET /api/xray/status | /api/xray/config`، `POST /api/xray/start|stop|restart`
- `GET /api/keepalive/status`، `POST /api/keepalive/configure|start|stop|restart`
- `GET /api/export?format=base64|clash|singbox`
- `GET /sub/<subId>?format=base64|clash|singbox` و `GET /sub/all/<token>?format=...` (عمومی، بدون لاگین)

### اجرای مستقیم برای توسعه

```bash
PORT=3000 PANEL_PASSWORD=admin python3 -m serverpanel.server
# http://localhost:3000  (پیش‌فرض بدون تنظیم: admin / admin)
```

---

## 🔧 نکته‌ها

- **لوکیشن‌ها = خروجی ترافیک**: ترافیک هر اینباند از طریق Outbound لوکیشن خودش مسیردهی می‌شود. اگر سرورهای دیگری دارید، در `LOCATIONS.EXE` نوع Outbound را `socks` یا `http` بگذارید و آدرس رله را وارد کنید؛ همچنین می‌توانید برای هر لوکیشن `Endpoint host` جدا (مثلاً دامنه CDN یا IP تمیز) تعیین کنید تا لینک‌ها با همان هاست ساخته شوند.
- **پروتکل‌های خارجی**: Hysteria2، TUIC، AnyTLS، NaiveProxy، MTProto و SSH نیاز به دیمن خودشان دارند (hysteria / sing-box / mtprotoproxy / sshd). پنل کانفیگ سرور آن‌ها را در پنجره Config Viewer تولید می‌کند و لینک/اشتراک کلاینت را به‌طور کامل می‌سازد.
- **Xray-core**: اگر نصب‌کننده به گیت‌هاب دسترسی نداشت، پنل در حالت panel-only بالا می‌آید؛ بعداً `sudo bash install.sh` را دوباره اجرا کنید یا Xray را دستی در `/usr/local/bin/xray` قرار دهید.
- **امنیت**: رمز عبور به‌صورت PBKDF2 ذخیره می‌شود؛ فایل‌های `/etc/serverpanel/panel.env` و `data/keepalive.env` با دسترسی 600 هستند. برای دامنه، پنل را پشت Nginx/Caddy با HTTPS قرار دهید.
- **Keep-Alive**: علاوه بر پنل، می‌توانید فایل `data/keep.py` را دستی هم اجرا کنید: `INSTABOX_API_KEY=... BOX_NAME=... KEEP_INTERVAL=60 python3 data/keep.py`.
