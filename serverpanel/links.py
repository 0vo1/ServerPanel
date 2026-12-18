"""Client links, subscription builders and server config snippets."""
import base64
import json
import re
from urllib.parse import quote

from .catalog import TEMPLATE_MAP
from .store import gateway_host, gateway_mode, template_of

GATEWAY_PUBLIC_PORT = 443


# ------------------------------------------------------------------ helpers

def resolve_host(state, loc, fallback=""):
    gw = gateway_host(state)
    if gw:
        return gw
    host = (loc or {}).get("endpoint") or state["settings"].get("host") or ""
    if not host or host == "auto":
        host = fallback or "127.0.0.1"
    return host.split("://")[-1].split("/")[0]


def _public_port(state, inb):
    return GATEWAY_PUBLIC_PORT if gateway_mode(state) else inb["port"]


def _pub_host(host):
    """Hostname without port (for SNI)."""
    if host.startswith("["):
        return host.split("]")[0] + "]"
    return host.rsplit(":", 1)[0] if host.count(":") == 1 else host


def _b64url(text):
    return base64.urlsafe_b64encode(text.encode()).decode().rstrip("=")


def _b64(text):
    return base64.b64encode(text.encode()).decode()


def _q(params):
    return "&".join(f"{k}={quote(str(v), safe='')}" for k, v in params.items() if v not in (None, ""))


def _sni(state, inb, loc, host):
    if inb["security"] == "reality":
        return inb.get("serverName") or state["settings"].get("realityDest", "www.cloudflare.com").split(":")[0]
    tpl = TEMPLATE_MAP.get(inb.get("templateId"), {})
    if tpl.get("route") == "sni":
        # Fixed server name routed by the 443 front to this backend.
        return inb.get("serverName") or tpl.get("routeValue") or host
    return (loc or {}).get("sni") or inb.get("serverName") or _pub_host(host)


def config_remark(inb, cl, loc):
    tpl = TEMPLATE_MAP.get(inb["templateId"], {"name": inb["templateId"]})
    base = tpl["name"]
    email = (cl or {}).get("email", "")
    if email and not email.startswith("default@"):
        base += " · " + email.split("@")[0]
    return base


def _stream(inb):
    """Return streamSettings block for an Xray inbound."""
    net = inb["transport"]
    sec = inb["security"]
    st = {"network": net, "security": sec}
    if sec == "tls":
        st["tlsSettings"] = {
            "serverName": inb.get("serverName") or "",
            "alpn": [a for a in (inb.get("alpn") or "").split(",") if a],
            "certificates": [{"certificateFile": "@CERT@", "keyFile": "@KEY@"}],
        }
        if not st["tlsSettings"]["alpn"]:
            st["tlsSettings"].pop("alpn")
    elif sec == "reality":
        st["realitySettings"] = {
            "show": False,
            "dest": inb.get("dest") or "www.cloudflare.com:443",
            "xver": 0,
            "serverNames": [inb.get("serverName") or "www.cloudflare.com"],
            "privateKey": inb.get("privateKey", ""),
            "shortIds": inb.get("shortIds") or [""],
        }
    if net == "tcp":
        st["tcpSettings"] = {"header": {"type": "none"}}
    elif net == "ws":
        ws = {"path": inb.get("path") or "/", "host": inb.get("hostHeader") or ""}
        if inb.get("hostHeader"):
            ws["headers"] = {"Host": inb["hostHeader"]}
        st["wsSettings"] = ws
    elif net == "grpc":
        st["grpcSettings"] = {"serviceName": inb.get("serviceName") or "", "multiMode": False}
    elif net == "xhttp":
        xh = {"path": inb.get("path") or "/", "host": inb.get("hostHeader") or "", "mode": inb.get("mode") or "auto"}
        st["xhttpSettings"] = xh
    elif net == "httpupgrade":
        st["httpupgradeSettings"] = {
            "path": inb.get("path") or "/",
            "host": inb.get("hostHeader") or "",
        }
        if inb.get("hostHeader"):
            st["httpupgradeSettings"]["headers"] = {"Host": inb["hostHeader"]}
    return st


# ------------------------------------------------------------- client links

def link_for(state, inb, cl, fallback_host=""):
    """Return the share link (or full config text for WireGuard)."""
    loc = next((l for l in state["locations"] if l["id"] == inb["locationId"]), None) or {
        "code": "XX", "name": "Unknown", "flag": "🌐", "endpoint": ""}
    gw = gateway_host(state)
    host = resolve_host(state, loc, fallback_host)
    port = _public_port(state, inb)
    proto = inb["protocol"]
    net = inb["transport"]
    sec = inb["security"]
    remark = config_remark(inb, cl, loc)
    sni = gw if (gw and sec == "tls") else _sni(state, inb, loc, host)
    fp = inb.get("fingerprint") or "chrome"
    path = inb.get("path") or "/"
    host_header = gw if (gw and net in ("ws", "httpupgrade", "xhttp")) else (inb.get("hostHeader") or "")
    service = inb.get("serviceName") or ""

    if proto == "vless":
        p = {"encryption": "none", "security": sec, "type": net}
        if inb.get("flow"):
            p["flow"] = inb["flow"]
        if net == "ws":
            p.update({"path": path, "host": host_header})
        elif net == "httpupgrade":
            p.update({"path": path, "host": host_header})
        elif net == "xhttp":
            p.update({"path": path, "host": host_header, "mode": inb.get("mode") or "auto"})
        elif net == "grpc":
            p.update({"serviceName": service, "mode": "gun"})
        if sec == "reality":
            p.update({"pbk": inb.get("publicKey", ""), "fp": fp, "sni": sni, "spx": "/",
                      "sid": next((s for s in inb.get("shortIds", []) if s), "")})
        elif sec == "tls":
            p.update({"sni": sni, "fp": fp, "alpn": inb.get("alpn") or "", "allowInsecure": "1"})
        return f"vless://{cl['uuid']}@{host}:{port}?{_q(p)}#{quote(remark)}"

    if proto == "vmess":
        obj = {
            "v": "2", "ps": remark, "add": host, "port": str(port), "id": cl["uuid"],
            "aid": "0", "scy": "auto", "net": net, "type": "none",
            "host": host_header if net in ("ws", "httpupgrade", "xhttp") else sni,
            "path": service if net == "grpc" else path,
            "tls": "tls" if sec == "tls" else "", "sni": sni,
            "alpn": inb.get("alpn") or "", "fp": fp if sec != "none" else "",
            "allowInsecure": "1" if sec == "tls" else "",
        }
        if net == "grpc":
            obj["type"] = "gun"
        return "vmess://" + _b64(json.dumps(obj, ensure_ascii=False))

    if proto == "trojan":
        p = {"security": "none" if sec == "none" else sec, "type": net, "sni": sni, "fp": fp,
             "allowInsecure": "1", "alpn": inb.get("alpn") or ""}
        if net == "ws":
            p.update({"path": path, "host": host_header})
        elif net == "grpc":
            p["serviceName"] = service
        elif net == "xhttp":
            p.update({"path": path, "host": host_header, "mode": "auto"})
        if sec == "reality":
            p.update({"pbk": inb.get("publicKey", ""), "sid": next((s for s in inb.get("shortIds", []) if s), ""), "spx": "/"})
            p.pop("allowInsecure", None)
        return f"trojan://{quote(cl['password'], safe='')}@{host}:{port}?{_q(p)}#{quote(remark)}"

    if proto == "shadowsocks":
        userinfo = _b64url(f"{inb['method']}:{cl['password']}")
        return f"ss://{userinfo}@{host}:{port}#{quote(remark)}"

    if proto == "hysteria2":
        p = {"sni": sni, "insecure": "1", "alpn": "h3"}
        if inb.get("obfs"):
            p["obfs"] = inb["obfs"]
            p["obfs-password"] = inb.get("obfsPassword", "")
        return f"hysteria2://{quote(cl['password'], safe='')}@{host}:{port}/?{_q(p)}#{quote(remark)}"

    if proto == "tuic":
        p = {"congestion_control": "bbr", "udp_relay_mode": "native", "alpn": "h3",
             "sni": sni, "allow_insecure": "1"}
        return (f"tuic://{cl['uuid']}:{quote(cl['password'], safe='')}@{host}:{port}?{_q(p)}#{quote(remark)}")

    if proto == "anytls":
        p = {"security": "tls", "sni": sni, "fp": fp, "allowInsecure": "1", "type": "tcp"}
        return f"anytls://{quote(cl['password'], safe='')}@{host}:{port}?{_q(p)}#{quote(remark)}"

    if proto == "naive":
        return f"naive+https://{quote(cl['username'], safe='')}:{quote(cl['password'], safe='')}@{host}:{port}/#{quote(remark)}"

    if proto == "mtproto":
        secret = inb.get("password", "")
        return f"tg://proxy?server={host}&port={port}&secret={secret}"

    if proto == "ssh":
        return f"ssh://{quote(cl['username'], safe='')}:{quote(cl['password'], safe='')}@{host}:{port}#{quote(remark)}"

    if proto == "socks":
        userinfo = _b64(f"{cl['username']}:{cl['password']}")
        return f"socks://{userinfo}@{host}:{port}#{quote(remark)}"

    if proto == "http":
        return f"http://{quote(cl['username'], safe='')}:{quote(cl['password'], safe='')}@{host}:{port}#{quote(remark)}"

    if proto == "wireguard":
        addr = cl.get("address") or "10.1.1.2/32"
        return (
            "[Interface]\n"
            f"PrivateKey = {cl.get('privateKey', '')}\n"
            f"Address = {addr}\n"
            "DNS = 1.1.1.1, 8.8.8.8\n"
            "MTU = 1420\n\n"
            "[Peer]\n"
            f"PublicKey = {inb.get('publicKey', '')}\n"
            f"Endpoint = {host}:{port}\n"
            "AllowedIPs = 0.0.0.0/0, ::/0\n"
            "PersistentKeepalive = 25\n"
        )
    return ""


def link_format(inb):
    """'wg' when the copyable config is a full file instead of a URI."""
    return "wg-conf" if inb["protocol"] == "wireguard" else "uri"


def config_entry(state, inb, cl, fallback_host=""):
    loc = next((l for l in state["locations"] if l["id"] == inb["locationId"]), None) or {
        "id": "", "code": "XX", "name": "Unknown", "flag": "🌐", "endpoint": ""}
    tpl = TEMPLATE_MAP.get(inb["templateId"], {"name": inb["templateId"]})
    return {
        "inboundId": inb["id"], "clientId": cl["id"], "locationId": loc["id"],
        "locationCode": loc["code"], "locationName": loc["name"], "flag": loc["flag"],
        "templateId": inb["templateId"], "template": tpl["name"],
        "protocol": inb["protocol"], "transport": inb["transport"], "security": inb["security"],
        "core": inb["core"], "port": _public_port(state, inb), "server": resolve_host(state, loc, fallback_host),
        "remark": config_remark(inb, cl, loc),
        "format": link_format(inb), "link": link_for(state, inb, cl, fallback_host),
        "enabled": bool(inb.get("enabled", True) and cl.get("enabled", True)),
        "subId": cl.get("subId", ""),
    }


def all_configs(state, fallback_host="", filters=None):
    filters = filters or {}
    out = []
    for inb in state["inbounds"]:
        if filters.get("locationId") and inb["locationId"] != filters["locationId"]:
            continue
        if filters.get("protocol") and inb["protocol"] != filters["protocol"]:
            continue
        if filters.get("templateId") and inb["templateId"] != filters["templateId"]:
            continue
        for cl in inb["clients"]:
            entry = config_entry(state, inb, cl, fallback_host)
            q = (filters.get("q") or "").lower()
            if q and q not in entry["remark"].lower() and q not in entry["protocol"] and q not in str(entry["port"]):
                continue
            out.append(entry)
    return out


def client_inbounds(state, sub_id):
    res = []
    for inb in state["inbounds"]:
        for cl in inb["clients"]:
            if cl.get("subId") == sub_id:
                res.append((inb, cl))
    return res


# ------------------------------------------------------- subscription formats

def _clash_proxy(state, inb, cl, fallback_host):
    loc = next((l for l in state["locations"] if l["id"] == inb["locationId"]), None) or {"endpoint": ""}
    gw = gateway_host(state)
    host = resolve_host(state, loc, fallback_host)
    port = _public_port(state, inb)
    proto = inb["protocol"]
    net = inb["transport"]
    sec = inb["security"]
    sni = gw if (gw and sec == "tls") else _sni(state, inb, loc, host)
    name = config_remark(inb, cl, loc)
    base = {"name": name, "server": host, "port": port}
    is_tls = sec in ("tls", "reality")

    def transport_opts(p):
        if net == "ws":
            p["network"] = "ws"
            o = {"path": inb.get("path") or "/"}
            if inb.get("hostHeader"):
                o["headers"] = {"Host": inb["hostHeader"]}
            p["ws-opts"] = o
        elif net == "grpc":
            p["network"] = "grpc"
            p["grpc-opts"] = {"grpc-service-name": inb.get("serviceName") or ""}
        elif net == "xhttp":
            p["network"] = "xhttp"
            p["xhttp-opts"] = {"path": inb.get("path") or "/", "mode": inb.get("mode") or "auto"}
        elif net == "httpupgrade":
            p["network"] = "ws"
            o = {"path": inb.get("path") or "/", "v2ray-http-upgrade": True}
            if inb.get("hostHeader"):
                o["headers"] = {"Host": inb["hostHeader"]}
            p["ws-opts"] = o
        return p

    if proto == "vless":
        p = dict(base, type="vless", uuid=cl["uuid"], udp=True, tls=is_tls, servername=sni,
                 **{"client-fingerprint": inb.get("fingerprint") or "chrome"})
        if is_tls and sec == "tls":
            p["skip-cert-verify"] = True
        if inb.get("flow"):
            p["flow"] = inb["flow"]
        if sec == "reality":
            p["reality-opts"] = {"public-key": inb.get("publicKey", ""),
                                 "short-id": next((s for s in inb.get("shortIds", []) if s), "")}
        p = transport_opts(p)
        return p
    if proto == "vmess":
        p = dict(base, type="vmess", uuid=cl["uuid"], alterId=0, cipher="auto", udp=True,
                 tls=is_tls, servername=sni)
        if is_tls:
            p["skip-cert-verify"] = True
        return transport_opts(p)
    if proto == "trojan":
        p = dict(base, type="trojan", password=cl["password"], udp=True, sni=sni, **{"skip-cert-verify": True})
        return transport_opts(p)
    if proto == "shadowsocks":
        return dict(base, type="ss", cipher=inb["method"], password=cl["password"], udp=True)
    if proto == "hysteria2":
        p = dict(base, type="hysteria2", password=cl["password"], sni=sni, **{"skip-cert-verify": True})
        if inb.get("obfs"):
            p["obfs"] = inb["obfs"]
            p["obfs-password"] = inb.get("obfsPassword", "")
        return p
    if proto == "tuic":
        return dict(base, type="tuic", uuid=cl["uuid"], password=cl["password"], sni=sni,
                    alpn=["h3"], **{"skip-cert-verify": True, "congestion-controller": "bbr"})
    if proto == "wireguard":
        return dict(base, type="wireguard", **{"private-key": cl.get("privateKey", ""),
                    "public-key": inb.get("publicKey", ""), "ip": (cl.get("address") or "").split("/")[0],
                    "udp": True, "mtu": 1420})
    if proto == "socks":
        return dict(base, type="socks5", username=cl["username"], password=cl["password"], udp=True)
    if proto == "http":
        return dict(base, type="http", username=cl["username"], password=cl["password"], tls=False)
    if proto == "anytls":
        return dict(base, type="anytls", password=cl["password"], sni=sni, udp=True,
                    **{"skip-cert-verify": True, "client-fingerprint": inb.get("fingerprint") or "chrome"})
    if proto == "naive":
        return dict(base, type="http", username=cl["username"], password=cl["password"], tls=True,
                    sni=sni, **{"skip-cert-verify": True})
    if proto == "ssh":
        return dict(base, type="ssh", username=cl["username"], password=cl["password"])
    return None


def _singbox_outbound(state, inb, cl, fallback_host, tag):
    loc = next((l for l in state["locations"] if l["id"] == inb["locationId"]), None) or {"endpoint": ""}
    gw = gateway_host(state)
    host = resolve_host(state, loc, fallback_host)
    port = _public_port(state, inb)
    proto = inb["protocol"]
    net = inb["transport"]
    sec = inb["security"]
    sni = gw if (gw and sec == "tls") else _sni(state, inb, loc, host)
    fp = inb.get("fingerprint") or "chrome"
    o = {"type": proto, "tag": tag, "server": host, "server_port": port}

    def tls(extra_reality=False):
        t = {"enabled": True, "server_name": sni, "insecure": True,
             "utls": {"enabled": True, "fingerprint": fp}}
        if extra_reality:
            t["reality"] = {"enabled": True, "public_key": inb.get("publicKey", ""),
                            "short_id": next((s for s in inb.get("shortIds", []) if s), "")}
        return t

    def transport():
        if net == "ws":
            tr = {"type": "ws", "path": inb.get("path") or "/"}
            if inb.get("hostHeader"):
                tr["headers"] = {"Host": inb["hostHeader"]}
            return tr
        if net == "httpupgrade":
            tr = {"type": "httpupgrade", "path": inb.get("path") or "/"}
            if inb.get("hostHeader"):
                tr["headers"] = {"Host": inb["hostHeader"]}
            return tr
        if net == "grpc":
            return {"type": "grpc", "service_name": inb.get("serviceName") or ""}
        if net == "xhttp":
            return {"type": "http", "path": inb.get("path") or "/"}
        return None

    if proto in ("vless", "vmess"):
        o["uuid"] = cl["uuid"]
        if proto == "vmess":
            o["security"] = "auto"
            o["alter_id"] = 0
        else:
            if inb.get("flow"):
                o["flow"] = inb["flow"]
        if sec == "reality":
            o["tls"] = tls(True)
        elif sec == "tls":
            o["tls"] = tls()
        tr = transport()
        if tr:
            o["transport"] = tr
        return o
    if proto == "trojan":
        o["password"] = cl["password"]
        if sec != "none":
            o["tls"] = tls()
        tr = transport()
        if tr:
            o["transport"] = tr
        return o
    if proto == "shadowsocks":
        o["method"] = inb["method"]
        o["password"] = cl["password"]
        return o
    if proto == "hysteria2":
        o["password"] = cl["password"]
        o["tls"] = tls()
        if inb.get("obfs"):
            o["obfs"] = {"type": inb["obfs"], "password": inb.get("obfsPassword", "")}
        return o
    if proto == "tuic":
        o["uuid"] = cl["uuid"]
        o["password"] = cl["password"]
        o["congestion_control"] = "bbr"
        o["udp_relay_mode"] = "native"
        o["tls"] = {"enabled": True, "server_name": sni, "insecure": True, "alpn": ["h3"]}
        return o
    if proto == "wireguard":
        o = {"type": "wireguard", "tag": tag, "server": host, "server_port": port,
             "local_address": [cl.get("address") or "10.1.1.2/32"],
             "private_key": cl.get("privateKey", ""),
             "peer_public_key": inb.get("publicKey", ""), "mtu": 1420}
        return o
    if proto == "socks":
        o.update({"version": "5", "username": cl["username"], "password": cl["password"]})
        return o
    if proto == "http":
        o.update({"username": cl["username"], "password": cl["password"]})
        return o
    if proto == "anytls":
        o["password"] = cl["password"]
        o["tls"] = tls()
        return o
    if proto == "ssh":
        o = {"type": "ssh", "tag": tag, "server": host, "server_port": port,
             "user": cl["username"], "password": cl["password"]}
        return o
    return None


def to_yaml(obj, indent=0):
    """Tiny YAML emitter (enough for Clash/Mihomo configs)."""
    sp = "  " * indent
    if isinstance(obj, dict):
        if not obj:
            return "{}"
        lines = []
        for k, v in obj.items():
            key = k if re.match(r"^[A-Za-z0-9_.\-/]+$", str(k)) else json.dumps(str(k), ensure_ascii=False)
            if isinstance(v, (dict, list)) and v:
                lines.append(f"{sp}{key}:")
                lines.append(to_yaml(v, indent + 1))
            elif isinstance(v, dict):
                lines.append(f"{sp}{key}: {{}}")
            elif isinstance(v, list):
                lines.append(f"{sp}{key}: []")
            else:
                lines.append(f"{sp}{key}: {_yaml_scalar(v)}")
        return "\n".join(lines)
    if isinstance(obj, list):
        lines = []
        for item in obj:
            if isinstance(item, dict) and item:
                first = True
                for k, v in item.items():
                    key = k if re.match(r"^[A-Za-z0-9_.\-/]+$", str(k)) else json.dumps(str(k), ensure_ascii=False)
                    prefix = f"{sp}- " if first else f"{sp}  "
                    first = False
                    if isinstance(v, (dict, list)) and v:
                        lines.append(f"{prefix}{key}:")
                        lines.append(to_yaml(v, indent + 2))
                    else:
                        lines.append(f"{prefix}{key}: {_yaml_scalar(v)}")
            else:
                lines.append(f"{sp}- {_yaml_scalar(item)}")
        return "\n".join(lines)
    return _yaml_scalar(obj)


def _yaml_scalar(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return str(v)
    return json.dumps(str(v), ensure_ascii=False)


def build_subscription(state, sub_id, fmt, fallback_host=""):
    """Return (body, content_type) for a subscription id (or all configs)."""
    pairs = client_inbounds(state, sub_id) if sub_id != "__all__" else [
        (inb, cl) for inb in state["inbounds"] for cl in inb["clients"]]
    pairs = [(i, c) for i, c in pairs if i.get("enabled", True) and c.get("enabled", True)]
    if sub_id == "__all__" and fmt == "base64":
        fmt = "base64"
    if fmt == "clash":
        proxies = []
        for inb, cl in pairs:
            p = _clash_proxy(state, inb, cl, fallback_host)
            if p:
                proxies.append(p)
        names = [p["name"] for p in proxies]
        doc = {
            "mixed-port": 7890, "allow-lan": False, "mode": "rule", "log-level": "info",
            "proxies": proxies,
            "proxy-groups": [{"name": "PROXY", "type": "select", "proxies": names or ["DIRECT"]}],
            "rules": ["MATCH,PROXY"],
        }
        body = "port: 7890\n" + to_yaml({"proxies": proxies}) + "\n" + \
               to_yaml({"proxy-groups": doc["proxy-groups"]}) + "\n" + \
               to_yaml({"rules": doc["rules"]}) + "\n"
        return body, "text/yaml; charset=utf-8"
    if fmt == "singbox":
        outs = []
        for idx, (inb, cl) in enumerate(pairs):
            tag = f"{inb['templateId']}-{cl['email'].split('@')[0]}-{idx}"
            o = _singbox_outbound(state, inb, cl, fallback_host, tag)
            if o:
                outs.append(o)
        tags = [o["tag"] for o in outs]
        doc = {
            "log": {"level": "info"},
            "outbounds": [{"type": "selector", "tag": "proxy", "outbounds": tags or ["direct"]}] +
                         outs + [{"type": "direct", "tag": "direct"}],
            "route": {"final": "proxy"},
        }
        return json.dumps(doc, ensure_ascii=False, indent=2), "application/json; charset=utf-8"
    # default: base64 URI list
    links = []
    for inb, cl in pairs:
        if inb["protocol"] == "wireguard":
            continue
        l = link_for(state, inb, cl, fallback_host)
        if l:
            links.append(l)
    body = _b64("\n".join(links))
    return body, "text/plain; charset=utf-8"


def external_server_config(state, inb):
    """Server-side config snippet for external-core protocols."""
    s = state["settings"]
    proto = inb["protocol"]
    port = inb["port"]
    cert = s.get("tlsCert", "/opt/serverpanel/data/tls/cert.pem")
    key = s.get("tlsKey", "/opt/serverpanel/data/tls/key.pem")
    first = (inb.get("clients") or [{}])[0]
    if proto == "hysteria2":
        lines = [f"listen: :{port}", "tls:", f"  cert: {cert}", f"  key: {key}",
                 "auth:", "  type: password", f"  password: {first.get('password', inb.get('password', ''))}"]
        if inb.get("obfs"):
            lines += ["obfs:", f"  type: {inb['obfs']}", f"  salamander:", f"    password: {inb.get('obfsPassword', '')}"]
        lines += ["masquerade:", "  type: proxy", "  proxy:", "    url: https://news.ycombinator.com/", "    rewriteHost: true"]
        return ("hysteria-server.yaml", "\n".join(lines) + "\n")
    if proto == "tuic":
        doc = {
            "inbounds": [{
                "type": "tuic", "tag": "tuic-in", "listen": "::", "listen_port": port,
                "users": [{"uuid": first.get("uuid", ""), "password": first.get("password", "")}],
                "congestion_control": "bbr", "auth_timeout": "3s",
                "zero_rtt_handshake": False, "heartbeat": "10s",
                "tls": {"enabled": True, "certificate_path": cert, "key_path": key, "alpn": ["h3"]},
            }],
            "outbounds": [{"type": "direct", "tag": "direct"}],
        }
        return ("sing-box-tuic.json", json.dumps(doc, indent=2))
    if proto == "anytls":
        return ("anytls-server.yaml", f"listen: 0.0.0.0:{port}\ntls:\n  cert: {cert}\n  key: {key}\nusers:\n  - name: {first.get('email', 'default')}\n    password: {first.get('password', '')}\n")
    if proto == "naive":
        return ("caddy-naive.txt", f":{port} {{\n\ttls {cert} {key}\n\troute {{\n\t\tforward_proxy {{\n\t\t\tbasic_auth {first.get('username', 'sp')} {first.get('password', '')}\n\t\t}}\n\t}}\n}}\n")
    if proto == "mtproto":
        return ("mtproto-run.txt", f"python3 mtprotoproxy.py  # listen port {port}\n# secret: {inb.get('password', '')}\n")
    if proto == "ssh":
        return ("ssh-note.txt", f"# System sshd on port {port}; user: {first.get('username', 'sp')}\n# password: {first.get('password', '')}\n")
    return (None, None)
