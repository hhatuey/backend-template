import type { NextFunction, Request, Response } from 'express';
import { logger } from '../lib/logger.js';
import { isProduction } from '../config.js';

/**
 * Central error handler. Must be registered LAST, after all routes,
 * and must have exactly 4 parameters for Express to recognize it as
 * an error handler (arity matters, even though `next` is unused).
 *
 * Express 5 auto-forwards rejected promises from async route handlers
 * here, so you don't need try/catch + next(err) in every route.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
    const error = err instanceof Error ? err : new Error('Unknown error');

    logger.error({ err: error, method: req.method, path: req.path }, 'request error');

    if (res.headersSent) {
        // Response already started streaming; delegate to Express's
        // default handler, which just closes the connection.
        return;
    }

    res.status(500).json({
        error: 'Internal server error',
        // Never leak stack traces or internal error messages to clients in prod
        ...(isProduction ? {} : { message: error.message, stack: error.stack }),
    });
}

export function notFoundHandler(req: Request, res: Response): void {
    res.status(404).json({ error: 'Not found', path: req.path });
}
