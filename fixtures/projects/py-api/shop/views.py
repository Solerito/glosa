from django.views import View
from django.views.decorators.http import require_GET, require_http_methods, require_POST
from rest_framework.decorators import api_view


@require_GET
def home(request):
    return "home"


@require_http_methods(["GET", "DELETE"])
def order(request, order_id):
    return order_id


def legacy(request, code):
    return code


class ProductList(View):
    def get(self, request):
        return []

    def post(self, request):
        return []


class ProductDetail(View):
    template_name = "product.html"


@require_POST
def buy(request, slug):
    return slug


@api_view(["GET", "POST"])
def search(request, query):
    return query
