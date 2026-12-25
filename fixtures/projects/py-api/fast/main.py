import requests
from fastapi import APIRouter, FastAPI
from fastapi.staticfiles import StaticFiles

from .constants import VERSION
from .routers import users

app = FastAPI()
admin = FastAPI()
api = APIRouter()
api.include_router(users.router)
app.include_router(api, prefix=VERSION)
app.mount("/admin", admin)
app.mount("/static", StaticFiles(directory="static"), name="static")

SETTINGS = {"/debug": False}


@app.get("/")
def home():
    requests.get("/not-a-route")
    return SETTINGS.get("/debug")


@app.put(f"/{VERSION}/flags/{{name}}")
def set_flag(name: str):
    return name


@admin.patch("/settings")
def change_settings():
    return SETTINGS


app.add_api_route("/start", home, methods=["GET", "POST"])
