// 🚨 Must run before any import that makes outbound requests: some
// container networks resolve IPv6 first and hang/fail on DNS lookups.
import * as dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');

import { createServer } from 'node:http';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';
import { shutdown } from './lib/shutdown.js';

const app = createApp();
const httpServer = createServer(app);

// Bound to the timeout used by the shutdown module for consistency,
// but this one guards against a single slow *request*, not shutdown.
httpServer.requestTimeout = 30_000;

// Must exceed your load balancer/ingress idle timeout, or you'll see
// intermittent 502s when the LB reuses a connection Node just closed.
httpServer.keepAliveTimeout = 61_000;
httpServer.headersTimeout = 65_000; // must be > keepAliveTimeout

httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
        logger.fatal({ port: config.PORT }, 'port already in use');
    } else {
        logger.fatal({ err }, 'server error');
    }
    process.exit(1);
});

// A best-effort, time-boxed cleanup attempt is safer than none at all —
// shutdown()'s own force-exit timer still protects against hangs even
// though process state may technically be inconsistent post-exception.
process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'uncaught exception');
    shutdown('uncaughtException', httpServer);
});

process.on('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'unhandled rejection');
    shutdown('unhandledRejection', httpServer);
});

process.on('SIGINT', () => shutdown('SIGINT', httpServer));
process.on('SIGTERM', () => shutdown('SIGTERM', httpServer));

httpServer.listen(config.PORT, config.HOST, () => {
    logger.info({ host: config.HOST, port: config.PORT }, 'server started');
});
