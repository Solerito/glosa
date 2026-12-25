from flask import Flask

from web.blog import bp


def create_app():
    app = Flask(__name__)
    app.register_blueprint(bp, url_prefix="/news")

    @app.route("/health")
    def health():
        return "ok"

    @app.post("/login")
    def login():
        cache = {}
        return cache.get("/session", "")

    return app
