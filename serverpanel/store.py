"""State store: settings, locations, inbounds, clients and auto default configs."""
import json
import os
import secrets
import threading
import time

from . import crypto
from .catalog import (TEMPLATES, TEMPLATE_MAP, DEFAULT_LOCATIONS, DEFAULT_TEMPLATES,
                      SHARED_PORT)

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.environ.get("SP_DATA_DIR") or os.path.join(BASE_DIR, "data")
WEB_DIR = os.path.join(BASE_DIR, "web")
STATE_FILE = os.path.join(DATA_DIR, "state.json")

STATE_VERSION = 3
_lock = threading.RLock()
_state = None

CUSTOM_PORT_BASE = 30000


def now_ms() -> int:
    return int(time.time() * 1000)


def _default_settings():
    password = os.environ.get("PANEL_PASSWORD", "admin")
    pw_hash, pw_salt = crypto.hash_password(password)
    hint = os.environ.get("PANEL_PASSWORD_HINT")
    if not hint:
        hint = "admin" if password == "admin" else "See /etc/serverpanel/panel.env"
    return {
        "siteName": os.environ.get("PANEL_SITE_NAME", "ServerPanel"),
        "host": os.environ.get("PANEL_HOST", "auto"),
        "subBase": os.environ.get("PANEL_SUB_BASE", ""),
        "passwordHash": pw_hash,
        "passwordSalt": pw_salt,
        "passwordHint": hint,
        "subToken": secrets.token_hex(16),
        "tlsCert": os.environ.get("SP_TLS_CERT", os.path.join(DATA_DIR, "tls", "cert.pem")),
        "tlsKey": os.environ.get("SP_TLS_KEY", os.path.join(DATA_DIR, "tls", "key.pem")),
        "xrayBin": os.environ.get("XRAY_BIN", ""),
        "xrayApiPort": int(os.environ.get("XRAY_API_PORT", "10085")),
        "realityDest": os.environ.get("REALITY_DEST", "www.cloudflare.com:443"),
        "gatewayHost": (os.environ.get("SP_GATEWAY_HOST") or "").strip(),
        "gatewayPort": _env_int("SP_GATEWAY_PORT"),
        "defaultLocation": "loc_main",
    }


def _env_int(name):
    try:
        return int(os.environ.get(name) or 0)
    except (TypeError, ValueError):
        return 0


def _main_location():
    code, name, flag = DEFAULT_LOCATIONS[0]
    return {
        "id": "loc_" + code.lower(), "code": code, "name": name, "flag": flag,
        "enabled": True, "endpoint": "", "sni": "",
        "outbound": {"type": "direct", "address": "", "port": 0, "user": "", "pass": ""},
        "builtin": True,
    }


def _new_state():
    state = {
        "version": STATE_VERSION,
        "settings": _default_settings(),
        "locations": [_main_location()],
        "inbounds": [],
        "events": [],
        "meta": {"createdAt": now_ms()},
    }
    state["settings"]["defaultLocation"] = state["locations"][0]["id"]
    ensure_defaults(state)
    return state


# --------------------------------------------------------------------------- io

def _migrate(state):
    """Upgrade old (multi-port / multi-location) state to the port-443 layout."""
    changed = False
    state.setdefault("settings", {}).update(
        {k: v for k, v in _default_settings().items() if k not in state.get("settings", {})})
    if state.get("version", 1) < STATE_VERSION:
        # Drop the old auto-generated multi-port defaults and the fake built-in
        # locations. Keep inbounds/locations the user made by hand.
        state["inbounds"] = [i for i in state.get("inbounds", []) if not i.get("auto")]
        state["locations"] = [l for l in state.get("locations", []) if not l.get("builtin")]
        if not state["locations"]:
            state["locations"] = [_main_location()]
        main = state["locations"][0]
        state["settings"]["defaultLocation"] = main["id"]
        for inb in state["inbounds"]:
            tpl = TEMPLATE_MAP.get(inb.get("templateId"))
            if tpl and tpl.get("share443"):
                inb["port"] = SHARED_PORT
            inb["share443"] = bool(tpl and tpl.get("share443"))
        state["version"] = STATE_VERSION
        changed = True
    changed = apply_gateway(state) > 0 or changed
    return changed


def load():
    global _state
    with _lock:
        if _state is None:
            os.makedirs(DATA_DIR, exist_ok=True)
            if os.path.exists(STATE_FILE):
                with open(STATE_FILE, "r", encoding="utf-8") as fh:
                    _state = json.load(fh)
                for k, v in _default_settings().items():
                    _state.setdefault("settings", {}).setdefault(k, v)
                # Gateway settings come from the deployment environment when set.
                env_gh = (os.environ.get("SP_GATEWAY_HOST") or "").strip()
                if env_gh:
                    _state["settings"]["gatewayHost"] = env_gh
                env_gp = (os.environ.get("SP_GATEWAY_PORT") or "").strip()
                if env_gp:
                    try:
                        _state["settings"]["gatewayPort"] = int(env_gp)
                    except ValueError:
                        pass
                if _migrate(_state):
                    save(_state)
            else:
                _state = _new_state()
                save(_state)
        return _state


def reset_cache():
    global _state
    with _lock:
        _state = None


def save(state=None):
    global _state
    with _lock:
        if state is not None:
            _state = state
        os.makedirs(DATA_DIR, exist_ok=True)
        tmp = STATE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(_state, fh, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp, STATE_FILE)


def add_event(state, source, message):
    state["events"].insert(0, {"ts": now_ms(), "source": source, "message": message})
    del state["events"][200:]


# ------------------------------------------------------------------- lookups

def get_location(state, loc_id):
    for loc in state["locations"]:
        if loc["id"] == loc_id:
            return loc
    return None


def get_inbound(state, inbound_id):
    for inb in state["inbounds"]:
        if inb["id"] == inbound_id:
            return inb
    return None


def find_client(state, sub_id):
    for inb in state["inbounds"]:
        for cl in inb["clients"]:
            if cl.get("subId") == sub_id:
                return inb, cl
    return None, None


def template_of(inb):
    return TEMPLATE_MAP.get(inb.get("templateId"), TEMPLATES[0])


def default_location_id(state):
    lid = state["settings"].get("defaultLocation") or ""
    loc = get_location(state, lid)
    if loc and loc.get("enabled", True):
        return lid
    for loc in state["locations"]:
        if loc.get("enabled", True):
            return loc["id"]
    return state["locations"][0]["id"] if state["locations"] else ""


def is_shared_inbound(inb):
    """True when this inbound lives inside the shared port-443 listener stack."""
    tpl = TEMPLATE_MAP.get(inb.get("templateId"))
    return bool(tpl and tpl.get("share443") and int(inb.get("port") or 0) == SHARED_PORT)


def gateway_host(state):
    """Public HTTPS gateway hostname (e.g. 8444-<id>.instabox.tech) or ''."""
    return str(state.get("settings", {}).get("gatewayHost") or "").strip()


def gateway_mode(state):
    """True when configs are served through an HTTPS gateway in front of Xray."""
    s = state.get("settings", {})
    try:
        port = int(s.get("gatewayPort") or 0)
    except (TypeError, ValueError):
        port = 0
    return bool(gateway_host(state) and port > 0)


def gateway_templates():
    """Default templates that can pass an HTTPS/WebSocket gateway."""
    return [t for t in DEFAULT_TEMPLATES if t.get("gateway")]


def apply_gateway(state):
    """Reconcile auto configs with the current mode (gateway or port-443).

    In gateway mode only templates with gateway=True work (TLS ends at the
    gateway, so only HTTP transports pass). Auto configs for other templates
    are removed; in normal mode missing defaults are created again.
    """
    changed = 0
    if gateway_mode(state):
        keep = [i for i in state["inbounds"]
                if not (i.get("auto") and not template_of(i).get("gateway"))]
        removed = len(state["inbounds"]) - len(keep)
        if removed:
            state["inbounds"] = keep
            changed += removed
    changed += ensure_defaults(state)
    return changed


# -------------------------------------------------------------------- factories

def _used_ports(state, ignore_id=None):
    """TCP ports used by inbounds that are NOT part of the shared 443 stack."""
    used = set()
    for i in state["inbounds"]:
        if i["id"] == ignore_id:
            continue
        if is_shared_inbound(i):
            continue
        tpl = TEMPLATE_MAP.get(i.get("templateId"))
        if tpl and tpl.get("share443") and int(i.get("port") or 0) != SHARED_PORT:
            continue
        used.add(i["port"])
    return used


def next_free_port(state, start):
    used = _used_ports(state)
    p = start
    while p in used:
        p += 1
    return p


def _ss_password(method):
    if method.startswith("2022-"):
        size = 16 if "aes-128" in method else 32
        return crypto.b64(os.urandom(size))
    return crypto.rand_b64(18)


def _wg_net(state):
    used = {i.get("wgNet") for i in state["inbounds"] if i.get("wgNet")}
    n = 1
    while n in used:
        n += 1
    return n


def new_client(inb, email, index=0, state=None):
    tpl = template_of(inb)
    proto = inb["protocol"]
    cl = {
        "id": "cl_" + secrets.token_hex(5),
        "email": email,
        "uuid": crypto.gen_uuid(),
        "password": secrets.token_hex(10),
        "username": "sp",
        "subId": secrets.token_hex(8),
        "enabled": True,
        "totalGB": 0,
        "expiryTime": 0,
        "limitIp": 0,
        "up": 0,
        "down": 0,
        "createdAt": now_ms(),
    }
    if proto == "wireguard":
        priv, pub = crypto.keypair()
        net = inb.get("wgNet", 1)
        cl["privateKey"] = priv
        cl["publicKey"] = pub
        cl["address"] = f"10.{net}.{index + 1}.2/32"
    elif not tpl.get("multiUser", False):
        cl["password"] = inb.get("password", cl["password"])
        cl["uuid"] = inb.get("uuid", cl["uuid"])
        cl["username"] = inb.get("username", "sp")
    return cl


def new_inbound(state, template_id, location_id, port=None, remark="", enabled=True,
                auto=False, overrides=None, with_client=True):
    tpl = TEMPLATE_MAP.get(template_id)
    if not tpl:
        raise ValueError("unknown template: %s" % template_id)
    loc = get_location(state, location_id)
    if not loc:
        raise ValueError("unknown location: %s" % location_id)
    shared = bool(tpl.get("share443"))
    if shared:
        # All shared templates share the single port 443 stack.
        if any(i["templateId"] == template_id and is_shared_inbound(i) for i in state["inbounds"]):
            raise ValueError(f"{tpl['name']} already exists on port {SHARED_PORT}")
        port = SHARED_PORT
    else:
        if not port:
            port = next_free_port(state, CUSTOM_PORT_BASE)
        port = int(port)
        if port == SHARED_PORT:
            raise ValueError("port 443 is reserved for the shared configs")
        if not (1 <= port <= 65535):
            raise ValueError("port out of range")
        if port in _used_ports(state):
            raise ValueError("port %s is already used" % port)

    inb = {
        "id": "ib_" + secrets.token_hex(5),
        "templateId": tpl["id"],
        "protocol": tpl["protocol"],
        "transport": tpl["transport"],
        "security": tpl["security"],
        "core": tpl["core"],
        "port": port,
        "locationId": loc["id"],
        "remark": remark or tpl["name"],
        "enabled": bool(enabled),
        "auto": bool(auto),
        "share443": shared,
        "flow": tpl.get("flow", ""),
        "method": tpl.get("method", ""),
        "serverName": "",
        "path": "",
        "hostHeader": "",
        "serviceName": tpl.get("serviceName", ""),
        "mode": "",
        "dest": "",
        "privateKey": "",
        "publicKey": "",
        "shortIds": [],
        "fingerprint": "chrome",
        "alpn": "",
        "password": "",
        "username": "sp",
        "obfs": "",
        "obfsPassword": "",
        "clients": [],
        "createdAt": now_ms(),
    }
    proto = inb["protocol"]
    sec = inb["security"]
    route = tpl.get("route", "")

    if sec == "reality":
        priv, pub = crypto.keypair(urlsafe=True)
        dest = state["settings"].get("realityDest", "www.cloudflare.com:443")
        inb.update({
            "privateKey": priv, "publicKey": pub,
            "shortIds": [""], "dest": dest,
            "serverName": dest.split(":")[0], "fingerprint": "chrome",
        })
    if route == "path":
        inb["path"] = tpl.get("routeValue") or "/" + inb["id"]
    elif route == "sni":
        # Fixed TLS server name (SNI) used by the 443 front to pick this backend.
        inb["serverName"] = tpl.get("routeValue") or inb["id"]
    elif inb["transport"] == "ws" or inb["transport"] == "httpupgrade" or inb["transport"] == "xhttp":
        inb["path"] = "/" + crypto.rand_hex(4)
        if inb["transport"] == "xhttp":
            inb["mode"] = "auto"
    elif inb["transport"] == "grpc":
        inb["serviceName"] = inb["serviceName"] or crypto.rand_hex(4)

    if proto == "shadowsocks":
        inb["password"] = _ss_password(inb["method"])
    elif proto in ("hysteria2", "tuic", "anytls", "naive", "ssh", "socks", "http"):
        inb["password"] = secrets.token_hex(12)
    elif proto == "mtproto":
        inb["password"] = "dd" + secrets.token_hex(16)
    elif proto == "wireguard":
        priv, pub = crypto.keypair()
        inb["privateKey"] = priv
        inb["publicKey"] = pub
        inb["wgNet"] = _wg_net(state)

    if overrides:
        for k, v in overrides.items():
            if k in inb and k not in ("id", "templateId", "protocol", "transport",
                                      "security", "core", "port", "share443", "auto"):
                inb[k] = v

    if with_client:
        local = loc["code"].lower()
        if auto:
            email = f"default@{tpl['id']}"
        else:
            email = str((overrides or {}).get("email") or f"default@{tpl['id']}").strip()
        inb["clients"].append(new_client(inb, email, 0, state))

    state["inbounds"].append(inb)
    return inb


def ensure_defaults(state, location_id=None):
    """Auto-create every default (port-443) config type once."""
    created = 0
    loc = get_location(state, location_id) if location_id else get_location(state, default_location_id(state))
    if not loc:
        return 0
    tpls = gateway_templates() if gateway_mode(state) else DEFAULT_TEMPLATES
    for tpl in tpls:
        exists = any(i["templateId"] == tpl["id"] and is_shared_inbound(i) for i in state["inbounds"])
        if exists:
            continue
        new_inbound(state, tpl["id"], loc["id"], remark=f"{loc['flag']} {loc['name']} | {tpl['name']}".strip(),
                    auto=True, enabled=True)
        created += 1
    if created:
        save(state)
    return created


def add_location(state, data, generate=True):
    code = (data.get("code") or "").strip().upper()
    name = (data.get("name") or "").strip()
    if not code or not name:
        raise ValueError("code and name are required")
    base_id = "loc_" + code.lower().replace("-", "_").replace(" ", "_")
    lid = base_id
    n = 2
    while get_location(state, lid):
        lid = f"{base_id}_{n}"
        n += 1
    loc = {
        "id": lid,
        "code": code,
        "name": name,
        "flag": data.get("flag", "🌐"),
        "enabled": bool(data.get("enabled", True)),
        "endpoint": data.get("endpoint", "").strip(),
        "sni": data.get("sni", "").strip(),
        "outbound": {
            "type": data.get("outbound", {}).get("type", "direct"),
            "address": data.get("outbound", {}).get("address", ""),
            "port": int(data.get("outbound", {}).get("port", 0) or 0),
            "user": data.get("outbound", {}).get("user", ""),
            "pass": data.get("outbound", {}).get("pass", ""),
        },
        "builtin": False,
    }
    state["locations"].append(loc)
    add_event(state, "LOCATIONS", f"Added location {loc['flag']} {loc['name']} ({code})")
    save(state)
    return loc, 0
