"""InstaBox (instabox.sh) keep-alive: stops boxes from idling/pausing."""
import os
import signal
import subprocess
import sys
import threading
import time

from .store import DATA_DIR

KEEP_SCRIPT = os.path.join(DATA_DIR, "keep.py")
ENV_FILE = os.path.join(DATA_DIR, "keepalive.env")
LOG_FILE = os.path.join(DATA_DIR, "keepalive.log")
PID_FILE = os.path.join(DATA_DIR, "keepalive.pid")
ENABLED_FILE = os.path.join(DATA_DIR, "keepalive.enabled")

KEEP_SOURCE = '''#!/usr/bin/env python3
"""InstaBox keep-alive agent (installed and supervised by ServerPanel).

Sends a tiny `true` command to the box every KEEP_INTERVAL seconds so the
InstaBox machine never becomes idle and never pauses itself.
"""
import os
import subprocess
import sys
import time


def ensure_sdk():
    try:
        from instabox import Client
        return Client
    except ImportError:
        pass
    print("instabox-sdk not found, installing...", flush=True)
    for extra in ([], ["--break-system-packages"]):
        r = subprocess.run([sys.executable, "-m", "pip", "install", "-q", "instabox-sdk"] + extra)
        if r.returncode == 0:
            break
    from instabox import Client
    return Client


def main():
    box = (os.environ.get("BOX_NAME") or "").strip()
    if not box:
        print("BOX_NAME is not set", flush=True)
        return 2
    if not os.environ.get("INSTABOX_API_KEY"):
        print("INSTABOX_API_KEY is not set", flush=True)
        return 2
    interval = max(10, int(os.environ.get("KEEP_INTERVAL") or 60))
    Client = ensure_sdk()
    client = Client()
    print("keepalive started | box=%s | interval=%ss" % (box, interval), flush=True)
    while True:
        now = time.strftime("%Y-%m-%d %H:%M:%S")
        try:
            client.machines.exec(box, "true")
            print(now, "OK", flush=True)
        except Exception as exc:
            print(now, "FAIL", exc, flush=True)
        time.sleep(interval)


if __name__ == "__main__":
    try:
        sys.exit(main() or 0)
    except KeyboardInterrupt:
        pass
'''

_lock = threading.RLock()


def _read_env():
    env = {"INSTABOX_API_KEY": "", "BOX_NAME": "", "KEEP_INTERVAL": "60"}
    try:
        with open(ENV_FILE, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                v = v.strip()
                if len(v) >= 2 and v[0] == v[-1] and v[0] in ("'", '"'):
                    v = v[1:-1]
                env[k.strip()] = v
    except OSError:
        pass
    return env


def _write_env(env):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = ENV_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        for k in ("INSTABOX_API_KEY", "BOX_NAME", "KEEP_INTERVAL"):
            val = str(env.get(k, "")).replace('"', '\\"')
            fh.write(f'{k}="{val}"\n')
    os.chmod(tmp, 0o600)
    os.replace(tmp, ENV_FILE)


def _pid():
    try:
        with open(PID_FILE, "r", encoding="utf-8") as fh:
            return int(fh.read().strip() or 0)
    except (OSError, ValueError):
        return 0


def _alive(pid):
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def _enabled():
    return os.path.exists(ENABLED_FILE)


def _set_enabled(flag):
    try:
        if flag:
            with open(ENABLED_FILE, "w", encoding="utf-8") as fh:
                fh.write("1\n")
        elif os.path.exists(ENABLED_FILE):
            os.remove(ENABLED_FILE)
    except OSError:
        pass


def install_script():
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = KEEP_SCRIPT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write(KEEP_SOURCE)
    os.chmod(tmp, 0o755)
    os.replace(tmp, KEEP_SCRIPT)
    return KEEP_SCRIPT


def log_tail(lines=60):
    try:
        with open(LOG_FILE, "r", encoding="utf-8", errors="replace") as fh:
            return "".join(fh.readlines()[-lines:]).strip()
    except OSError:
        return ""


def status():
    with _lock:
        pid = _pid()
        env = _read_env()
        alive = _alive(pid)
        key = env.get("INSTABOX_API_KEY", "")
        if not alive and os.path.exists(PID_FILE) and not _enabled():
            try:
                os.remove(PID_FILE)
            except OSError:
                pass
        return {
            "running": alive,
            "pid": pid if alive else 0,
            "boxName": env.get("BOX_NAME", ""),
            "interval": int(env.get("KEEP_INTERVAL") or 60),
            "hasKey": bool(key),
            "apiKeyMasked": ("•" * 8 + key[-4:]) if len(key) > 4 else ("•" * len(key)),
            "enabled": _enabled(),
            "scriptPath": KEEP_SCRIPT,
            "log": log_tail(80),
            "instaboxSdk": _sdk_installed(),
        }


def _sdk_installed():
    try:
        import importlib.util
        return importlib.util.find_spec("instabox") is not None
    except Exception:
        return False


def configure(api_key=None, box_name=None, interval=None):
    with _lock:
        env = _read_env()
        if api_key is not None and api_key != "" and not set(api_key) <= {"•"}:
            env["INSTABOX_API_KEY"] = api_key.strip()
        if box_name is not None:
            env["BOX_NAME"] = box_name.strip()
        if interval is not None:
            try:
                env["KEEP_INTERVAL"] = str(max(10, int(interval)))
            except (TypeError, ValueError):
                pass
        _write_env(env)
        return status()


def start():
    with _lock:
        env = _read_env()
        if not env.get("BOX_NAME"):
            return False, "Box name is required"
        if not env.get("INSTABOX_API_KEY"):
            return False, "InstaBox API key is required"
        install_script()
        stop(keep_enabled=True)
        run_env = os.environ.copy()
        run_env["INSTABOX_API_KEY"] = env["INSTABOX_API_KEY"]
        run_env["BOX_NAME"] = env["BOX_NAME"]
        run_env["KEEP_INTERVAL"] = str(int(env.get("KEEP_INTERVAL") or 60))
        os.makedirs(DATA_DIR, exist_ok=True)
        log = open(LOG_FILE, "ab")
        with open(LOG_FILE, "ab") as stamp:
            stamp.write(("\n--- keepalive start %s ---\n" % time.strftime("%Y-%m-%d %H:%M:%S")).encode())
        try:
            proc = subprocess.Popen(
                [sys.executable, "-u", KEEP_SCRIPT],
                stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                env=run_env, start_new_session=True, cwd=DATA_DIR,
            )
        finally:
            log.close()
        with open(PID_FILE, "w", encoding="utf-8") as fh:
            fh.write(str(proc.pid))
        _set_enabled(True)
        time.sleep(0.8)
        if proc.poll() is not None:
            return False, log_tail(6) or "keepalive exited"
        return True, "started"


def stop(keep_enabled=False):
    with _lock:
        pid = _pid()
        if _alive(pid):
            try:
                os.killpg(os.getpgid(pid), signal.SIGTERM)
            except Exception:
                try:
                    os.kill(pid, signal.SIGTERM)
                except OSError:
                    pass
            for _ in range(20):
                if not _alive(pid):
                    break
                time.sleep(0.1)
            if _alive(pid):
                try:
                    os.killpg(os.getpgid(pid), signal.SIGKILL)
                except Exception:
                    pass
        try:
            if os.path.exists(PID_FILE):
                os.remove(PID_FILE)
        except OSError:
            pass
        _set_enabled(_enabled() if keep_enabled else False)
        return True


def restart():
    stop(keep_enabled=True)
    return start()


def autostart_on_boot():
    """Called by the server at startup: re-enable keep-alive if it was on."""
    if _enabled() and not _alive(_pid()):
        env = _read_env()
        if env.get("BOX_NAME") and env.get("INSTABOX_API_KEY"):
            try:
                return start()
            except Exception:
                return False, "autostart failed"
    return None
