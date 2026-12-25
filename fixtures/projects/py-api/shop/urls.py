from django.contrib import admin
from django.urls import include, path, re_path

from shop import views

urlpatterns = [
    path("", views.home),
    path("admin/", admin.site.urls),
    path("products/", include("shop.product_urls")),
    re_path(r"^orders/(?P<order_id>\d+)/$", views.order),
    re_path(r"^legacy/(\w+)/$", views.legacy),
]
