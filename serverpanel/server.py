"""ServerPanel HTTP server: JSON API + subscription endpoints + static UI."""
import json
import mimetypes
import os
import platform
import re
import shutil
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from . import __version__, crypto, keepalive, links, store, xray
from .catalog import (CORE_LABEL, EXTRA_LOCATIONS, OUTBOUND_TYPES, TEMPLATE_MAP,
                      TEMPLATES, DEFAULT_TEMPLATES, DEFAULT_LOCATIONS, SHARED_PORT)
from .store import WEB_DIR, template_of

HOST_FALLBACK = "127.0.0.1"
_cpu_lock = threading.Lock()
_cpu_prev = {"idle": 0, "total": 0}


def _cpu_percent():
    try:
        with open("/proc/stat", "r") as fh:
            parts = [int(x) for x in fh.readline().split()[1:8]]
        idle = parts[3] + parts[4]
        total = sum(parts)
        with _cpu_lock:
            di = idle - _cpu_prev["idle"]
            dt = total - _cpu_prev["total"]
            _cpu_prev["idle"], _cpu_prev["total"] = idle, total
            if _cpu_prev["total"] == total and dt <= 0:
                return 0.0
            if dt <= 0:
                return 0.0
            pct = max(0.0, min(100.0, 100.0 * (1.0 - di / dt)))
            return round(pct, 1)
    except Exception:
        pass
    try:
        return round(min(100.0, os.getloadavg()[0] * 100.0 / (os.cpu_count() or 1)), 1)
    except Exception:
        return 0.0


def _mem_info():
    try:
        info = {}
        with open("/proc/meminfo", "r") as fh:
            for line in fh:
                k, v = line.split(":", 1)
                info[k] = int(v.strip().split()[0]) * 1024
        total = info.get("MemTotal", 0)
        avail = info.get("MemAvailable", info.get("MemFree", 0))
        used = max(0, total - avail)
        return {"total": total, "used": used, "percent": round(100.0 * used / total, 1) if total else 0}
    except Exception:
        return {"total": 0, "used": 0, "percent": 0}


def _uptime():
    try:
        with open("/proc/uptime", "r") as fh:
            return int(float(fh.read().split()[0]))
    except Exception:
        return 0


def _local_ips():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.3)
        s.connect(("8.8.8.8", 80))
        ips.add(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except Exception:
        pass
    return sorted(ips)


class Ctx:
    """Per-request helper context."""

    def __init__(self, handler):
        self.h = handler
        self.url = urlparse(handler.path)
        self.query = {k: v[0] for k, v in parse_qs(self.url.query).items()}
        host_header = handler.headers.get("Host") or "localhost"
        self.host_header = host_header
        self.fallback_host = re.sub(r":\d+$", "", host_header) or HOST_FALLBACK
        self.state = store.load()

    @property
    def base(self):
        sb = (self.state["settings"].get("subBase") or "").strip().rstrip("/")
        return sb or ("http://" + self.host_header)


class Handler(BaseHTTPRequestHandler):
    server_version = "ServerPanel/" + __version__
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        if os.environ.get("SP_ACCESS_LOG"):
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    # ----------------------------------------------------------- primitives
    def _send(self, code, body=b"", ctype="application/json; charset=utf-8", headers=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, obj, code=200, headers=None):
        self._send(code, json.dumps(obj, ensure_ascii=False), headers=headers)

    def _err(self, code, message):
        self._json({"ok": False, "error": message}, code)

    def _body(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return {}
        if length > 4 * 1024 * 1024:
            raise ValueError("body too large")
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def _authed(self):
        s = store.load()["settings"]
        expected = crypto.session_token(s["passwordHash"])
        auth = self.headers.get("Authorization", "")
        token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
        if not token:
            cookie = self.headers.get("Cookie", "")
            m = re.search(r"sp_session=([a-f0-9]+)", cookie)
            if m:
                token = m.group(1)
        return token and crypto.hmac.compare_digest(token, expected), expected

    def _require_auth(self):
        ok, _ = self._authed()
        if not ok:
            self._err(401, "unauthorized")
            return False
        return True

    # ------------------------------------------------------------ HTTP verbs
    def do_GET(self):
        self._handle("GET")

    def do_HEAD(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def do_PUT(self):
        self._handle("PUT")

    def do_DELETE(self):
        self._handle("DELETE")

    def _handle(self, method):
        try:
            self._dispatch(method)
        except BrokenPipeError:
            pass
        except Exception as exc:  # keep the server alive, report cleanly
            try:
                self._err(500, "internal error: %s" % exc)
            except Exception:
                pass

    # -------------------------------------------------------------- dispatch
    def _dispatch(self, method):
        ctx = Ctx(self)
        path = ctx.url.path

        # ---- public routes
        if method == "GET" and path.startswith("/sub/"):
            return self._subscription(ctx)
        if method == "GET" and path == "/api/session":
            ok, _ = self._authed()
            return self._json({"ok": True, "authenticated": bool(ok), "siteName": ctx.state["settings"]["siteName"],
                               "version": __version__})
        if method == "GET" and path == "/api/login-info":
            s = ctx.state["settings"]
            return self._json({"ok": True, "siteName": s["siteName"], "passwordHint": s["passwordHint"],
                               "version": __version__, "hostname": socket.gethostname()})
        if method == "POST" and path == "/api/login":
            return self._login(ctx)
        if method == "POST" and path == "/api/logout":
            return self._json({"ok": True}, headers={
                "Set-Cookie": "sp_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict"})
        if method == "GET" and not path.startswith("/api/"):
            return self._static(path)

        if not self._require_auth():
            return

        # ---- authenticated routes
        if method == "GET" and path == "/api/overview":
            return self._overview(ctx)
        if method == "GET" and path == "/api/templates":
            return self._json({"ok": True, "templates": TEMPLATES, "outboundTypes": OUTBOUND_TYPES,
                               "coreLabels": CORE_LABEL, "sharedPort": SHARED_PORT,
                               "defaultTemplates": [t["id"] for t in DEFAULT_TEMPLATES]})
        if method == "GET" and path == "/api/locations":
            return self._locations(ctx)
        if method == "GET" and path == "/api/inbounds":
            return self._inbounds(ctx)
        if method == "GET" and path == "/api/clients":
            return self._clients(ctx)
        if method == "GET" and path == "/api/configs":
            return self._configs(ctx)
        if method == "GET" and path == "/api/settings":
            return self._settings_get(ctx)
        if method == "GET" and path == "/api/logs":
            return self._json({"ok": True, "events": ctx.state["events"][:120]})
        if method == "GET" and path == "/api/xray/status":
            return self._json({"ok": True, "status": xray.manager.status(ctx.state)})
        if method == "GET" and path == "/api/xray/config":
            cfg = xray.manager.build_config(ctx.state)
            return self._json({"ok": True, "config": cfg})
        if method == "GET" and path == "/api/keepalive/status":
            return self._json({"ok": True, "status": keepalive.status()})
        if method == "GET" and path == "/api/export":
            fmt = ctx.query.get("format", "base64")
            body, ctype = links.build_subscription(ctx.state, "__all__", fmt, ctx.fallback_host)
            fname = {"base64": "serverpanel-sub.txt", "clash": "serverpanel-clash.yaml",
                     "singbox": "serverpanel-singbox.json"}.get(fmt, "serverpanel-sub.txt")
            return self._send(200, body, ctype, {"Content-Disposition": f'attachment; filename="{fname}"'})

        m = re.match(r"^/api/inbounds/([a-z0-9_]+)/link$", path)
        if method == "GET" and m:
            return self._inbound_link(ctx, m.group(1))
        m = re.match(r"^/api/inbounds/([a-z0-9_]+)/server-config$", path)
        if method == "GET" and m:
            inb = store.get_inbound(ctx.state, m.group(1))
            if not inb:
                return self._err(404, "inbound not found")
            fname, text = links.external_server_config(ctx.state, inb)
            if not text:
                return self._json({"ok": True, "file": None, "text": "This protocol runs natively on Xray-core."})
            return self._json({"ok": True, "file": fname, "text": text})

        if method == "POST" and path == "/api/inbounds":
            return self._create_inbound(ctx)
        m = re.match(r"^/api/inbounds/([a-z0-9_]+)$", path)
        if m:
            if method == "PUT":
                return self._update_inbound(ctx, m.group(1))
            if method == "DELETE":
                return self._delete_inbound(ctx, m.group(1))
        m = re.match(r"^/api/inbounds/([a-z0-9_]+)/toggle$", path)
        if method == "POST" and m:
            return self._toggle_inbound(ctx, m.group(1))
        m = re.match(r"^/api/inbounds/([a-z0-9_]+)/clients$", path)
        if method == "POST" and m:
            return self._add_client(ctx, m.group(1))
        m = re.match(r"^/api/inbounds/([a-z0-9_]+)/clients/([a-z0-9_]+)$", path)
        if m:
            if method == "PUT":
                return self._update_client(ctx, m.group(1), m.group(2))
            if method == "DELETE":
                return self._delete_client(ctx, m.group(1), m.group(2))
        m = re.match(r"^/api/inbounds/([a-z0-9_]+)/clients/([a-z0-9_]+)/(toggle|reset)$", path)
        if method == "POST" and m:
            return self._client_action(ctx, m.group(1), m.group(2), m.group(3))

        if method == "POST" and path == "/api/locations":
            return self._create_location(ctx)
        m = re.match(r"^/api/locations/([a-z0-9_]+)$", path)
        if m:
            if method == "PUT":
                return self._update_location(ctx, m.group(1))
            if method == "DELETE":
                return self._delete_location(ctx, m.group(1))
        m = re.match(r"^/api/locations/([a-z0-9_]+)/toggle$", path)
        if method == "POST" and m:
            return self._toggle_location(ctx, m.group(1))

        if method == "POST" and path == "/api/defaults/generate":
            body = self._body()
            created = store.ensure_defaults(ctx.state, body.get("locationId") or None)
            if created:
                store.add_event(ctx.state, "CONFIGS", f"Auto-generated {created} default configs")
                store.save(ctx.state)
                xray.manager.sync(ctx.state)
            return self._json({"ok": True, "created": created})

        if method == "PUT" and path == "/api/settings":
            return self._settings_put(ctx)

        if method == "POST" and path in ("/api/xray/start", "/api/xray/stop", "/api/xray/restart"):
            return self._xray_action(ctx, path.rsplit("/", 1)[-1])

        if method == "POST" and path.startswith("/api/keepalive/"):
            return self._keepalive_action(ctx, path.rsplit("/", 1)[-1])

        if method == "POST" and path == "/api/terminal":
            return self._terminal(ctx)

        return self._err(404, "not found")

    # -------------------------------------------------------------- handlers
    def _login(self, ctx):
        body = self._body()
        s = ctx.state["settings"]
        pw = str(body.get("password") or "")
        digest, _ = crypto.hash_password(pw, s["passwordSalt"])
        if not crypto.hmac.compare_digest(digest, s["passwordHash"]):
            time.sleep(0.4)
            store.add_event(ctx.state, "SECURITY", "Failed login attempt")
            store.save(ctx.state)
            return self._err(401, "Wrong password")
        token = crypto.session_token(s["passwordHash"])
        store.add_event(ctx.state, "SECURITY", "Admin logged in")
        store.save(ctx.state)
        return self._json({"ok": True, "token": token}, headers={
            "Set-Cookie": f"sp_session={token}; Path=/; HttpOnly; SameSite=Strict"})

    def _subscription(self, ctx):
        path = ctx.url.path
        fmt = ctx.query.get("format", "base64").lower()
        if fmt in ("clash", "mihomo", "yaml"):
            fmt = "clash"
        elif fmt in ("singbox", "sing-box", "json"):
            fmt = "singbox"
        elif fmt in ("v2ray", "base64", "txt", "raw", "links"):
            fmt = "base64"
        if path.startswith("/sub/all/"):
            token = path[len("/sub/all/"):].strip("/")
            if not crypto.hmac.compare_digest(token, ctx.state["settings"]["subToken"]):
                return self._send(403, "forbidden", "text/plain; charset=utf-8")
            sub_id = "__all__"
        else:
            sub_id = path[len("/sub/"):].strip("/").split(".")[0]
        body, ctype = links.build_subscription(ctx.state, sub_id, fmt, ctx.fallback_host)
        if fmt == "base64" and sub_id != "__all__":
            if not links.client_inbounds(ctx.state, sub_id):
                return self._send(404, "subscription not found", "text/plain; charset=utf-8")
        headers = {"Content-Disposition": f'inline; filename="serverpanel-{sub_id[:8]}"',
                   "Profile-Title": "ServerPanel", "Profile-Update-Interval": "12"}
        return self._send(200, body, ctype, headers)

    def _static(self, path):
        if path in ("/", "/index.html"):
            rel = "index.html"
        else:
            rel = path.lstrip("/")
        full = os.path.normpath(os.path.join(WEB_DIR, rel))
        if not full.startswith(os.path.normpath(WEB_DIR)) or not os.path.isfile(full):
            return self._send(404, "not found", "text/plain; charset=utf-8")
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        with open(full, "rb") as fh:
            data = fh.read()
        return self._send(200, data, ctype)

    # ------------------------------------------------------------- overview
    def _overview(self, ctx):
        st = ctx.state
        try:
            xray.manager.query_stats(st)
        except Exception:
            pass
        xs = xray.manager.status(st)
        ks = keepalive.status()
        enabled_inb = [i for i in st["inbounds"] if i.get("enabled", True)]
        clients = [c for i in st["inbounds"] for c in i["clients"]]
        families = [
            ("VLESS", ("vless",)), ("VMess", ("vmess",)), ("Trojan", ("trojan",)),
            ("Shadowsocks", ("shadowsocks",)), ("WireGuard", ("wireguard",)),
            ("Hysteria2/TUIC/AnyTLS", ("hysteria2", "tuic", "anytls")),
            ("SOCKS/HTTP/Naive", ("socks", "http", "naive")), ("MTProto/SSH", ("mtproto", "ssh")),
        ]
        by_proto = []
        for label, protos in families:
            cnt = sum(1 for i in st["inbounds"] for c in i["clients"] if i["protocol"] in protos)
            by_proto.append({"label": label, "value": cnt})
        total_traffic = sum((c.get("up", 0) or 0) + (c.get("down", 0) or 0) for c in clients)
        try:
            du = shutil.disk_usage(store.DATA_DIR)
            disk = {"total": du.total, "used": du.used, "percent": round(100.0 * du.used / du.total, 1) if du.total else 0}
        except Exception:
            disk = {"total": 0, "used": 0, "percent": 0}
        return self._json({
            "ok": True,
            "counts": {
                "locations": len(st["locations"]),
                "locationsEnabled": sum(1 for l in st["locations"] if l.get("enabled", True)),
                "inbounds": len(st["inbounds"]),
                "inboundsEnabled": len(enabled_inb),
                "xrayInbounds": sum(1 for i in enabled_inb if i.get("core") == "xray"),
                "clients": len(clients),
                "clientsEnabled": sum(1 for c in clients if c.get("enabled", True)),
                "configs": sum(1 for i in st["inbounds"] for c in i["clients"] if c.get("enabled", True) and i.get("enabled", True)),
                "templates": len(TEMPLATES),
                "protocols": len({t["protocol"] for t in TEMPLATES}),
                "traffic": total_traffic,
            },
            "system": {
                "cpu": _cpu_percent(),
                "load": [round(x, 2) for x in (os.getloadavg() if hasattr(os, "getloadavg") else (0, 0, 0))],
                "cpuCount": os.cpu_count() or 1,
                "mem": _mem_info(),
                "disk": disk,
                "uptime": _uptime(),
                "hostname": socket.gethostname(),
                "platform": platform.platform(),
                "python": platform.python_version(),
                "ips": _local_ips(),
                "panelPort": getattr(self.server, "panel_port", 2083),
            },
            "xray": xs,
            "keepalive": {k: ks[k] for k in ("running", "boxName", "interval", "enabled", "hasKey")},
            "byProtocol": by_proto,
            "events": st["events"][:14],
            "host": store.gateway_host(st) or ctx.fallback_host,
            "gateway": {"enabled": store.gateway_mode(st), "host": store.gateway_host(st),
                        "port": int(st["settings"].get("gatewayPort") or 0)},
            "subBase": ctx.base,
        })

    # ------------------------------------------------------------- locations
    def _loc_payload(self, st, loc):
        configs = sum(len(i["clients"]) for i in st["inbounds"] if i["locationId"] == loc["id"])
        inbounds = sum(1 for i in st["inbounds"] if i["locationId"] == loc["id"])
        d = dict(loc)
        d["configCount"] = configs
        d["inboundCount"] = inbounds
        return d

    def _locations(self, ctx):
        st = ctx.state
        return self._json({
            "ok": True,
            "locations": [self._loc_payload(st, l) for l in st["locations"]],
            "catalog": [{"code": c, "name": n, "flag": f} for c, n, f in DEFAULT_LOCATIONS + EXTRA_LOCATIONS],
            "defaultsCode": [c for c, _, _ in DEFAULT_LOCATIONS],
        })

    def _create_location(self, ctx):
        st = ctx.state
        body = self._body()
        try:
            loc, created = store.add_location(st, body, generate=body.get("generate", True))
        except ValueError as exc:
            return self._err(400, str(exc))
        xray.manager.sync(st)
        return self._json({"ok": True, "location": self._loc_payload(st, loc), "created": created})

    def _update_location(self, ctx, loc_id):
        st = ctx.state
        loc = store.get_location(st, loc_id)
        if not loc:
            return self._err(404, "location not found")
        body = self._body()
        for k in ("name", "flag", "endpoint", "sni"):
            if k in body:
                loc[k] = str(body[k]).strip()
        if "code" in body and str(body["code"]).strip():
            loc["code"] = str(body["code"]).strip().upper()
        if "enabled" in body:
            loc["enabled"] = bool(body["enabled"])
        if "outbound" in body and isinstance(body["outbound"], dict):
            ob = loc.setdefault("outbound", {})
            for k in ("type", "address", "user", "pass"):
                if k in body["outbound"]:
                    ob[k] = str(body["outbound"][k]).strip()
            if "port" in body["outbound"]:
                try:
                    ob["port"] = int(body["outbound"]["port"] or 0)
                except (TypeError, ValueError):
                    ob["port"] = 0
        loc["builtin"] = loc.get("builtin", False)
        store.add_event(st, "LOCATIONS", f"Updated location {loc['flag']} {loc['name']}")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True, "location": self._loc_payload(st, loc)})

    def _toggle_location(self, ctx, loc_id):
        st = ctx.state
        loc = store.get_location(st, loc_id)
        if not loc:
            return self._err(404, "location not found")
        loc["enabled"] = not loc.get("enabled", True)
        store.add_event(st, "LOCATIONS", f"{'Enabled' if loc['enabled'] else 'Disabled'} location {loc['flag']} {loc['name']}")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True, "location": self._loc_payload(st, loc)})

    def _delete_location(self, ctx, loc_id):
        st = ctx.state
        loc = store.get_location(st, loc_id)
        if not loc:
            return self._err(404, "location not found")
        removed = sum(1 for i in st["inbounds"] if i["locationId"] == loc_id)
        st["inbounds"] = [i for i in st["inbounds"] if i["locationId"] != loc_id]
        st["locations"] = [l for l in st["locations"] if l["id"] != loc_id]
        if st["settings"].get("defaultLocation") == loc_id:
            st["settings"]["defaultLocation"] = st["locations"][0]["id"] if st["locations"] else ""
        store.add_event(st, "LOCATIONS", f"Deleted location {loc['flag']} {loc['name']} and {removed} configs")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True, "removedInbounds": removed})

    # -------------------------------------------------------------- inbounds
    def _inbound_payload(self, st, inb):
        tpl = template_of(inb)
        loc = store.get_location(st, inb["locationId"]) or {}
        clients = inb.get("clients", [])
        return {
            "id": inb["id"], "templateId": inb["templateId"], "template": tpl["name"],
            "protocol": inb["protocol"], "transport": inb["transport"], "security": inb["security"],
            "core": inb["core"], "coreLabel": CORE_LABEL.get(inb["core"], inb["core"]),
            "port": inb["port"], "locationId": inb["locationId"], "locationName": loc.get("name", "?"),
            "flag": loc.get("flag", "🌐"), "code": loc.get("code", "??"),
            "remark": inb.get("remark") or f"{loc.get('flag', '')} {loc.get('name', '')} | {tpl['name']}",
            "enabled": bool(inb.get("enabled", True)), "auto": bool(inb.get("auto")),
            "share443": bool(store.is_shared_inbound(inb)),
            "route": TEMPLATE_MAP.get(inb["templateId"], {}).get("route", ""),
            "note": TEMPLATE_MAP.get(inb["templateId"], {}).get("note", ""),
            "multiUser": bool(tpl.get("multiUser")),
            "clientCount": len(clients),
            "clientsEnabled": sum(1 for c in clients if c.get("enabled", True)),
            "up": sum(c.get("up", 0) or 0 for c in clients),
            "down": sum(c.get("down", 0) or 0 for c in clients),
            "flow": inb.get("flow", ""), "method": inb.get("method", ""),
            "serverName": inb.get("serverName", ""), "path": inb.get("path", ""),
            "hostHeader": inb.get("hostHeader", ""), "serviceName": inb.get("serviceName", ""),
            "mode": inb.get("mode", ""), "dest": inb.get("dest", ""),
            "fingerprint": inb.get("fingerprint", ""), "alpn": inb.get("alpn", ""),
            "obfs": inb.get("obfs", ""), "obfsPassword": inb.get("obfsPassword", ""),
        }

    def _inbounds(self, ctx):
        st = ctx.state
        try:
            xray.manager.query_stats(st)
        except Exception:
            pass
        q = (ctx.query.get("q") or "").lower()
        loc_f = ctx.query.get("locationId") or ""
        proto_f = ctx.query.get("protocol") or ""
        out = []
        for inb in st["inbounds"]:
            if loc_f and inb["locationId"] != loc_f:
                continue
            if proto_f and inb["protocol"] != proto_f:
                continue
            p = self._inbound_payload(st, inb)
            if q and q not in p["remark"].lower() and q not in p["protocol"] and q not in p["template"].lower() and q not in str(p["port"]):
                continue
            out.append(p)
        return self._json({"ok": True, "inbounds": out, "total": len(st["inbounds"])})

    def _create_inbound(self, ctx):
        st = ctx.state
        body = self._body()
        tid = body.get("templateId")
        lid = body.get("locationId") or st["settings"].get("defaultLocation")
        if tid not in TEMPLATE_MAP:
            return self._err(400, "unknown templateId")
        if not store.get_location(st, lid):
            return self._err(400, "unknown locationId")
        overrides = {}
        for k in ("serverName", "path", "hostHeader", "serviceName", "mode", "dest",
                  "fingerprint", "alpn", "obfs", "obfsPassword"):
            if body.get(k) not in (None, ""):
                overrides[k] = str(body[k]).strip()
        try:
            port = int(body.get("port") or 0)
        except (TypeError, ValueError):
            port = 0
        try:
            inb = store.new_inbound(
                st, tid, lid, port=port or None, remark=str(body.get("remark") or "").strip(),
                enabled=body.get("enabled", True), auto=False, overrides=overrides,
            )
        except ValueError as exc:
            return self._err(400, str(exc))
        email = str(body.get("email") or "").strip()
        if email:
            inb["clients"][0]["email"] = email
        loc = store.get_location(st, lid)
        tpl = TEMPLATE_MAP[tid]
        store.add_event(st, "INBOUNDS", f"Created {tpl['name']} on port {inb['port']} ({loc['flag']} {loc['name']})")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True, "inbound": self._inbound_payload(st, inb)})

    def _update_inbound(self, ctx, inbound_id):
        st = ctx.state
        inb = store.get_inbound(st, inbound_id)
        if not inb:
            return self._err(404, "inbound not found")
        body = self._body()
        if "port" in body:
            try:
                new_port = int(body["port"])
            except (TypeError, ValueError):
                return self._err(400, "invalid port")
            if template_of(inb).get("share443"):
                new_port = SHARED_PORT
            if not (1 <= new_port <= 65535):
                return self._err(400, "port out of range")
            if new_port != inb["port"] and new_port in store._used_ports(st, ignore_id=inbound_id):
                return self._err(400, f"port {new_port} is already used")
            if new_port != inb["port"] and new_port == SHARED_PORT:
                return self._err(400, "port 443 is reserved for the shared configs")
            inb["port"] = new_port
        if "locationId" in body and store.get_location(st, body["locationId"]):
            inb["locationId"] = body["locationId"]
        if "remark" in body:
            inb["remark"] = str(body["remark"]).strip()
        if "enabled" in body:
            inb["enabled"] = bool(body["enabled"])
        for k in ("serverName", "path", "hostHeader", "serviceName", "mode", "dest",
                  "fingerprint", "alpn", "obfs", "obfsPassword", "flow"):
            if k in body:
                inb[k] = str(body[k] if body[k] is not None else "").strip()
        store.add_event(st, "INBOUNDS", f"Updated inbound {inb['remark']} (port {inb['port']})")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True, "inbound": self._inbound_payload(st, inb)})

    def _delete_inbound(self, ctx, inbound_id):
        st = ctx.state
        inb = store.get_inbound(st, inbound_id)
        if not inb:
            return self._err(404, "inbound not found")
        st["inbounds"] = [i for i in st["inbounds"] if i["id"] != inbound_id]
        store.add_event(st, "INBOUNDS", f"Deleted inbound {inb['remark']} (port {inb['port']})")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True})

    def _toggle_inbound(self, ctx, inbound_id):
        st = ctx.state
        inb = store.get_inbound(st, inbound_id)
        if not inb:
            return self._err(404, "inbound not found")
        inb["enabled"] = not inb.get("enabled", True)
        store.add_event(st, "INBOUNDS", f"{'Enabled' if inb['enabled'] else 'Disabled'} inbound {inb['remark']}")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True, "inbound": self._inbound_payload(st, inb)})

    def _inbound_link(self, ctx, inbound_id):
        st = ctx.state
        inb = store.get_inbound(st, inbound_id)
        if not inb:
            return self._err(404, "inbound not found")
        cl = None
        if ctx.query.get("clientId"):
            cl = next((c for c in inb["clients"] if c["id"] == ctx.query["clientId"]), None)
        cl = cl or (inb["clients"][0] if inb["clients"] else None)
        if not cl:
            return self._err(404, "no client in this inbound")
        entry = links.config_entry(st, inb, cl, ctx.fallback_host)
        entry["subUrl"] = f"{ctx.base}/sub/{cl['subId']}?format=base64"
        entry["clashUrl"] = f"{ctx.base}/sub/{cl['subId']}?format=clash"
        entry["singboxUrl"] = f"{ctx.base}/sub/{cl['subId']}?format=singbox"
        if inb["core"] == "external":
            fname, text = links.external_server_config(st, inb)
            entry["serverConfig"] = {"file": fname, "text": text}
        return self._json({"ok": True, "config": entry})

    # --------------------------------------------------------------- clients
    def _clients(self, ctx):
        st = ctx.state
        try:
            xray.manager.query_stats(st)
        except Exception:
            pass
        q = (ctx.query.get("q") or "").lower()
        loc_f = ctx.query.get("locationId") or ""
        out = []
        for inb in st["inbounds"]:
            if loc_f and inb["locationId"] != loc_f:
                continue
            tpl = template_of(inb)
            loc = store.get_location(st, inb["locationId"]) or {"flag": "🌐", "name": "?", "code": "??"}
            for cl in inb["clients"]:
                if q and q not in cl.get("email", "").lower() and q not in tpl["name"].lower() and q not in inb["protocol"]:
                    continue
                entry = {
                    "id": cl["id"], "inboundId": inb["id"], "email": cl.get("email", ""),
                    "templateId": inb["templateId"], "template": tpl["name"],
                    "protocol": inb["protocol"], "transport": inb["transport"], "security": inb["security"],
                    "core": inb["core"], "port": inb["port"], "locationId": inb["locationId"],
                    "locationName": loc["name"], "flag": loc["flag"], "code": loc["code"],
                    "enabled": bool(cl.get("enabled", True)), "inboundEnabled": bool(inb.get("enabled", True)),
                    "multiUser": bool(tpl.get("multiUser")),
                    "totalGB": cl.get("totalGB", 0) or 0, "expiryTime": cl.get("expiryTime", 0) or 0,
                    "limitIp": cl.get("limitIp", 0) or 0,
                    "up": cl.get("up", 0) or 0, "down": cl.get("down", 0) or 0,
                    "subId": cl.get("subId", ""),
                    "subUrl": f"{ctx.base}/sub/{cl.get('subId', '')}?format=base64",
                    "clashUrl": f"{ctx.base}/sub/{cl.get('subId', '')}?format=clash",
                    "singboxUrl": f"{ctx.base}/sub/{cl.get('subId', '')}?format=singbox",
                    "remark": links.config_remark(inb, cl, loc),
                }
                out.append(entry)
        return self._json({"ok": True, "clients": out, "total": len(out), "subBase": ctx.base})

    def _add_client(self, ctx, inbound_id):
        st = ctx.state
        inb = store.get_inbound(st, inbound_id)
        if not inb:
            return self._err(404, "inbound not found")
        tpl = template_of(inb)
        if not tpl.get("multiUser", False):
            return self._err(400, f"{tpl['name']} is a single-user protocol; create another inbound for another client")
        body = self._body()
        email = str(body.get("email") or "").strip()
        if not email:
            loc = store.get_location(st, inb["locationId"]) or {"code": "xx"}
            email = f"{loc['code'].lower()}-{tpl['id']}-{len(inb['clients']) + 1}@panel"
        if any(c.get("email") == email for c in inb["clients"]):
            return self._err(400, "a client with this email already exists in this inbound")
        cl = store.new_client(inb, email, len(inb["clients"]), st)
        for k in ("totalGB", "expiryTime", "limitIp"):
            if k in body:
                try:
                    cl[k] = int(body[k] or 0)
                except (TypeError, ValueError):
                    pass
        inb["clients"].append(cl)
        store.add_event(st, "CLIENTS", f"Added client {email} to {inb['remark']}")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True, "clientId": cl["id"], "email": email})

    def _update_client(self, ctx, inbound_id, client_id):
        st = ctx.state
        inb = store.get_inbound(st, inbound_id)
        if not inb:
            return self._err(404, "inbound not found")
        cl = next((c for c in inb["clients"] if c["id"] == client_id), None)
        if not cl:
            return self._err(404, "client not found")
        body = self._body()
        if "email" in body and str(body["email"]).strip():
            new_email = str(body["email"]).strip()
            if new_email != cl["email"] and any(c.get("email") == new_email for c in inb["clients"]):
                return self._err(400, "email already exists in this inbound")
            cl["email"] = new_email
        for k in ("totalGB", "expiryTime", "limitIp"):
            if k in body:
                try:
                    cl[k] = int(body[k] or 0)
                except (TypeError, ValueError):
                    pass
        if "enabled" in body:
            cl["enabled"] = bool(body["enabled"])
        store.add_event(st, "CLIENTS", f"Updated client {cl['email']}")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True})

    def _delete_client(self, ctx, inbound_id, client_id):
        st = ctx.state
        inb = store.get_inbound(st, inbound_id)
        if not inb:
            return self._err(404, "inbound not found")
        cl = next((c for c in inb["clients"] if c["id"] == client_id), None)
        if not cl:
            return self._err(404, "client not found")
        if not template_of(inb).get("multiUser", False) or len(inb["clients"]) <= 1:
            return self._err(400, "single-user protocol: delete the whole inbound instead")
        inb["clients"] = [c for c in inb["clients"] if c["id"] != client_id]
        store.add_event(st, "CLIENTS", f"Deleted client {cl['email']}")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True})

    def _client_action(self, ctx, inbound_id, client_id, action):
        st = ctx.state
        inb = store.get_inbound(st, inbound_id)
        if not inb:
            return self._err(404, "inbound not found")
        cl = next((c for c in inb["clients"] if c["id"] == client_id), None)
        if not cl:
            return self._err(404, "client not found")
        if action == "toggle":
            cl["enabled"] = not cl.get("enabled", True)
            store.add_event(st, "CLIENTS", f"{'Enabled' if cl['enabled'] else 'Disabled'} client {cl['email']}")
        elif action == "reset":
            cl["up"] = 0
            cl["down"] = 0
            store.add_event(st, "CLIENTS", f"Reset traffic for {cl['email']}")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True})

    # --------------------------------------------------------------- configs
    def _configs(self, ctx):
        st = ctx.state
        filters = {"locationId": ctx.query.get("locationId") or "",
                   "protocol": ctx.query.get("protocol") or "",
                   "templateId": ctx.query.get("templateId") or "",
                   "q": ctx.query.get("q") or ""}
        entries = links.all_configs(st, ctx.fallback_host, filters)
        for e in entries:
            e["subUrl"] = f"{ctx.base}/sub/{e['subId']}?format=base64"
            e["clashUrl"] = f"{ctx.base}/sub/{e['subId']}?format=clash"
            e["singboxUrl"] = f"{ctx.base}/sub/{e['subId']}?format=singbox"
        gw_mode = store.gateway_mode(st)
        return self._json({"ok": True, "configs": entries, "total": len(entries),
                           "subBase": ctx.base, "allSubUrl": f"{ctx.base}/sub/all/{st['settings']['subToken']}",
                           "gatewayHost": store.gateway_host(st) or "", "gatewayMode": gw_mode,
                           "defaultsEnabled": sum(1 for i in st["inbounds"] if i.get("auto") and store.is_shared_inbound(i)),
                           "expectedDefaults": len(store.gateway_templates()) if gw_mode else len(DEFAULT_TEMPLATES)})

    # -------------------------------------------------------------- settings
    def _settings_get(self, ctx):
        s = ctx.state["settings"]
        return self._json({"ok": True, "settings": {
            "siteName": s["siteName"], "host": s["host"], "subBase": s["subBase"],
            "passwordHint": s["passwordHint"], "subToken": s["subToken"],
            "tlsCert": s["tlsCert"], "tlsKey": s["tlsKey"], "xrayBin": s["xrayBin"],
            "xrayApiPort": s["xrayApiPort"], "realityDest": s["realityDest"],
            "gatewayHost": s.get("gatewayHost", ""), "gatewayPort": s.get("gatewayPort", 0),
            "defaultLocation": s["defaultLocation"],
        }, "locations": [{"id": l["id"], "name": l["name"], "flag": l["flag"]} for l in ctx.state["locations"]],
            "subBase": ctx.base})

    def _settings_put(self, ctx):
        st = ctx.state
        s = st["settings"]
        body = self._body()
        for k in ("siteName", "host", "subBase", "xrayBin", "realityDest", "defaultLocation"):
            if k in body:
                s[k] = str(body[k] if body[k] is not None else "").strip()
        if "xrayApiPort" in body:
            try:
                s["xrayApiPort"] = int(body["xrayApiPort"])
            except (TypeError, ValueError):
                pass
        if "gatewayHost" in body:
            gh = str(body["gatewayHost"] or "").strip()
            gh = gh.split("://")[-1].split("/")[0]
            s["gatewayHost"] = gh
        if "gatewayPort" in body:
            try:
                gp = int(body["gatewayPort"] or 0)
            except (TypeError, ValueError):
                return self._err(400, "invalid gateway port")
            if gp and not (1024 <= gp <= 65535):
                return self._err(400, "gateway port must be between 1024 and 65535")
            if gp and gp == getattr(self.server, "panel_port", 0):
                return self._err(400, "gateway port must differ from the panel port")
            s["gatewayPort"] = gp
        if body.get("rotateSubToken"):
            s["subToken"] = __import__("secrets").token_hex(16)
        new_token = None
        if body.get("password"):
            pw = str(body["password"])
            if len(pw) < 4:
                return self._err(400, "password must be at least 4 characters")
            s["passwordHash"], s["passwordSalt"] = crypto.hash_password(pw)
            s["passwordHint"] = str(body.get("passwordHint") or "Set by admin").strip()
            new_token = crypto.session_token(s["passwordHash"])
            store.add_event(st, "SECURITY", "Admin password changed")
        elif "passwordHint" in body:
            s["passwordHint"] = str(body["passwordHint"]).strip()
        gw_changed = store.apply_gateway(st)
        if gw_changed:
            store.add_event(st, "INBOUNDS", f"Config set updated for {'gateway' if store.gateway_mode(st) else 'port 443'} mode")
        store.add_event(st, "CONTROL", "Panel settings updated")
        store.save(st)
        xray.manager.sync(st)
        return self._json({"ok": True, "token": new_token})

    # ------------------------------------------------------------------ xray
    def _xray_action(self, ctx, action):
        st = ctx.state
        if action == "start":
            ok = xray.manager.start(st)
            store.add_event(st, "XRAY", "Xray started" if ok else "Xray start failed: " + xray.manager.last_error[:140])
        elif action == "stop":
            xray.manager.stop()
            ok = True
            store.add_event(st, "XRAY", "Xray stopped")
        else:
            xray.manager.write_config(st)
            ok = xray.manager.restart(st)
            store.add_event(st, "XRAY", "Xray restarted" if ok else "Xray restart failed: " + xray.manager.last_error[:140])
        store.save(st)
        return self._json({"ok": bool(ok), "status": xray.manager.status(st),
                           "error": None if ok else (xray.manager.last_error or "Xray unavailable")})

    # ------------------------------------------------------------- keepalive
    def _keepalive_action(self, ctx, action):
        body = self._body()
        if action == "configure":
            st = keepalive.configure(api_key=body.get("apiKey"), box_name=body.get("boxName"),
                                     interval=body.get("interval"))
            running = keepalive._alive(keepalive._pid())
            if running and body.get("restart", True):
                keepalive.restart()
            status = keepalive.status()
            return self._json({"ok": True, "status": status})
        if action == "start":
            ok, msg = keepalive.start()
            if not ok:
                return self._json({"ok": False, "error": msg, "status": keepalive.status()}, 400)
            return self._json({"ok": True, "status": keepalive.status()})
        if action == "stop":
            keepalive.stop()
            return self._json({"ok": True, "status": keepalive.status()})
        if action == "restart":
            keepalive.stop(keep_enabled=True)
            ok, msg = keepalive.start()
            if not ok:
                return self._json({"ok": False, "error": msg, "status": keepalive.status()}, 400)
            return self._json({"ok": True, "status": keepalive.status()})
        if action == "log":
            return self._json({"ok": True, "log": keepalive.log_tail(200)})
        return self._err(404, "not found")

    # -------------------------------------------------------------- terminal
    def _terminal(self, ctx):
        body = self._body()
        raw = str(body.get("cmd") or "").strip()
        cmd = " ".join(raw.upper().split())
        st = ctx.state
        if cmd in ("", "HELP", "?"):
            out = ("SERVERPANEL COMMAND SHELL\n"
                   "Commands: STATUS, OVERVIEW, INBOUNDS, CLIENTS, LOCATIONS, CONFIGS, XRAY STATUS, "
                   "XRAY LOG, XRAY RESTART, XRAY START, XRAY STOP, KEEPALIVE STATUS, KEEPALIVE START, "
                   "KEEPALIVE STOP, KEEPALIVE LOG, IP, UNAME, UPTIME, DATE, HOSTNAME, DF, CLS")
            return self._json({"ok": True, "output": out, "clear": False})
        if cmd == "CLS":
            return self._json({"ok": True, "output": "", "clear": True})
        if cmd in ("STATUS", "OVERVIEW"):
            xs = xray.manager.status(st)
            ks = keepalive.status()
            clients = sum(len(i["clients"]) for i in st["inbounds"])
            out = (f"Panel    : ServerPanel {__version__}\n"
                   f"Locations: {len(st['locations'])} ({sum(1 for l in st['locations'] if l.get('enabled', True))} enabled)\n"
                   f"Inbounds : {len(st['inbounds'])} ({sum(1 for i in st['inbounds'] if i.get('enabled', True))} enabled)\n"
                   f"Clients  : {clients}\n"
                   f"Xray     : {'RUNNING pid ' + str(xs['pid']) if xs['running'] else ('STOPPED (binary installed)' if xs['installed'] else 'NOT INSTALLED (panel-only mode)')}\n"
                   f"Keepalive: {'RUNNING pid ' + str(ks['pid']) if ks['running'] else 'stopped'} | box: {ks['boxName'] or '-'}")
            return self._json({"ok": True, "output": out, "clear": False})
        if cmd == "INBOUNDS":
            lines = [f"{'PORT':<6} {'PROTO':<12} {'LOC':<4} {'ON':<3} REMARK" for _ in range(1)]
            for inb in st["inbounds"][:60]:
                loc = store.get_location(st, inb["locationId"]) or {"code": "??"}
                lines.append(f"{inb['port']:<6} {inb['protocol'][:12]:<12} {loc['code']:<4} {'on' if inb.get('enabled', True) else 'off':<3} {inb.get('remark', '')}")
            if len(st["inbounds"]) > 60:
                lines.append(f"... and {len(st['inbounds']) - 60} more")
            return self._json({"ok": True, "output": "\n".join(lines), "clear": False})
        if cmd == "CLIENTS":
            rows = [(i, c) for i in st["inbounds"] for c in i["clients"]][:60]
            lines = [f"{'EMAIL':<36} {'PROTO':<10} {'STATE':<6} UP/DOWN"]
            for inb, cl in rows:
                lines.append(f"{cl.get('email', '')[:36]:<36} {inb['protocol'][:10]:<10} {'on' if cl.get('enabled', True) else 'off':<6} {cl.get('up', 0) + cl.get('down', 0)}")
            return self._json({"ok": True, "output": "\n".join(lines), "clear": False})
        if cmd == "LOCATIONS":
            lines = [f"{'CODE':<6} {'FLAG':<4} {'STATE':<5} {'CONFIGS':<7} {'OUTBOUND':<9} NAME"]
            for l in st["locations"]:
                cnt = sum(len(i["clients"]) for i in st["inbounds"] if i["locationId"] == l["id"])
                lines.append(f"{l['code']:<6} {l['flag']:<4} {'on' if l.get('enabled', True) else 'off':<5} {cnt:<7} {l.get('outbound', {}).get('type', 'direct'):<9} {l['name']}")
            return self._json({"ok": True, "output": "\n".join(lines), "clear": False})
        if cmd == "CONFIGS":
            cfg = xray.manager.build_config(st)
            out = (f"Xray inbounds : {len(cfg['inbounds']) - 1}\n"
                   f"Xray outbounds: {len(cfg['outbounds'])}\n"
                   f"Panel configs : {sum(len(i['clients']) for i in st['inbounds'])}\n"
                   f"Config file   : {xray.CONFIG_FILE}")
            return self._json({"ok": True, "output": out, "clear": False})
        if cmd == "XRAY STATUS":
            return self._json({"ok": True, "output": json.dumps(xray.manager.status(st), indent=2), "clear": False})
        if cmd == "XRAY LOG":
            return self._json({"ok": True, "output": xray.manager.log_tail(30) or "(no log yet)", "clear": False})
        if cmd in ("XRAY RESTART", "XRAY START", "XRAY STOP"):
            resp = self._xray_action(ctx, cmd.split()[1].lower())
            return resp
        if cmd == "KEEPALIVE STATUS":
            return self._json({"ok": True, "output": keepalive.log_tail(12) or "(keep-alive is not running)", "clear": False})
        if cmd == "KEEPALIVE LOG":
            return self._json({"ok": True, "output": keepalive.log_tail(30) or "(no log yet)", "clear": False})
        if cmd == "KEEPALIVE START":
            ok, msg = keepalive.start()
            return self._json({"ok": ok, "output": msg, "clear": False})
        if cmd == "KEEPALIVE STOP":
            keepalive.stop()
            return self._json({"ok": True, "output": "keep-alive stopped", "clear": False})
        if cmd == "IP":
            return self._json({"ok": True, "output": "\n".join(_local_ips()) or "(none)", "clear": False})
        if cmd == "UNAME":
            return self._json({"ok": True, "output": platform.platform() + " | " + platform.machine(), "clear": False})
        if cmd == "HOSTNAME":
            return self._json({"ok": True, "output": socket.gethostname(), "clear": False})
        if cmd == "UPTIME":
            up = _uptime()
            return self._json({"ok": True, "output": f"{up // 86400}d {(up % 86400) // 3600}h {(up % 3600) // 60}m", "clear": False})
        if cmd == "DATE":
            return self._json({"ok": True, "output": time.strftime("%Y-%m-%d %H:%M:%S %Z"), "clear": False})
        if cmd == "DF":
            du = shutil.disk_usage(store.DATA_DIR)
            return self._json({"ok": True, "output": f"data: {du.used // 1048576} MB used / {du.total // 1048576} MB total", "clear": False})
        return self._json({"ok": True, "output": f"Bad command or file name: {raw}", "clear": False})


def main():
    port = int(os.environ.get("PORT") or os.environ.get("PANEL_PORT") or "2083")
    host = os.environ.get("PANEL_BIND", "0.0.0.0")
    state = store.load()
    # keep settings.port in sync with runtime port (informational)
    state["settings"]["port"] = port
    try:
        xray.manager.write_config(state)
    except Exception as exc:
        sys.stderr.write("config write failed: %s\n" % exc)
    if xray.manager.binary(state) and os.environ.get("SP_AUTOSTART_XRAY", "1") == "1":
        if xray.manager.start(state, quiet=True):
            sys.stderr.write("Xray-core started on config %s\n" % xray.CONFIG_FILE)
    keepalive.autostart_on_boot()
    ThreadingHTTPServer.allow_reuse_address = True
    httpd = ThreadingHTTPServer((host, port), Handler)
    httpd.panel_port = port
    sys.stderr.write("ServerPanel %s listening on http://%s:%s\n" % (__version__, host, port))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        xray.manager.stop()


if __name__ == "__main__":
    main()
