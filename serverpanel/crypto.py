"""Crypto helpers built on the Python standard library only."""
import base64
import hashlib
import hmac
import os
import secrets
import uuid

_P = 2 ** 255 - 19
_A24 = 121665


def _x25519(k: bytes, u: bytes) -> bytes:
    """RFC 7748 X25519 scalar multiplication."""
    kb = bytearray(k)
    kb[0] &= 248
    kb[31] &= 127
    kb[31] |= 64
    k_int = int.from_bytes(kb, "little")
    u_int = int.from_bytes(u, "little") & ((1 << 255) - 1)
    x_1 = u_int
    x_2, z_2 = 1, 0
    x_3, z_3 = u_int, 1
    swap = 0
    for t in range(254, -1, -1):
        k_t = (k_int >> t) & 1
        swap ^= k_t
        if swap:
            x_2, x_3 = x_3, x_2
            z_2, z_3 = z_3, z_2
        swap = k_t
        a = (x_2 + z_2) % _P
        aa = a * a % _P
        b = (x_2 - z_2) % _P
        bb = b * b % _P
        e = (aa - bb) % _P
        c = (x_3 + z_3) % _P
        d = (x_3 - z_3) % _P
        da = d * a % _P
        cb = c * b % _P
        x_3 = pow(da + cb, 2, _P)
        z_3 = x_1 * pow(da - cb, 2, _P) % _P
        x_2 = aa * bb % _P
        z_2 = e * (aa + _A24 * e) % _P
    if swap:
        x_2, x_3 = x_3, x_2
        z_2, z_3 = z_3, z_2
    res = x_2 * pow(z_2, _P - 2, _P) % _P
    return res.to_bytes(32, "little")


def x25519_public(private_bytes: bytes) -> bytes:
    base = bytes([9]) + bytes(31)
    return _x25519(private_bytes, base)


def x25519_shared(private_bytes: bytes, peer_public_bytes: bytes) -> bytes:
    return _x25519(private_bytes, peer_public_bytes)


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def b64d(text: str) -> bytes:
    return base64.b64decode(text)


def _b64url_nopad(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def keypair(urlsafe: bool = False) -> tuple:
    """Generate an X25519 key pair (Reality uses base64url, WireGuard uses base64)."""
    priv = bytearray(os.urandom(32))
    priv[0] &= 248
    priv[31] &= 127
    priv[31] |= 64
    priv_b = bytes(priv)
    pub_b = x25519_public(priv_b)
    enc = _b64url_nopad if urlsafe else b64
    return enc(priv_b), enc(pub_b)


def gen_uuid() -> str:
    return str(uuid.uuid4())


def rand_hex(n: int = 8) -> str:
    return secrets.token_hex(n)


def rand_b64(n: int = 16) -> str:
    return base64.b64encode(secrets.token_bytes(n)).decode()


def hash_password(password: str, salt: str = "") -> tuple:
    if not salt:
        salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 120000)
    return digest.hex(), salt


def session_token(password_hash: str) -> str:
    return hmac.new(password_hash.encode(), b"serverpanel-session-v1", hashlib.sha256).hexdigest()
