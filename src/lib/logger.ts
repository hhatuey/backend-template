import { createRequire } from 'node:module';
import pino from 'pino';
import { config, isProduction } from '../config.js';

/**
 * In production (containers/k8s), logs go to stdout as plain JSON —
 * that's what log aggregators (Loki, CloudWatch, Datadog, etc.) expect,
 * and pretty-printing costs CPU for no benefit since nobody reads
 * container stdout directly in prod.
 *
 * In development, pino-pretty makes logs human-readable in the terminal.
 *
 * pino-pretty is a devDependency and is NOT installed in the production
 * image (see Dockerfile: `npm ci --omit=dev`). Relying on NODE_ENV alone
 * to avoid loading it is a single point of failure — if that env var is
 * ever misconfigured in a deployment manifest, the app would hard-crash
 * on boot. This checks whether the module actually resolves first, so
 * misconfiguration degrades to plain JSON logs instead of a crash loop.
 */
function prettyTransportIsAvailable(): boolean {
    try {
        createRequire(import.meta.url).resolve('pino-pretty');
        return true;
    } catch {
        return false;
    }
}

const usePretty = !isProduction && prettyTransportIsAvailable();

export const logger = pino({
    level: config.LOG_LEVEL,
    ...(usePretty
        ? {
              transport: {
                  target: 'pino-pretty',
                  options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
              },
          }
        : {}),
});
