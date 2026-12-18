# ServerPanel 1.01

پنل مدیریت VPN برای سرورهای لینوکسی با ظاهر رترو (Windows 1.01 / EGA) و رابط فارسی راست‌به‌چپ.

همه کانفیگ‌های پیش‌فرض روی **پورت 443** سرو می‌شوند (حتی اگر ISP یا فایروال بقیه پورت‌ها را بسته باشد).

## نصب یک‌خطی

```bash
curl -fsSL https://raw.githubusercontent.com/0vo1/ServerPanel/main/install.sh | sudo bash
```

با رمز و پورت دلخواه:

```bash
curl -fsSL https://raw.githubusercontent.com/0vo1/ServerPanel/main/install.sh | sudo PANEL_PORT=8443 PANEL_PASSWORD='YourPass' bash
```

با Keep-Alive اینستاباکس:

```bash
curl -fsSL https://raw.githubusercontent.com/0vo1/ServerPanel/main/install.sh | sudo INSTABOX_API_KEY='...' BOX_NAME='...' bash
```

نصب‌کننده پایتون، Xray-core، گواهی TLS، سرویس systemd، فایروال (پورت پنل و TCP 443) و کانفیگ‌های پیش‌فرض را می‌سازد.

اگر روی InstaBox نصب می‌کنید و `INSTABOX_API_KEY` را بدهید، نصب‌کننده خودش پورت پنل و یک پورت گیت‌وی (پیش‌فرض `8444`) را publish می‌کند و **حالت گیت‌وی** را روشن می‌کند (بخش بعد را ببینید).

## کانفیگ‌های پیش‌فرض (همه روی 443)

در اولین اجرا ۱۲ کانفیگ ساخته می‌شود و همه از یک شنونده مشترک روی TCP 443 پاسخ می‌گیرند:

| کانفیگ | توضیح |
|---|---|
| VLESS Reality | درگاه اصلی 443 (Reality + Vision) |
| VLESS TLS | VLESS + TLS + Vision روی 443 |
| VLESS WebSocket TLS | مسیر `/vlws` |
| VLESS XHTTP TLS | با SNI مخصوص `xhttp-vless.sp` |
| VLESS HTTPUpgrade TLS | مسیر `/vlup` |
| VLESS gRPC TLS | سرویس `grpcvless` |
| VMess WebSocket TLS | مسیر `/vmws` |
| VMess TCP TLS | با SNI مخصوص `tcp-vmess.sp` |
| VMess gRPC TLS | سرویس `grpcvmess` |
| Trojan TLS | با SNI مخصوص `tcp-trojan.sp` |
| Trojan WebSocket TLS | مسیر `/trws` |
| Trojan gRPC TLS | سرویس `grpctrojan` |

طرز کار: VLESS Reality روی 443 نشسته و اتصال‌های Reality را خودش جواب می‌دهد. بقیه اتصال‌های TLS به یک لایه TLS داخلی روی `127.0.0.1` فرستاده می‌شوند و آن لایه بر اساس مسیر یا SNI به بک‌اندهای داخلی وصل می‌کند. یعنی همه از بیرون فقط **پورت 443** را می‌بینند.

کانفیگ‌های اختیاری (Shadowsocks، WireGuard، SOCKS5، HTTP، Hysteria2، TUIC، AnyTLS، NaiveProxy، MTProto، SSH) در کاتالوگ هستند ولی به‌صورت پیش‌فرض ساخته نمی‌شوند؛ چون یا پورت جدا لازم دارند یا به برنامه جداگانه نیاز دارند. برای آن‌ها لینک و کانفیگ سمت سرور ساخته می‌شود.

## حالت گیت‌وی HTTPS (برای InstaBox و سرورهای پشت پروکسی)

سرورهای InstaBox آی‌پی عمومی قابل‌اتصال ندارند و فقط از طریق گیت‌وی HTTPS در دسترس‌اند:

```text
https://<port>-<machine>.instabox.tech
```

در این گیت‌وی TLS در خود گیت‌وی تمام می‌شود و فقط HTTP/1.1 (به همراه WebSocket و HTTPUpgrade) به سرور می‌رسد. پس Reality، VLESS+TLS خام، gRPC و TCP از این مسیر عبور نمی‌کنند.

وقتی در تنظیمات پنل **دامنه گیت‌وی** (مثل `8444-xxxx.instabox.tech`) و **پورت داخلی گیت‌وی** (مثل `8444`) را وارد کنید:

- Xray روی پورت داخلی گیت‌وی (`8444`) یک شنوندهٔ ساده (بدون TLS) با fallback بر اساس مسیر بالا می‌آورد.
- چهار کانفیگ پیش‌فرض ساخته می‌شود: VLESS WebSocket، VLESS HTTPUpgrade، VMess WebSocket، Trojan WebSocket.
- همه لینک‌ها با همان **دامنه گیت‌وی روی پورت 443** ساخته می‌شوند (TLS تا گیت‌وی، بعد WebSocket به سرور).
- بقیه کانفیگ‌های پیش‌فرض خودکار حذف می‌شوند تا لیست کانفیگ‌ها فقط شامل موارد کارکن باشد.

نصب خودکار روی InstaBox: با دادن `INSTABOX_API_KEY` نصب‌کننده پورت `8444` را publish می‌کند و دامنه را در فایل `/etc/serverpanel/panel.env` (متغیرهای `SP_GATEWAY_HOST` و `SP_GATEWAY_PORT`) می‌نویسد.

## صفحه‌های پنل

- **داشبورد** — وضعیت Xray، پورت 443، لینک اشتراک کل پنل و راه‌اندازی ۳ قدمی
- **کانفیگ‌ها** — لیست همه کانفیگ‌ها با دکمه کپی، جستجو، فیلتر پروتکل و جزئیات هر کانفیگ
- **کاربران** — ساخت و مدیریت کاربران اضافه روی کانفیگ‌های چندکاربره
- **سرور و Xray** — روشن/خاموش/ریستارت Xray، نمایش کانفیگ و لاگ
- **لوکیشن‌ها** — برچسب و آدرس اتصال برای کانفیگ‌ها
- **Keep-Alive** — عامل جلوگیری از خواب سرور InstaBox
- **ترمینال** — دستورات آماده پنل
- **تنظیمات** — آدرس سرور، دامنه و پورت گیت‌وی HTTPS، رمز عبور، توکن اشتراک و ظاهر

## متغیرهای نصب

| متغیر | پیش‌فرض | توضیح |
|---|---|---|
| `PANEL_PORT` | `2083` | پورت وب پنل |
| `PANEL_PASSWORD` | تصادفی | رمز مدیر |
| `PANEL_HOST` | `auto` | آدرس قرارگرفته در لینک کانفیگ‌ها |
| `PANEL_SUB_BASE` | خالی | آدرس پایه لینک اشتراک |
| `REALITY_DEST` | `www.cloudflare.com:443` | مقصد استتار Reality |
| `INSTABOX_API_KEY` / `BOX_NAME` / `KEEP_INTERVAL` | خالی / خالی / `60` | Keep-Alive (و publish خودکار پورت‌ها روی InstaBox) |
| `SP_GATEWAY_HOST` / `SP_GATEWAY_PORT` | خالی / خالی | دامنه و پورت داخلی گیت‌وی HTTPS (روی InstaBox خودکار تشخیص داده می‌شود) |
| `SKIP_XRAY=1` | — | نصب نکردن Xray |
| `SKIP_FIREWALL=1` | — | باز نکردن فایروال |

## اجرای محلی

```bash
PORT=3000 PANEL_PASSWORD=admin python3 -m serverpanel.server
```

برای تست بدون root، Xray روی پورت 443 بالا نمی‌آید (پورت 443 نیاز به دسترسی root دارد). روی سرور واقعی سرویس systemd با کاربر root اجرا می‌شود.

## ساختار

```
serverpanel/
  server.py     سرور HTTP و API
  store.py      ذخیره وضعیت و ساخت کانفیگ‌های پیش‌فرض
  catalog.py    قالب‌های پروتکل و لوکیشن‌ها
  xray.py       ساخت کانفیگ Xray و مدیریت پردازه (شامل شنونده مشترک 443)
  links.py      لینک‌ها، Clash، Sing-box و کانفیگ‌های سمت سرور
  crypto.py     X25519، UUID، PBKDF2
  keepalive.py  عامل InstaBox
web/            رابط کاربری (index.html، style.css، app.js)
install.sh      نصب‌کننده
uninstall.sh    حذف پنل
```

## API

- `POST /api/login` → توکن
- `GET /api/overview`، `/api/configs`، `/api/inbounds`، `/api/clients`، `/api/locations`، `/api/settings`
- `GET /api/xray/status|config`، `POST /api/xray/start|stop|restart`
- `GET /api/keepalive/status`، `POST /api/keepalive/configure|start|stop|restart`
- `GET /sub/<subId>?format=base64|clash|singbox` و `GET /sub/all/<token>?format=...`

## حذف

```bash
sudo bash /opt/serverpanel/uninstall.sh
```
