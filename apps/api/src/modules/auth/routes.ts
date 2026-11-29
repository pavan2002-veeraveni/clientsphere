import { Router, type Request, type Response } from 'express';
import {
  forgotPasswordSchema,
  loginSchema,
  registerOrgSchema,
  resetPasswordSchema,
} from '@clientsphere/validation';
import { env } from '../../config/env.js';
import { authenticate, verifyCsrfCookie } from '../../middleware/auth.js';
import { authRateLimiter } from '../../middleware/rate-limit.js';
import { validate } from '../../middleware/validate.js';
import { UnauthorizedError } from '../../utils/errors.js';
import { sendSuccess } from '../../utils/response.js';
import { authService } from './service.js';

export const authRouter = Router();

function setAuthCookies(res: Response, refreshToken: string, csrfToken: string) {
  res.cookie('cs_refresh', refreshToken, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/api/v1/auth',
    maxAge: 7 * 86_400_000,
  });
  res.cookie('cs_csrf', csrfToken, {
    httpOnly: false,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 86_400_000,
  });
}

authRouter.post(
  '/login',
  authRateLimiter,
  validate({ body: loginSchema }),
  async (req: Request, res: Response) => {
    const result = await authService.login({
      ...req.body,
      ipAddress: req.ip,
      userAgent: req.header('user-agent'),
      requestId: req.requestId,
    });
    setAuthCookies(res, result.refreshToken, result.csrfToken);
    sendSuccess(res, 'Authenticated successfully', {
      accessToken: result.accessToken,
      csrfToken: result.csrfToken,
      user: result.user,
    });
  }
);

authRouter.post(
  '/register-organization',
  authRateLimiter,
  validate({ body: registerOrgSchema }),
  async (req: Request, res: Response) => {
    const result = await authService.registerOrganization({
      ...req.body,
      ipAddress: req.ip,
      requestId: req.requestId,
    });
    setAuthCookies(res, result.refreshToken, result.csrfToken);
    sendSuccess(
      res,
      'Organization onboarded successfully',
      {
        accessToken: result.accessToken,
        csrfToken: result.csrfToken,
        user: result.user,
      },
      201
    );
  }
);

authRouter.post('/refresh', verifyCsrfCookie, async (req: Request, res: Response) => {
  const token = (req.cookies?.cs_refresh as string | undefined) || req.body?.refreshToken;
  if (!token) {
    throw new UnauthorizedError('Missing refresh token');
  }
  const result = await authService.refresh(token, req.ip, req.requestId);
  setAuthCookies(res, result.refreshToken, result.csrfToken);
  sendSuccess(res, 'Token rotated successfully', {
    accessToken: result.accessToken,
    csrfToken: result.csrfToken,
    user: result.user,
  });
});

authRouter.post('/logout', authenticate, async (req: Request, res: Response) => {
  await authService.logout(req.auth!.sessionId, req.auth!.organizationId, req.auth!.userId, req.requestId);
  res.clearCookie('cs_refresh', { path: '/api/v1/auth' });
  res.clearCookie('cs_csrf', { path: '/' });
  sendSuccess(res, 'Logged out successfully', null);
});

authRouter.post(
  '/forgot-password',
  authRateLimiter,
  validate({ body: forgotPasswordSchema }),
  async (req: Request, res: Response) => {
    const data = await authService.forgotPassword(req.body.email, req.body.organizationSlug);
    sendSuccess(res, 'If the account exists, reset instructions have been issued', data);
  }
);

authRouter.post(
  '/reset-password',
  authRateLimiter,
  validate({ body: resetPasswordSchema }),
  async (req: Request, res: Response) => {
    await authService.resetPassword(req.body.token, req.body.newPassword);
    sendSuccess(res, 'Password reset completed', null);
  }
);

authRouter.get('/me', authenticate, async (req: Request, res: Response) => {
  const user = await authService.getMe(req.auth!.userId, req.auth!.organizationId);
  sendSuccess(res, 'Authenticated profile retrieved', user);
});

authRouter.get('/sessions', authenticate, async (req: Request, res: Response) => {
  const sessions = await authService.listSessions(req.auth!.userId, req.auth!.organizationId);
  sendSuccess(res, 'Active sessions retrieved', sessions);
});

authRouter.delete('/sessions/:id', authenticate, async (req: Request, res: Response) => {
  await authService.revokeSession(
    String(req.params.id),
    req.auth!.userId,
    req.auth!.organizationId,
    req.requestId
  );
  sendSuccess(res, 'Session revoked', null);
});
