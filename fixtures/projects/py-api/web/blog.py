from flask import Blueprint

bp = Blueprint("blog", __name__, url_prefix="/blog")
comments = Blueprint("comments", __name__)


@bp.route("/")
def index():
    return "posts"


@bp.route("/<int:post_id>", methods=["GET", "POST"])
def detail(post_id):
    return str(post_id)


@comments.delete("/<comment_id>")
def remove(comment_id):
    return ""


def archive():
    return "old"


bp.add_url_rule("/archive/<path:slug>", view_func=archive)
bp.register_blueprint(comments, url_prefix="/comments")
