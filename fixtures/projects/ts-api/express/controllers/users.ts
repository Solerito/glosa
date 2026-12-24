import type { Request, Response } from "express";

export function listUsers(_req: Request, res: Response) {
  res.json([]);
}

export function showUser(req: Request, res: Response) {
  res.json({ id: req.params.id });
}

export const createUser = async (_req: Request, res: Response) => {
  res.status(201).end();
};
