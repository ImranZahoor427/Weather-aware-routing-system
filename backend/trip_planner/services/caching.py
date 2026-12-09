import hashlib
import json

from django.core.cache import caches

SCHEMA_VERSION = 2


def cache_key(namespace, base_url, params):
    identity = json.dumps(
        {"v": SCHEMA_VERSION, "base_url": base_url, "params": params}, sort_keys=True, separators=(",", ":")
    )
    return f"{namespace}:{hashlib.sha256(identity.encode()).hexdigest()}"


def cached(alias, key, seconds, compute):
    if seconds <= 0:
        return compute()
    store = caches[alias]
    value = store.get(key)
    if value is None:
        value = compute()
        store.set(key, value, seconds)
    return value
