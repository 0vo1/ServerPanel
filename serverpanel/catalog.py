"""Protocol templates and location catalog.

Every default template is served through ONE shared listener on port 443:

  * VLESS + Reality (TCP 443) is the front door. Real Reality clients connect
    directly. Any other TLS connection is relayed to a local TLS front
    (127.0.0.1) that serves VLESS+TLS and forwards by path / SNI to plaintext
    backends on 127.0.0.1.
  * So all default configs use port 443 and every one of them works even when
    the ISP / firewall blocks all other ports.

share443 templates:
  route "reality"  -> the 443 Reality front
  route "direct"   -> served by the internal TLS front (VLESS Vision TLS)
  route "path"     -> TLS front fallback by HTTP path to a local backend
  route "sni"      -> TLS front fallback by SNI (TLS server name) to a local backend

gateway templates (gateway=True)
-------------------------------
Platforms such as InstaBox expose a machine only through an HTTPS gateway
(https://<port>-<machine>.instabox.tech): TLS ends at the gateway and plain
HTTP/1.1 (with WebSocket / HTTPUpgrade) reaches the machine. When the panel
runs in gateway mode (settings gatewayHost + gatewayPort) Xray listens on the
plaintext gatewayPort with a path-fallback front, and only these templates are
created automatically. Their links use the gateway host on port 443.

Templates with default=False are optional extras. They are NOT created
automatically because they either cannot run on TLS 443 (plaintext / UDP) or
need a separate server program (Hysteria2, TUIC, AnyTLS, NaiveProxy, MTProto,
SSH). The panel still makes links and server snippets for them.
"""


def _tpl(id, name, protocol, transport, security, core, **kw):
    d = {
        "id": id, "name": name, "protocol": protocol, "transport": transport,
        "security": security, "core": core, "flow": "", "method": "",
        "multiUser": True, "default": False, "share443": False, "gateway": False,
        "route": "", "routeValue": "", "note": "",
    }
    d.update(kw)
    return d


TEMPLATES = [
    # ---------------------------------------------- shared port-443 defaults
    _tpl("vless-reality", "VLESS Reality", "vless", "tcp", "reality", "xray",
         flow="xtls-rprx-vision", default=True, share443=True, route="reality",
         note="Main config. Works on port 443 with Reality camouflage."),
    _tpl("vless-tls", "VLESS TLS", "vless", "tcp", "tls", "xray",
         flow="xtls-rprx-vision", default=True, share443=True, route="direct",
         note="VLESS + TLS + Vision on port 443."),
    _tpl("vless-ws", "VLESS WebSocket TLS", "vless", "ws", "tls", "xray",
         default=True, share443=True, gateway=True, route="path", routeValue="/vlws"),
    _tpl("vless-xhttp", "VLESS XHTTP TLS", "vless", "xhttp", "tls", "xray",
         default=True, share443=True, route="sni", routeValue="xhttp-vless.sp"),
    _tpl("vless-httpupgrade", "VLESS HTTPUpgrade TLS", "vless", "httpupgrade", "tls", "xray",
         default=True, share443=True, gateway=True, route="path", routeValue="/vlup"),
    _tpl("vless-grpc", "VLESS gRPC TLS", "vless", "grpc", "tls", "xray",
         default=True, share443=True, route="sni", routeValue="grpc-vless.sp",
         serviceName="grpcvless"),
    _tpl("vmess-ws", "VMess WebSocket TLS", "vmess", "ws", "tls", "xray",
         default=True, share443=True, gateway=True, route="path", routeValue="/vmws"),
    _tpl("vmess-tcp", "VMess TCP TLS", "vmess", "tcp", "tls", "xray",
         default=True, share443=True, route="sni", routeValue="tcp-vmess.sp"),
    _tpl("vmess-grpc", "VMess gRPC TLS", "vmess", "grpc", "tls", "xray",
         default=True, share443=True, route="sni", routeValue="grpc-vmess.sp",
         serviceName="grpcvmess"),
    _tpl("trojan-tcp", "Trojan TLS", "trojan", "tcp", "tls", "xray",
         default=True, share443=True, route="sni", routeValue="tcp-trojan.sp"),
    _tpl("trojan-ws", "Trojan WebSocket TLS", "trojan", "ws", "tls", "xray",
         default=True, share443=True, gateway=True, route="path", routeValue="/trws"),
    _tpl("trojan-grpc", "Trojan gRPC TLS", "trojan", "grpc", "tls", "xray",
         default=True, share443=True, route="sni", routeValue="grpc-trojan.sp",
         serviceName="grpctrojan"),

    # ------------------------------------------------------- optional extras
    _tpl("vless-tcp", "VLESS TCP (no TLS)", "vless", "tcp", "none", "xray",
         note="Plaintext — needs its own port."),
    _tpl("ss-2022", "Shadowsocks 2022", "shadowsocks", "tcp", "none", "xray",
         method="2022-blake3-aes-256-gcm", multiUser=False,
         note="Plaintext — needs its own port."),
    _tpl("ss-aes256", "Shadowsocks AES-256", "shadowsocks", "tcp", "none", "xray",
         method="aes-256-gcm", multiUser=False,
         note="Plaintext — needs its own port."),
    _tpl("wireguard", "WireGuard", "wireguard", "udp", "none", "xray",
         note="UDP protocol — needs its own UDP port."),
    _tpl("socks", "SOCKS5", "socks", "tcp", "none", "xray", multiUser=False,
         note="Plaintext — needs its own port."),
    _tpl("http", "HTTP Proxy", "http", "tcp", "none", "xray", multiUser=False,
         note="Plaintext — needs its own port."),
    _tpl("hysteria2", "Hysteria2", "hysteria2", "udp", "tls", "external", multiUser=False,
         note="Extra program needed (hysteria server). Link + server config are generated."),
    _tpl("tuic", "TUIC v5", "tuic", "udp", "tls", "external", multiUser=False,
         note="Extra program needed (sing-box). Link + server config are generated."),
    _tpl("anytls", "AnyTLS", "anytls", "tcp", "tls", "external", multiUser=False,
         note="Extra program needed (sing-box). Link + server config are generated."),
    _tpl("naive", "NaiveProxy", "naive", "tcp", "tls", "external", multiUser=False,
         note="Extra program needed (Caddy + forwardproxy). Link + server config are generated."),
    _tpl("mtproto", "MTProto", "mtproto", "tcp", "none", "external", multiUser=False,
         note="Extra program needed (mtprotoproxy). Link + server config are generated."),
    _tpl("ssh", "SSH Tunnel", "ssh", "tcp", "none", "external", multiUser=False,
         note="Uses the system SSH server. Link + server config are generated."),
]

TEMPLATE_MAP = {t["id"]: t for t in TEMPLATES}
DEFAULT_TEMPLATES = [t for t in TEMPLATES if t["default"]]
SHARED_PORT = 443

# Internal loopback ports used by the 443 multiplexer (never exposed).
TLS_FRONT_PORT = 21443
BACKEND_PORT_BASE = 21500

DEFAULT_LOCATIONS = [
    ("MAIN", "Main server", "🌍"),
]

EXTRA_LOCATIONS = [
    ("DE", "Germany", "🇩🇪"), ("NL", "Netherlands", "🇳🇱"), ("FI", "Finland", "🇫🇮"),
    ("FR", "France", "🇫🇷"), ("GB", "United Kingdom", "🇬🇧"), ("US", "United States", "🇺🇸"),
    ("CA", "Canada", "🇨🇦"), ("TR", "Turkey", "🇹🇷"), ("AE", "United Arab Emirates", "🇦🇪"),
    ("SE", "Sweden", "🇸🇪"), ("JP", "Japan", "🇯🇵"), ("SG", "Singapore", "🇸🇬"),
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
]

OUTBOUND_TYPES = ["direct", "socks", "http"]

CORE_LABEL = {"xray": "Xray-core", "external": "External program"}
