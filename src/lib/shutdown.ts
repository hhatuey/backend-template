import type { Server } from 'node:http';
import { logger } from './logger.js';
import { config } from '../config.js';

let isShuttingDown = false;

/** Read by the readiness probe so k8s stops routing traffic once shutdown begins */
export function getIsShuttingDown(): boolean {
    return isShuttingDown;
}

interface CleanupTask {
    fn: () => Promise<void>;
    name?: string;
}

const cleanups: CleanupTask[] = [];

/**
 * Registers an async cleanup function to run during shutdown
 * (DB pools, message queue connections, etc).
 */
export function registerCleanup(fn: () => Promise<void>, name?: string): void {
    cleanups.push({ fn, name });
}

/**
 * Small delay before closing the server, to absorb the propagation lag
 * between k8s marking a pod NotReady and kube-proxy/ingress actually
 * removing it from the Service's routable endpoints. Without this, a
 * pod can refuse new connections while still receiving a trickle of
 * traffic for a second or two.
 */
const PRE_SHUTDOWN_DELAY_MS = isKubernetes() ? 3_000 : 0;

function isKubernetes(): boolean {
    return Boolean(process.env.KUBERNETES_SERVICE_HOST);
}

export function shutdown(signal: string, server: Server): void {
    if (isShuttingDown) {
        logger.info({ signal }, 'signal received again while already shutting down, ignoring');
        return;
    }
    isShuttingDown = true;
    logger.info({ signal }, 'shutdown initiated');

    const forceExitTimer = setTimeout(() => {
        logger.error({ timeoutMs: config.SHUTDOWN_TIMEOUT_MS }, 'forced exit after timeout');
        process.exit(1);
    }, config.SHUTDOWN_TIMEOUT_MS);

    void (async () => {
        try {
            if (PRE_SHUTDOWN_DELAY_MS > 0) {
                await new Promise((resolve) => setTimeout(resolve, PRE_SHUTDOWN_DELAY_MS));
            }

            // Stop accepting new connections; let in-flight requests finish.
            // The force-exit timer above is the hard backstop.
            server.closeIdleConnections?.();
            await closeServer(server);
            logger.info('http server closed');

            const results = await Promise.allSettled(
                cleanups.map(({ fn, name }) =>
                    fn().catch((err) => {
                        logger.error({ err, task: name }, 'cleanup task failed');
                        throw err;
                    })
                )
            );

            const failed = results.filter((r) => r.status === 'rejected');
            if (failed.length) {
                logger.error(
                    { failedCount: failed.length, totalCount: results.length },
                    'one or more cleanup tasks failed'
                );
            }

            clearTimeout(forceExitTimer);
            process.exit(failed.length ? 1 : 0);
        } catch (err) {
            logger.error({ err }, 'unexpected error during shutdown');
            clearTimeout(forceExitTimer);
            process.exit(1);
        }
    })();
}

function closeServer(server: Server): Promise<void> {
    return new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
    });
}
