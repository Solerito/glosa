import { Router } from "express";
import { auth } from "../middleware";
import { createUser, listUsers, showUser } from "../controllers/users";

const router = Router();

router.get("/", listUsers);
router.get("/:id(\\d+)", auth, showUser);
router.post("/", [auth], createUser);
router.route("/:id/avatar").put(auth, uploadAvatar).delete(removeAvatar);

export function uploadAvatar() {}

function removeAvatar() {}

export default router;
