import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { pinoHttp } from 'pino-http';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { healthRouter } from './routes/health.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

/**
 * Building the app as a plain factory function (no side effects like
 * .listen() or process.on()) keeps it independently testable — you can
 * spin up `createApp()` in a test with supertest without binding a
 * real port or wiring signal handlers.
 */
export function createApp(): Express {
    const app = express();

    // Required behind k8s ingress / cloud load balancers so req.ip,
    // req.secure, and rate limiting see the real client IP from
    // X-Forwarded-For rather than the load balancer's IP.
    app.set('trust proxy', 1);

    app.use(
        helmet({
            crossOriginEmbedderPolicy: false,
            ...(config.ENABLE_CSP ? {} : { contentSecurityPolicy: false }),
        })
    );

    if (config.CORS_ORIGIN) {
        const origins = config.CORS_ORIGIN.split(',').map((o) => o.trim());
        app.use(cors({ origin: origins }));
    }

    app.use(express.json({ limit: '1mb' }));

    // Structured request logging with a per-request correlation id,
    // auto-redacts Authorization/Cookie headers.
    app.use(
        pinoHttp({
            logger,
            redact: ['req.headers.authorization', 'req.headers.cookie'],
            // Without this, pino-http logs every non-2xx response (including
            // our own expected 503s from /ready during shutdown) at 'error'
            // level — noisy and misleading for alerting on real errors.
            customLogLevel: (_req, res, err) => {
                if (err || res.statusCode >= 500) return 'error';
                if (res.statusCode >= 400) return 'warn';
                return 'info';
            },
            // k8s hits /live and /ready every few seconds; logging each one
            // is pure noise. The verbose /api/health/ endpoint still logs
            // normally since it's meant for humans checking in, not probes.
            autoLogging: {
                ignore: (req) => req.url === '/api/health/live' || req.url === '/api/health/ready',
            },
        })
    );

    app.use('/api/health', healthRouter);

    // --- Application routes go here ---
    // app.use('/api/widgets', widgetsRouter);

    app.use(notFoundHandler);
    app.use(errorHandler);

    return app;
}
