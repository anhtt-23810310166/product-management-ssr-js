const { client: defaultClient } = require("../config/redis");

const CACHE_KEYS = {
    HOME_DATA: "tz:home:data",
    CATEGORIES_TREE: "tz:categories:tree",
    SETTING_GENERAL: "tz:settings:general",
    SETTING_SEO: "tz:settings:seo"
};

const CACHE_TTL = {
    HOME_DATA: 60,
    CATEGORIES_TREE: 300,
    SETTINGS: 600
};

/**
 * Read-through Redis cache with graceful fallback to fetcher when Redis is offline or fails.
 */
const getOrSet = async (key, ttlSeconds, fetcher, redisClient = defaultClient) => {
    if (redisClient && redisClient.isReady) {
        try {
            const cached = await redisClient.get(key);
            if (cached !== null && cached !== undefined) {
                return JSON.parse(cached);
            }
        } catch (err) {
            // Fall through to fetcher on Redis read/JSON error
        }
    }

    const value = await fetcher();

    if (redisClient && redisClient.isReady && value !== undefined) {
        try {
            await redisClient.setEx(key, ttlSeconds, JSON.stringify(value));
        } catch (err) {
            // Non-fatal: DB data is still returned even if cache write fails
        }
    }

    return value;
};

/**
 * Delete one or more cache keys safely.
 */
const del = async (keys, redisClient = defaultClient) => {
    const list = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
    if (!redisClient || !redisClient.isReady || list.length === 0) return;

    try {
        await redisClient.del(list);
    } catch (err) {
        // Ignore cache delete errors so mutations never fail because of Redis
    }
};

const invalidateHome = (redisClient = defaultClient) => del(CACHE_KEYS.HOME_DATA, redisClient);

const invalidateCategories = (redisClient = defaultClient) =>
    del([CACHE_KEYS.CATEGORIES_TREE, CACHE_KEYS.HOME_DATA], redisClient);

const invalidateSettings = (redisClient = defaultClient) =>
    del([CACHE_KEYS.SETTING_GENERAL, CACHE_KEYS.SETTING_SEO], redisClient);

/**
 * Express middleware that runs the given invalidator after successful mutating requests.
 */
const invalidateOnMutation = (invalidator) => (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
        res.on("finish", () => {
            if (res.statusCode < 400) {
                Promise.resolve(invalidator()).catch(() => {});
            }
        });
    }
    next();
};

module.exports = {
    CACHE_KEYS,
    CACHE_TTL,
    getOrSet,
    del,
    invalidateHome,
    invalidateCategories,
    invalidateSettings,
    invalidateOnMutation
};
