from app.main import Billing
from app.models import Invoice


def test_charge():
    billing = Billing()
    assert isinstance(billing.charge(1), Invoice)
