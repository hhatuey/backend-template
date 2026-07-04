import { Router } from 'express';
import { getIsShuttingDown } from '../lib/shutdown.js';

export const healthRouter = Router();

/**
 * Liveness: "is the process alive at all?" Kubernetes restarts the pod
 * if this fails. Keep this check trivial — it should only fail if the
 * process is truly wedged, never due to a slow downstream dependency
 * (that's what readiness is for). A flaky liveness probe causes
 * unnecessary restart loops.
 */
healthRouter.get('/live', (_req, res) => {
    res.status(200).json({ status: 'ok' });
});

/**
 * Readiness: "should traffic be routed to this pod right now?"
 * Kubernetes stops sending traffic (removes from Service endpoints)
 * if this fails, but does NOT restart the pod. Fails during shutdown
 * so in-flight drains cleanly instead of receiving new requests.
 */
healthRouter.get('/ready', (_req, res) => {
    if (getIsShuttingDown()) {
        return res.status(503).json({ status: 'shutting_down' });
    }
    res.status(200).json({ status: 'ok' });
});

/**
 * Verbose diagnostics — not consumed by k8s probes, useful for humans
 * hitting the endpoint directly to check on a running instance.
 */
healthRouter.get('/', (_req, res) => {
    const memoryUsage = process.memoryUsage();
    res.status(getIsShuttingDown() ? 503 : 200).json({
        status: getIsShuttingDown() ? 'shutting_down' : 'ok',
        uptimeSeconds: Math.floor(process.uptime()),
        memory: {
            rssMb: Math.round(memoryUsage.rss / 1024 / 1024),
            heapUsedMb: Math.round(memoryUsage.heapUsed / 1024 / 1024),
            heapTotalMb: Math.round(memoryUsage.heapTotal / 1024 / 1024),
        },
        pid: process.pid,
        timestamp: new Date().toISOString(),
    });
});
