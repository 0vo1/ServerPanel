"""Protocol templates and location catalog."""

# core: "xray" inbounds are written into the Xray config by the panel.
# core: "external" protocols still get full client links, subscription entries
# and a server-side config snippet, but need their own daemon (sing-box/hysteria/etc).
TEMPLATES = [
    {"id": "vless-reality",  "name": "VLESS · TCP · Reality",          "protocol": "vless",       "transport": "tcp",         "security": "reality", "flow": "xtls-rprx-vision", "core": "xray",     "multiUser": True},
    {"id": "vless-tls",      "name": "VLESS · TCP · TLS",              "protocol": "vless",       "transport": "tcp",         "security": "tls",     "flow": "xtls-rprx-vision", "core": "xray",     "multiUser": True},
    {"id": "vless-ws",       "name": "VLESS · WebSocket · TLS",        "protocol": "vless",       "transport": "ws",          "security": "tls",     "flow": "",                 "core": "xray",     "multiUser": True},
    {"id": "vless-grpc",     "name": "VLESS · gRPC · TLS",             "protocol": "vless",       "transport": "grpc",        "security": "tls",     "flow": "",                 "core": "xray",     "multiUser": True},
    {"id": "vless-xhttp",    "name": "VLESS · XHTTP · TLS",            "protocol": "vless",       "transport": "xhttp",       "security": "tls",     "flow": "",                 "core": "xray",     "multiUser": True},
    {"id": "vless-httpupgrade", "name": "VLESS · HTTPUpgrade · TLS",   "protocol": "vless",       "transport": "httpupgrade", "security": "tls",     "flow": "",                 "core": "xray",     "multiUser": True},
    {"id": "vless-tcp",      "name": "VLESS · TCP · None",             "protocol": "vless",       "transport": "tcp",         "security": "none",    "flow": "",                 "core": "xray",     "multiUser": True},
    {"id": "vmess-ws",       "name": "VMess · WebSocket · TLS",        "protocol": "vmess",       "transport": "ws",          "security": "tls",     "flow": "",                 "core": "xray",     "multiUser": True},
    {"id": "vmess-tcp",      "name": "VMess · TCP · TLS",              "protocol": "vmess",       "transport": "tcp",         "security": "tls",     "flow": "",                 "core": "xray",     "multiUser": True},
    {"id": "vmess-grpc",     "name": "VMess · gRPC · TLS",             "protocol": "vmess",       "transport": "grpc",        "security": "tls",     "flow": "",                 "core": "xray",     "multiUser": True},
    {"id": "trojan-tcp",     "name": "Trojan · TCP · TLS",             "protocol": "trojan",      "transport": "tcp",         "security": "tls",     "flow": "",                 "core": "xray",     "multiUser": True},
    {"id": "trojan-ws",      "name": "Trojan · WebSocket · TLS",       "protocol": "trojan",      "transport": "ws",          "security": "tls",     "flow": "",                 "core": "xray",     "multiUser": True},
    {"id": "trojan-grpc",    "name": "Trojan · gRPC · TLS",            "protocol": "trojan",      "transport": "grpc",        "security": "tls",     "flow": "",                 "core": "xray",     "multiUser": True},
    {"id": "ss-2022",        "name": "Shadowsocks 2022 · AES-256-GCM", "protocol": "shadowsocks", "transport": "tcp",         "security": "none",    "method": "2022-blake3-aes-256-gcm", "core": "xray", "multiUser": False},
    {"id": "ss-aes256",      "name": "Shadowsocks · AES-256-GCM",      "protocol": "shadowsocks", "transport": "tcp",         "security": "none",    "method": "aes-256-gcm", "core": "xray", "multiUser": False},
    {"id": "ss-chacha",      "name": "Shadowsocks · ChaCha20-Poly1305","protocol": "shadowsocks", "transport": "tcp",         "security": "none",    "method": "chacha20-ietf-poly1305", "core": "xray", "multiUser": False},
    {"id": "wireguard",      "name": "WireGuard",                      "protocol": "wireguard",   "transport": "udp",         "security": "none",    "core": "xray",     "multiUser": True},
    {"id": "socks",          "name": "SOCKS5",                         "protocol": "socks",       "transport": "tcp",         "security": "none",    "core": "xray",     "multiUser": False},
    {"id": "http",           "name": "HTTP Proxy",                     "protocol": "http",        "transport": "tcp",         "security": "none",    "core": "xray",     "multiUser": False},
    {"id": "hysteria2",      "name": "Hysteria2",                      "protocol": "hysteria2",   "transport": "udp",         "security": "tls",     "core": "external", "multiUser": False},
    {"id": "tuic",           "name": "TUIC v5",                        "protocol": "tuic",        "transport": "udp",         "security": "tls",     "core": "external", "multiUser": False},
    {"id": "anytls",         "name": "AnyTLS",                         "protocol": "anytls",      "transport": "tcp",         "security": "tls",     "core": "external", "multiUser": False},
    {"id": "naive",          "name": "NaiveProxy",                     "protocol": "naive",       "transport": "tcp",         "security": "tls",     "core": "external", "multiUser": False},
    {"id": "mtproto",        "name": "MTProto · Telegram",             "protocol": "mtproto",     "transport": "tcp",         "security": "none",    "core": "external", "multiUser": False},
    {"id": "ssh",            "name": "SSH Tunnel",                     "protocol": "ssh",         "transport": "tcp",         "security": "none",    "core": "external", "multiUser": False},
]

TEMPLATE_MAP = {t["id"]: t for t in TEMPLATES}

# The 12 built-in server locations. Users can add any other location from the
# catalog below (or a custom one) from the Locations window.
DEFAULT_LOCATIONS = [
    ("DE", "Germany", "🇩🇪"),
    ("NL", "Netherlands", "🇳🇱"),
    ("FI", "Finland", "🇫🇮"),
    ("FR", "France", "🇫🇷"),
    ("GB", "United Kingdom", "🇬🇧"),
    ("US", "United States", "🇺🇸"),
    ("CA", "Canada", "🇨🇦"),
    ("TR", "Turkey", "🇹🇷"),
    ("AE", "United Arab Emirates", "🇦🇪"),
    ("SE", "Sweden", "🇸🇪"),
    ("JP", "Japan", "🇯🇵"),
    ("SG", "Singapore", "🇸🇬"),
]

EXTRA_LOCATIONS = [
    ("AT", "Austria", "🇦🇹"), ("CH", "Switzerland", "🇨🇭"), ("PL", "Poland", "🇵🇱"),
    ("CZ", "Czechia", "🇨🇿"), ("RO", "Romania", "🇷🇴"), ("HU", "Hungary", "🇭🇺"),
    ("NO", "Norway", "🇳🇴"), ("DK", "Denmark", "🇩🇰"), ("IT", "Italy", "🇮🇹"),
    ("ES", "Spain", "🇪🇸"), ("PT", "Portugal", "🇵🇹"), ("IE", "Ireland", "🇮🇪"),
    ("BE", "Belgium", "🇧🇪"), ("LU", "Luxembourg", "🇱🇺"), ("EE", "Estonia", "🇪🇪"),
    ("LV", "Latvia", "🇱🇻"), ("LT", "Lithuania", "🇱🇹"), ("UA", "Ukraine", "🇺🇦"),
    ("RU", "Russia", "🇷🇺"), ("KZ", "Kazakhstan", "🇰🇿"), ("IR", "Iran", "🇮🇷"),
    ("IQ", "Iraq", "🇮🇶"), ("SA", "Saudi Arabia", "🇸🇦"), ("QA", "Qatar", "🇶🇦"),
    ("KW", "Kuwait", "🇰🇼"), ("OM", "Oman", "🇴🇲"), ("BH", "Bahrain", "🇧🇭"),
    ("IL", "Israel", "🇮🇱"), ("EG", "Egypt", "🇪🇬"), ("ZA", "South Africa", "🇿🇦"),
    ("IN", "India", "🇮🇳"), ("PK", "Pakistan", "🇵🇰"), ("ID", "Indonesia", "🇮🇩"),
    ("MY", "Malaysia", "🇲🇾"), ("TH", "Thailand", "🇹🇭"), ("VN", "Vietnam", "🇻🇳"),
    ("HK", "Hong Kong", "🇭🇰"), ("TW", "Taiwan", "🇹🇼"), ("KR", "South Korea", "🇰🇷"),
    ("AU", "Australia", "🇦🇺"), ("NZ", "New Zealand", "🇳🇿"), ("BR", "Brazil", "🇧🇷"),
    ("AR", "Argentina", "🇦🇷"), ("CL", "Chile", "🇨🇱"), ("MX", "Mexico", "🇲🇽"),
    ("US-W", "United States · West", "🇺🇸"), ("US-E", "United States · East", "🇺🇸"),
    ("DE-2", "Germany · Frankfurt", "🇩🇪"), ("NL-2", "Netherlands · Amsterdam", "🇳🇱"),
]

OUTBOUND_TYPES = ["direct", "socks", "http"]

CORE_LABEL = {"xray": "Xray-core", "external": "External daemon"}
