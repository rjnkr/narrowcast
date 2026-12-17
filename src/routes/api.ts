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

// Serves MCSSE credentials to the kiosk-device browser extension (see
// kiosk-extension/) that auto-fills the Keycloak login form — the kiosk has
// no other way to complete that login unattended. Gated by a shared token
// since this hands out plaintext credentials to anyone who can reach it.
router.get('/mcsse-credentials', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');

  const { MCSSE_USERNAME, MCSSE_PASSWORD, MCSSE_CREDENTIALS_TOKEN } = process.env;
  if (!MCSSE_USERNAME || !MCSSE_PASSWORD) {
    res.status(404).json({ error: 'not configured' });
    return;
  }
  if (!MCSSE_CREDENTIALS_TOKEN || req.query.token !== MCSSE_CREDENTIALS_TOKEN) {
    res.status(403).json({ error: 'invalid token' });
    return;
  }

  res.json({ username: MCSSE_USERNAME, password: MCSSE_PASSWORD });
});

export default router;
