"""State store: settings, locations, inbounds, clients and auto default configs."""
import json
import os
import secrets
import threading
import time

from . import crypto
from .catalog import TEMPLATES, TEMPLATE_MAP, DEFAULT_LOCATIONS

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.environ.get("SP_DATA_DIR") or os.path.join(BASE_DIR, "data")
WEB_DIR = os.path.join(BASE_DIR, "web")
STATE_FILE = os.path.join(DATA_DIR, "state.json")

_lock = threading.RLock()
_state = None

AUTO_PORT_BASE = 21000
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
        "defaultLocation": "loc_de",
    }


def _new_state():
    state = {
        "version": 1,
        "settings": _default_settings(),
        "locations": [],
        "inbounds": [],
        "events": [],
        "meta": {"createdAt": now_ms()},
    }
    for i, (code, name, flag) in enumerate(DEFAULT_LOCATIONS):
        state["locations"].append({
            "id": "loc_" + code.lower().replace("-", "_"),
            "code": code, "name": name, "flag": flag,
            "enabled": True, "endpoint": "",
            "outbound": {"type": "direct", "address": "", "port": 0, "user": "", "pass": ""},
            "builtin": True,
        })
    ensure_defaults(state)
    return state


# --------------------------------------------------------------------------- io

def load():
    global _state
    with _lock:
        if _state is None:
            os.makedirs(DATA_DIR, exist_ok=True)
            if os.path.exists(STATE_FILE):
                with open(STATE_FILE, "r", encoding="utf-8") as fh:
                    _state = json.load(fh)
                # migrate / fill missing settings keys
                for k, v in _default_settings().items():
                    _state["settings"].setdefault(k, v)
                if not _state["inbounds"]:
                    ensure_defaults(_state)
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


# -------------------------------------------------------------------- factories

def _used_ports(state, ignore_id=None):
    return {i["port"] for i in state["inbounds"] if i["id"] != ignore_id}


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
        # single-user protocols share the inbound secret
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
    if port is None:
        port = 0
    if not port:
        if auto:
            li = state["locations"].index(loc)
            ti = TEMPLATES.index(tpl)
            port = next_free_port(state, AUTO_PORT_BASE + li * 100 + ti)
        else:
            port = next_free_port(state, CUSTOM_PORT_BASE)
    port = int(port)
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
        "remark": remark or f"{loc['flag']} {loc['name']} | {tpl['name']}",
        "enabled": bool(enabled),
        "auto": bool(auto),
        "flow": tpl.get("flow", ""),
        "method": tpl.get("method", ""),
        "serverName": "",
        "path": "",
        "hostHeader": "",
        "serviceName": "",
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

    if sec == "reality":
        priv, pub = crypto.keypair(urlsafe=True)
        dest = state["settings"].get("realityDest", "www.cloudflare.com:443")
        inb.update({
            "privateKey": priv, "publicKey": pub,
            "shortIds": ["", crypto.rand_hex(4)],
            "dest": dest, "serverName": dest.split(":")[0], "fingerprint": "chrome",
        })
    if inb["transport"] == "ws":
        inb["path"] = "/" + crypto.rand_hex(4)
    elif inb["transport"] == "httpupgrade":
        inb["path"] = "/" + crypto.rand_hex(4)
    elif inb["transport"] == "xhttp":
        inb["path"] = "/" + crypto.rand_hex(4)
        inb["mode"] = "auto"
    elif inb["transport"] == "grpc":
        inb["serviceName"] = crypto.rand_hex(4)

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
            if k in inb or k in ("remark", "enabled", "serverName", "path", "serviceName",
                                 "hostHeader", "mode", "dest", "fingerprint", "alpn",
                                 "obfs", "obfsPassword", "password"):
                inb[k] = v

    if with_client:
        local = loc["code"].lower()
        if auto:
            email = f"default@{local}-{tpl['id']}"
        else:
            email = str((overrides or {}).get("email") or f"{local}-{tpl['id']}@panel").strip()
        inb["clients"].append(new_client(inb, email, 0, state))

    state["inbounds"].append(inb)
    return inb


def ensure_defaults(state, location_id=None):
    """Auto-create every config type (template) for each enabled location."""
    created = 0
    for li, loc in enumerate(list(state["locations"])):
        if location_id and loc["id"] != location_id:
            continue
        if not loc.get("enabled", True):
            continue
        existing = {(i["locationId"], i["templateId"]) for i in state["inbounds"] if i.get("auto")}
        for ti, tpl in enumerate(TEMPLATES):
            if (loc["id"], tpl["id"]) in existing:
                continue
            port = next_free_port(state, AUTO_PORT_BASE + li * 100 + ti)
            new_inbound(state, tpl["id"], loc["id"], port=port, auto=True, enabled=True)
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
    created = 0
    if generate:
        created = ensure_defaults(state, lid)
    else:
        save(state)
    add_event(state, "LOCATIONS", f"Added location {loc['flag']} {loc['name']} ({code})" +
              (f" with {created} default configs" if created else ""))
    save(state)
    return loc, created
