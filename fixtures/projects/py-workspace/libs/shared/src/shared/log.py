"""Registro común a los servicios."""


class Logger:
    def info(self, message: str) -> None:
        pass


def get_logger() -> Logger:
    return Logger()
