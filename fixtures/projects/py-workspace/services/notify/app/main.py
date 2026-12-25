from typing import Optional

from app import Email, Sender, build


def run(sender: Optional[Sender] = None):
    sender = sender or build()
    sender.send(Email.__name__)


def main() -> None:
    mail = Email()
    mail.open()
    Sender(mail).send("hola")
