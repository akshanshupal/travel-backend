/**
 * Rate limiting for the authentication endpoints.
 *
 * Sails policies must each export a single function, so the shared limiter lives
 * here and `api/policies/rateLimit*.js` are thin wrappers around it.
 *
 * Uses Redis counters (already a dependency) so limits survive a restart and apply
 * across every server instance. Fails OPEN: if Redis is unavailable we log and
 * allow the request rather than locking users out.
 */

/** Attempts allowed per window, per IP + bucket. */
const LIMITS = {
    // Password login: brute-force target.
    signin: { max: 10, windowSeconds: 15 * 60 },
    // OTP request: abused for SMS/cost spam.
    otpRequest: { max: 5, windowSeconds: 15 * 60 },
    // OTP verification: short code guessing.
    otpVerify: { max: 10, windowSeconds: 15 * 60 },
};

/** Best-effort client IP; honours proxy headers when present. */
const clientIp = (req) => {
    const forwarded = String(req?.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
    return forwarded || req?.ip || req?.connection?.remoteAddress || "unknown";
};

/** Increments the counter for a bucket and reports whether the request may proceed. */
const bump = async (bucket, key, max, windowSeconds) => {
    const redis = sails.redis;
    const redisKey = `ratelimit:${bucket}:${key}`;

    const count = await redis.incr(redisKey);
    // First hit in the window starts the TTL.
    if (count === 1) await redis.expire(redisKey, windowSeconds);

    const ttl = await redis.ttl(redisKey);
    const resetSeconds = ttl > 0 ? ttl : windowSeconds;
    return { allowed: count <= max, remaining: Math.max(0, max - count), resetSeconds };
};

/**
 * Express/Sails middleware for one bucket.
 * @param {"signin"|"otpRequest"|"otpVerify"} bucket
 */
const guard = (bucket) => async function rateLimitPolicy(req, res, next) {
    const limit = LIMITS[bucket];
    if (!limit) return next();

    try {
        const result = await bump(bucket, clientIp(req), limit.max, limit.windowSeconds);
        if (!result.allowed) {
            sails.log.warn(`Rate limit hit: ${bucket} from ${clientIp(req)}`);
            res.set("Retry-After", String(result.resetSeconds));
            return res.status(429).send({
                code: "429",
                message: "Too many attempts. Please try again later.",
                details: { retryAfterSeconds: result.resetSeconds },
            });
        }
        return next();
    } catch (error) {
        // Never block logins because the limiter itself failed.
        sails.log.error(`Rate limiter unavailable for ${bucket}:`, error);
        return next();
    }
};

module.exports = { guard, LIMITS, clientIp };
