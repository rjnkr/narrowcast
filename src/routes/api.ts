import { Router, Request, Response } from 'express';
import { getCache } from '../cache/store';
import { StatusResponse } from '../types';

const router = Router();

let isOnline = false;
export function setOnlineStatus(online: boolean): void {
  isOnline = online;
}

router.get('/status', (_req: Request, res: Response) => {
  const cache = getCache();
  const response: StatusResponse = {
    online: isOnline,
    lastRefresh: cache.lastRefresh,
  };
  res.json(response);
});

export default router;
