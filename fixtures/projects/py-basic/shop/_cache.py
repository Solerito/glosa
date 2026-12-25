"""Memoria de lo ya pedido."""

STORE: dict = {}


class Entry:
    def __init__(self, value):
        self.value = value
        self._age = 0

    def __repr__(self):
        return repr(self.value)


def remember(key, value):
    """Guarda un valor.

    @param key: La clave.
    @type key: str
    @param value: Lo que se guarda.
    @return: La entrada.
    @rtype: Entry
    """
    with lock:
        STORE[key] = entry = Entry(value)
    return entry


def _forget(key):
    STORE.pop(key, None)
