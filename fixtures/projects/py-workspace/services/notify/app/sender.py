from shared.log import Logger

from .channels import Email


class Sender:
    logger: Logger

    def __init__(self, channel: Email | None = None) -> None:
        self.channel = channel

    def send(self, text: str) -> None:
        self.channel.open()
        self.logger.info(text)


def build() -> Sender:
    return Sender(Email())
