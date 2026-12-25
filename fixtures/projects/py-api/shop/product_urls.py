from django.urls import path
from django.views.decorators.csrf import csrf_exempt

from . import views

urlpatterns = [
    path("", views.ProductList.as_view()),
    path("<int:pk>/", csrf_exempt(views.ProductDetail.as_view())),
    path("<slug:slug>/buy/", views.buy, name="buy"),
    path("search/<path:query>", views.search),
]
