"""Xray-core config generation and process supervision."""
import json
import os
import shutil
import signal
import subprocess
import threading
import time

from . import store
from .links import _stream
from .store import DATA_DIR, template_of

XRAY_DIR = os.path.join(DATA_DIR, "xray")
CONFIG_FILE = os.path.join(XRAY_DIR, "config.json")
LOG_FILE = os.path.join(XRAY_DIR, "xray.log")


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
    def build_config(self, state):
        api_port = int(state["settings"].get("xrayApiPort", 10085))
        cert = state["settings"].get("tlsCert", "")
        key = state["settings"].get("tlsKey", "")
        cfg = {
            "log": {"loglevel": "warning"},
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
        for inb in state["inbounds"]:
            if inb.get("core") != "xray" or not inb.get("enabled", True):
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
