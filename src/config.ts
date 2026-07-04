import { z } from 'zod';
import dotenv from 'dotenv';

// `quiet: true` suppresses dotenv's stdout "tip" messages (promotional
// noise from the package itself) — see dotenv changelog for context.
dotenv.config({ quiet: true });

/**
 * Validate all required environment variables at boot time.
 * Failing fast here (before the server starts listening) means
 * misconfiguration shows up as an immediate crash with a clear
 * message, instead of a mysterious runtime error minutes later.
 */
const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    ENABLE_CSP: z
        .string()
        .optional()
        .transform((v) => v !== '0'), // CSP on by default; opt out with ENABLE_CSP=0
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
    CORS_ORIGIN: z.string().optional(), // comma-separated list, unset = same-origin only
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
    console.error('❌ Invalid environment configuration:');
    console.error(parsed.error.flatten().fieldErrors);
    process.exit(1);
}

export const config = parsed.data;
export const isProduction = config.NODE_ENV === 'production';
