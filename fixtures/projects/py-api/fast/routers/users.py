from fastapi import APIRouter

router = APIRouter(prefix="/users")


@router.get("")
async def list_users():
    return []


@router.post("/", status_code=201)
async def create_user(data: dict):
    return data


@router.get("/{user_id}")
async def read_user(user_id: int):
    return {"id": user_id}


@router.delete("/{user_id:int}/files/{file_path:path}")
async def delete_file(user_id: int, file_path: str):
    return None


@router.api_route("/search", methods=["GET", "HEAD"])
def search(q: str = ""):
    return q


@router.websocket("/feed")
async def feed(socket):
    await socket.accept()
