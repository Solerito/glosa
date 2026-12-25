import app.util
from app import util
from shared.log import get_logger

from . import models
from .gone import thing
from .models import *
from .models import _round

try:
    import tomllib
except ImportError:
    import tomli as tomllib


class Billing:
    def __init__(self) -> None:
        self.logger = get_logger()

    def charge(self, total) -> Invoice:
        invoice = Invoice(_round(total))
        invoice.save()
        models.Draft()
        util.today()
        app.util.today()
        thing()
        return invoice
