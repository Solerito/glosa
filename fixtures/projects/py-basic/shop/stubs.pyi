from typing import Any

VERSION: str

def parse(text: str, *, strict: bool = ...) -> Any: ...

class Parser:
    encoding: str
    def feed(self, data: bytes) -> None: ...
    @property
    def done(self) -> bool: ...
