"""Firma de etiquetas con :mod:`hmac`."""


class Signer:
    """Firma textos con una clave.

    Se usa como :class:`~shop.signing.Signer`; ver
    :ref:`cómo se firma <signing>`.

    Un ejemplo::

        Signer().sign(":class:`Signer`")
    """

    def sign(self, value):
        """Firma ``value``, como :func:`hmac.new`.

        :param value: Un :py:class:`str`.
        :rtype: :class:`str`
        :raises :exc:`ValueError`: Si está vacío. Ver :meth:`~Signer.check`.

        >>> Signer().sign(":func:`x`")
        """
        return value

    def check(self):
        """Sin cerrar :class:`Signer, y vacía :class:``."""
