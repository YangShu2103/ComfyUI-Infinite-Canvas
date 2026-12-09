"""API Key 的落盘加密：只用标准库，不引入依赖。

为什么要做：canvas_settings.json 会被备份、截图、跟着 user 目录一起拷走，
明文 key 一旦泄出去就是别人的账单。加密后文件里只有 `enc:v1:...` 这种密文。

怎么做的：主密钥是 32 字节随机数，存在同一数据目录的 `secret.key`（0600），
密文用 HMAC-SHA256 计数器模式做流加密，附 16 字节 HMAC 标签校验完整性
（文件被改坏时解密返回空串，而不是吐出半截垃圾 key）。

边界：这是「防文件泄露」，不是防本机攻击者——能读到 secret.key 的人也能解密。
真要防住本机，得让用户每次启动手输主密码，对插件场景来说太重了。
"""

import base64
import hashlib
import hmac
import os
import secrets as _secrets

from .paths import _data_dir

# 密文前缀：前端靠它认出「这是后端发回来的密文，不是我该当新 key 存的东西」
TAG = "enc:v1:"

_KEY_BYTES = 32
_NONCE_BYTES = 16
_TAG_BYTES = 16

_master_cache = None


def _secret_path():
    return os.path.join(_data_dir(), "secret.key")


def _master_key():
    """取主密钥；没有就生成一个（32 字节，base64 存盘）。"""
    global _master_cache
    if _master_cache:
        return _master_cache

    path = _secret_path()
    raw = b""
    try:
        if os.path.isfile(path):
            with open(path, "rb") as handle:
                raw = base64.b64decode(handle.read().strip() or b"")
    except Exception:
        raw = b""

    if len(raw) != _KEY_BYTES:
        raw = _secrets.token_bytes(_KEY_BYTES)
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as handle:
                handle.write(base64.b64encode(raw))
            try:
                os.chmod(path, 0o600)
            except OSError:
                pass
        except Exception:
            # 写不进去（只读挂载等）：本次进程内仍可用，只是重启后解不开旧密文
            pass

    _master_cache = raw
    return raw


def _keystream(key, nonce, length):
    """HMAC-SHA256 计数器模式，够长就截断。"""
    out = bytearray()
    counter = 0
    while len(out) < length:
        block = hmac.new(key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
        out.extend(block)
        counter += 1
    return bytes(out[:length])


def is_secret(value):
    """这个字符串是不是我们自己加密出来的密文。"""
    return isinstance(value, str) and value.startswith(TAG)


def encrypt_secret(plain):
    """明文 -> `enc:v1:...`；空串原样返回空串。"""
    text = str(plain or "")
    if not text:
        return ""
    if is_secret(text):
        # 已经是密文就别再套一层（重复加密会让长度翻倍，且再也解不回明文）
        return text

    key = _master_key()
    nonce = _secrets.token_bytes(_NONCE_BYTES)
    data = text.encode("utf-8")
    cipher = bytes(a ^ b for a, b in zip(data, _keystream(key, nonce, len(data))))
    tag = hmac.new(key, nonce + cipher, hashlib.sha256).digest()[:_TAG_BYTES]
    blob = nonce + tag + cipher
    return TAG + base64.urlsafe_b64encode(blob).decode("ascii")


def decrypt_secret(value):
    """密文 -> 明文。不是密文的值原样返回（手写的明文 key 仍能用）；
    密文损坏 / 换了 secret.key 返回空串。"""
    text = str(value or "")
    if not text:
        return ""
    if not is_secret(text):
        # 手写的明文 key：原样用，不报错
        return text

    try:
        blob = base64.urlsafe_b64decode(text[len(TAG):].encode("ascii"))
        if len(blob) <= _NONCE_BYTES + _TAG_BYTES:
            return ""
        nonce = blob[:_NONCE_BYTES]
        tag = blob[_NONCE_BYTES:_NONCE_BYTES + _TAG_BYTES]
        cipher = blob[_NONCE_BYTES + _TAG_BYTES:]
        key = _master_key()
        expect = hmac.new(key, nonce + cipher, hashlib.sha256).digest()[:_TAG_BYTES]
        if not hmac.compare_digest(tag, expect):
            return ""
        plain = bytes(a ^ b for a, b in zip(cipher, _keystream(key, nonce, len(cipher))))
        return plain.decode("utf-8")
    except Exception:
        return ""


def mask_secret(plain, head=4, tail=4):
    """给日志 / 回执用的遮罩：sk-abcd…wxyz。"""
    text = str(plain or "")
    if not text:
        return ""
    if len(text) <= head + tail:
        return "*" * len(text)
    return f"{text[:head]}…{text[-tail:]}"
