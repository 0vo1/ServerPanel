"""Xray-core config generation and process supervision.

Port-443 multiplexer
--------------------
All default templates are served through one TCP listener on port 443:

  * If a VLESS Reality inbound is enabled, it owns 0.0.0.0:443. Reality
    clients connect straight to it. Every other connection (normal TLS) is
    relayed to the internal TLS front on 127.0.0.1:TLS_FRONT_PORT.
  * If Reality is disabled, the internal TLS front itself listens on 0.0.0.0:443.
  * The TLS front serves VLESS+TLS (Vision) clients directly and falls back by
    HTTP path or by SNI (server name) to plaintext backends on 127.0.0.1 for
    every other protocol (WebSocket, gRPC, XHTTP, HTTPUpgrade, VMess, Trojan).
"""
import json
import os
import shutil
import signal
import subprocess
import threading
import time

from . import store
from .catalog import BACKEND_PORT_BASE, TLS_FRONT_PORT
from .links import _stream
from .store import DATA_DIR, template_of

XRAY_DIR = os.path.join(DATA_DIR, "xray")
CONFIG_FILE = os.path.join(XRAY_DIR, "config.json")
LOG_FILE = os.path.join(XRAY_DIR, "xray.log")


def _backend_stream(inb):
    """Plaintext (no TLS) transport settings for a 443 backend."""
    net = inb["transport"]
    st = {"network": net, "security": "none"}
    if net == "ws":
        st["wsSettings"] = {"path": inb.get("path") or "/"}
    elif net == "grpc":
        st["grpcSettings"] = {"serviceName": inb.get("serviceName") or "", "multiMode": False}
    elif net == "xhttp":
        st["xhttpSettings"] = {"path": inb.get("path") or "/", "mode": inb.get("mode") or "auto"}
    elif net == "httpupgrade":
        st["httpupgradeSettings"] = {"path": inb.get("path") or "/"}
    elif net == "tcp":
        st["tcpSettings"] = {"header": {"type": "none"}}
    return st


def _clients_for(proto, inb, clients):
    if proto == "vless":
        return [{"id": c["uuid"], "email": c["email"], "flow": inb.get("flow") or ""} for c in clients]
    if proto == "vmess":
        return [{"id": c["uuid"], "email": c["email"]} for c in clients]
    if proto == "trojan":
        return [{"password": c["password"], "email": c["email"]} for c in clients]
    return []


class XrayManager:
    def __init__(self):
        self.proc = None
        self.lock = threading.RLock()
        self.last_error = ""
        self.started_at = 0

    # ------------------------------------------------------------- utilities
    def binary(self, state):
        cand = (state["settings"].get("xrayBin") or os.environ.get("XRAY_BIN", "")).strip()
        for c in (cand, "/usr/local/bin/xray", "/usr/bin/xray", "/opt/serverpanel/bin/xray"):
            if c and os.path.exists(c):
                return c
        return shutil.which("xray")

    def log_tail(self, lines=14):
        try:
            with open(LOG_FILE, "r", encoding="utf-8", errors="replace") as fh:
                return "".join(fh.readlines()[-lines:]).strip()
        except OSError:
            return self.last_error or ""

    # -------------------------------------------------------- config builder
    def _gateway_stack(self, cfg, shared, route_tags, gport):
        """Plaintext front for an HTTPS gateway in front of Xray (InstaBox).

        The gateway ends TLS and forwards HTTP/1.1 to this front. The front picks
        the backend by request path (fallback), so WebSocket and HTTPUpgrade
        configs pass. No TLS listener is built in this mode.
        """
        front = {
            "tag": "front-gateway", "listen": "0.0.0.0", "port": gport,
            "protocol": "vless",
            "settings": {"clients": [], "decryption": "none", "fallbacks": []},
            "streamSettings": {"network": "tcp", "security": "none"},
        }
        be_index = 0
        for inb, clients in shared:
            be_port = BACKEND_PORT_BASE + be_index
            be_index += 1
            tag = "be-" + inb["id"]
            settings = {"clients": _clients_for(inb["protocol"], inb, clients)}
            if inb["protocol"] == "vless":
                settings["decryption"] = "none"
            cfg["inbounds"].append({
                "tag": tag, "listen": "127.0.0.1", "port": be_port,
                "protocol": inb["protocol"], "settings": settings,
                "streamSettings": _backend_stream(inb),
            })
            front["settings"]["fallbacks"].append({
                "dest": f"127.0.0.1:{be_port}", "path": inb.get("path") or "/",
            })
            route_tags.setdefault(inb["locationId"], []).append(tag)
        cfg["inbounds"].append(front)

    def _shared_stack(self, state, cfg, cert, key, route_tags):
        """Add fronts + backends for all enabled shared port-443 inbounds."""
        shared = []
        gw_mode = store.gateway_mode(state)
        for inb in state["inbounds"]:
            if not store.is_shared_inbound(inb) or not inb.get("enabled", True):
                continue
            tpl = template_of(inb)
            if gw_mode and not tpl.get("gateway"):
                continue
            clients = [c for c in inb.get("clients", []) if c.get("enabled", True)]
            if clients:
                shared.append((inb, clients))
        if not shared:
            return
        if gw_mode:
            gport = int(state["settings"].get("gatewayPort") or 0)
            if 1024 <= gport <= 65535:
                self._gateway_stack(cfg, shared, route_tags, gport)
            return
        reality = next(((i, c) for i, c in shared if i["security"] == "reality"), None)
        direct = next(((i, c) for i, c in shared if template_of(i).get("route") == "direct"), None)

        tls_front = {
            "tag": "front-tls", "listen": "127.0.0.1", "port": TLS_FRONT_PORT,
            "protocol": "vless",
            "settings": {
                "clients": _clients_for("vless", direct[0], direct[1]) if direct else [],
                "decryption": "none",
                "fallbacks": [],
            },
            "streamSettings": {
                "network": "tcp", "security": "tls",
                "tlsSettings": {"certificates": [{"certificateFile": cert, "keyFile": key}]},
            },
            "sniffing": {"enabled": True, "destOverride": ["http", "tls", "quic"], "routeOnly": False},
        }
        if direct:
            route_tags.setdefault(direct[0]["locationId"], []).append("front-tls")

        be_index = 0
        for inb, clients in shared:
            tpl = template_of(inb)
            route = tpl.get("route", "")
            if route == "reality":
                continue
            if route == "direct":
                continue
            be_port = BACKEND_PORT_BASE + be_index
            be_index += 1
            tag = "be-" + inb["id"]
            if inb["protocol"] == "vless":
                settings = {"clients": [{"id": c["uuid"], "email": c["email"]} for c in clients],
                            "decryption": "none"}
            else:
                settings = {"clients": _clients_for(inb["protocol"], inb, clients)}
            cfg["inbounds"].append({
                "tag": tag, "listen": "127.0.0.1", "port": be_port,
                "protocol": inb["protocol"], "settings": settings,
                "streamSettings": _backend_stream(inb),
                "sniffing": {"enabled": True, "destOverride": ["http", "tls", "quic"], "routeOnly": False},
            })
            fb = {"dest": f"127.0.0.1:{be_port}"}
            if route == "sni":
                fb["name"] = inb.get("serverName") or ""
            else:
                fb["path"] = inb.get("path") or "/"
            tls_front["settings"]["fallbacks"].append(fb)
            route_tags.setdefault(inb["locationId"], []).append(tag)

        # Reality front (if any) owns 0.0.0.0:443 and relays non-Reality TLS
        # connections to the internal TLS front.
        if reality:
            r_inb, r_clients = reality
            tls_front["listen"] = "127.0.0.1"
            tls_front["port"] = TLS_FRONT_PORT
            dest_host = (r_inb.get("serverName") or "www.cloudflare.com").split(":")[0]
            short_ids = []
            for i, _ in shared:
                if i["security"] == "reality":
                    for s in i.get("shortIds") or [""]:
                        if s not in short_ids:
                            short_ids.append(s)
            cfg["inbounds"].insert(0, {
                "tag": "front-reality", "listen": "0.0.0.0", "port": 443,
                "protocol": "vless",
                "settings": {
                    "clients": _clients_for("vless", r_inb, r_clients),
                    "decryption": "none",
                },
                "streamSettings": {
                    "network": "tcp", "security": "reality",
                    "realitySettings": {
                        "show": False,
                        "target": f"127.0.0.1:{TLS_FRONT_PORT}",
                        "xver": 0,
                        "serverNames": [dest_host],
                        "privateKey": r_inb.get("privateKey", ""),
                        "shortIds": short_ids or [""],
                    },
                },
                "sniffing": {"enabled": True, "destOverride": ["http", "tls", "quic"], "routeOnly": False},
            })
            route_tags.setdefault(r_inb["locationId"], []).append("front-reality")
            cfg["inbounds"].append(tls_front)
        else:
            tls_front["listen"] = "0.0.0.0"
            tls_front["port"] = 443
            cfg["inbounds"].append(tls_front)

    def build_config(self, state):
        api_port = int(state["settings"].get("xrayApiPort", 10085))
        cert = state["settings"].get("tlsCert", "")
        key = state["settings"].get("tlsKey", "")
        cfg = {
            "log": {"loglevel": "warning", "access": "none"},
            "api": {"tag": "api", "services": ["HandlerService", "LoggerService", "StatsService"]},
            "stats": {},
            "policy": {
                "levels": {"0": {"statsUserUplink": True, "statsUserDownlink": True}},
                "system": {"statsInboundUplink": True, "statsInboundDownlink": True,
                           "statsOutboundUplink": True, "statsOutboundDownlink": True},
            },
            "inbounds": [{
                "tag": "api", "listen": "127.0.0.1", "port": api_port,
                "protocol": "dokodemo-door", "settings": {"address": "127.0.0.1"},
            }],
            "outbounds": [],
            "routing": {"domainStrategy": "AsIs", "rules": []},
        }

        loc_tags = {}
        for loc in state["locations"]:
            tag = "loc-" + loc["id"]
            ob = loc.get("outbound") or {}
            otype = ob.get("type", "direct")
            if otype in ("socks", "http"):
                users = []
                if ob.get("user"):
                    users.append({"user": ob["user"], "pass": ob.get("pass", "")})
                cfg["outbounds"].append({
                    "tag": tag, "protocol": otype,
                    "settings": {"servers": [{
                        "address": ob.get("address", "127.0.0.1"),
                        "port": int(ob.get("port", 0) or 0), "users": users,
                    }]},
                })
            else:
                cfg["outbounds"].append({"tag": tag, "protocol": "freedom",
                                         "settings": {"domainStrategy": "UseIPv4v6"}})
            loc_tags[loc["id"]] = tag
        cfg["outbounds"].append({"tag": "direct", "protocol": "freedom",
                                 "settings": {"domainStrategy": "UseIPv4v6"}})
        cfg["outbounds"].append({"tag": "block", "protocol": "blackhole", "settings": {}})

        route_tags = {}
        # 1. shared port-443 stack
        self._shared_stack(state, cfg, cert, key, route_tags)

        # 2. regular inbounds on their own ports
        for inb in state["inbounds"]:
            if store.is_shared_inbound(inb) or inb.get("core") != "xray" or not inb.get("enabled", True):
                continue
            clients = [c for c in inb.get("clients", []) if c.get("enabled", True)]
            if not clients:
                continue
            proto = inb["protocol"]
            st = None if proto == "wireguard" else _stream(inb)
            if st and inb["security"] == "tls" and "tlsSettings" in st:
                st["tlsSettings"]["certificates"] = [{"certificateFile": cert, "keyFile": key}]
            settings = {}
            if proto == "vless":
                settings = {"clients": [{"id": c["uuid"], "email": c["email"],
                                         "flow": inb.get("flow") or ""} for c in clients],
                            "decryption": "none"}
            elif proto == "vmess":
                settings = {"clients": [{"id": c["uuid"], "email": c["email"]} for c in clients]}
            elif proto == "trojan":
                settings = {"clients": [{"password": c["password"], "email": c["email"]} for c in clients]}
            elif proto == "shadowsocks":
                settings = {"method": inb["method"], "password": clients[0]["password"],
                            "network": "tcp,udp"}
            elif proto == "wireguard":
                net = inb.get("wgNet", 1)
                settings = {
                    "secretKey": inb.get("privateKey", ""),
                    "address": [f"10.{net}.1.1/24"],
                    "mtu": 1420,
                    "peers": [{"publicKey": c.get("publicKey", ""),
                               "allowedIPs": [c.get("address") or f"10.{net}.1.2/32"],
                               "email": c["email"]} for c in clients if c.get("publicKey")],
                }
            elif proto == "socks":
                settings = {"auth": "password", "udp": True,
                            "accounts": [{"user": c["username"], "pass": c["password"]} for c in clients]}
            elif proto == "http":
                settings = {"accounts": [{"user": c["username"], "pass": c["password"]} for c in clients]}
            else:
                continue
            entry = {
                "tag": inb["id"], "listen": "0.0.0.0", "port": inb["port"],
                "protocol": proto, "settings": settings,
                "sniffing": {"enabled": True, "destOverride": ["http", "tls", "quic"], "routeOnly": False},
            }
            if st is not None:
                entry["streamSettings"] = st
            cfg["inbounds"].append(entry)
            route_tags.setdefault(inb["locationId"], []).append(inb["id"])

        for loc_id, tags in route_tags.items():
            cfg["routing"]["rules"].append({
                "type": "field", "inboundTag": tags, "outboundTag": loc_tags.get(loc_id, "direct"),
            })
        return cfg

    def write_config(self, state):
        os.makedirs(XRAY_DIR, exist_ok=True)
        cfg = self.build_config(state)
        tmp = CONFIG_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(cfg, fh, ensure_ascii=False, indent=2)
        os.replace(tmp, CONFIG_FILE)
        return cfg

    # -------------------------------------------------------- process control
    def running(self):
        return self.proc is not None and self.proc.poll() is None

    def start(self, state, quiet=False):
        with self.lock:
            if self.running():
                return True
            binary = self.binary(state)
            if not binary:
                self.last_error = "Xray-core binary not found"
                return False
            self.write_config(state)
            os.makedirs(XRAY_DIR, exist_ok=True)
            try:
                if os.path.exists(LOG_FILE) and os.path.getsize(LOG_FILE) > 5 * 1024 * 1024:
                    open(LOG_FILE, "w").close()
            except OSError:
                pass
            log = open(LOG_FILE, "ab")
            try:
                self.proc = subprocess.Popen(
                    [binary, "run", "-c", CONFIG_FILE],
                    stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                    start_new_session=True,
                )
            finally:
                log.close()
            time.sleep(1.0)
            if self.proc.poll() is not None:
                self.last_error = self.log_tail(8) or "Xray exited during start"
                self.proc = None
                if not quiet:
                    store.add_event(store.load(), "XRAY", "Failed to start Xray: " + self.last_error[:160])
                return False
            self.started_at = time.time()
            self.last_error = ""
            return True

    def stop(self):
        with self.lock:
            if self.proc is not None and self.proc.poll() is None:
                try:
                    os.killpg(os.getpgid(self.proc.pid), signal.SIGTERM)
                except Exception:
                    try:
                        self.proc.terminate()
                    except Exception:
                        pass
                try:
                    self.proc.wait(timeout=5)
                except Exception:
                    try:
                        os.killpg(os.getpgid(self.proc.pid), signal.SIGKILL)
                    except Exception:
                        pass
            self.proc = None

    def restart(self, state):
        with self.lock:
            was_running = self.running()
            self.stop()
            return self.start(state, quiet=not was_running)

    def sync(self, state):
        """Rewrite config; restart Xray only if it is running (or was expected to)."""
        with self.lock:
            self.write_config(state)
            if self.running():
                return self.restart(state)
            return None

    def status(self, state):
        binary = self.binary(state)
        return {
            "installed": bool(binary),
            "binary": binary or "",
            "running": self.running(),
            "pid": self.proc.pid if self.running() else 0,
            "mode": "xray" if binary else "panel-only",
            "error": self.last_error,
            "apiPort": int(state["settings"].get("xrayApiPort", 10085)),
            "configPath": CONFIG_FILE,
            "log": self.log_tail(14),
            "uptime": int(time.time() - self.started_at) if self.running() and self.started_at else 0,
        }

    # ----------------------------------------------------------- traffic stats
    def query_stats(self, state):
        if not self.running():
            return False
        binary = self.binary(state)
        api_port = int(state["settings"].get("xrayApiPort", 10085))
        try:
            res = subprocess.run(
                [binary, "api", "statsquery", f"--server=127.0.0.1:{api_port}", "-pattern", "user>>>"],
                capture_output=True, text=True, timeout=5,
            )
        except Exception:
            return False
        text = (res.stdout or "").strip()
        if not text:
            return False
        try:
            data = json.loads(text)
        except Exception:
            return False
        stats = data.get("stat") or []
        if not stats:
            return False
        buckets = {}
        for item in stats:
            name = item.get("name", "")
            if not name.startswith("user>>>"):
                continue
            parts = name.split(">>>")
            if len(parts) < 4:
                continue
            email, direction = parts[1], parts[-1]
            try:
                val = int(item.get("value", 0))
            except Exception:
                continue
            buckets.setdefault(email, {"up": 0, "down": 0})[direction] = val
        changed = False
        for inb in state["inbounds"]:
            for cl in inb["clients"]:
                b = buckets.get(cl.get("email"))
                if b:
                    cl["up"] = b.get("up", 0)
                    cl["down"] = b.get("down", 0)
                    changed = True
        if changed:
            store.save(state)
        return changed


manager = XrayManager()
