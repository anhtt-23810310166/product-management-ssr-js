const redis = require("redis");

const client = redis.createClient({
    url: process.env.REDIS_URL || "redis://127.0.0.1:6379",
    socket: {
        connectTimeout: 2000,
        reconnectStrategy: (retries) => {
            if (retries >= 3) return false;
            return Math.min(retries * 200, 1000);
        }
    }
});

let loggedUnavailable = false;
client.on("error", (err) => {
    if (!loggedUnavailable) {
        console.log("Redis unavailable, falling back to MongoDB:", err.message || err.code || err);
        loggedUnavailable = true;
    }
});

client.on("connect", () => {
    loggedUnavailable = false;
    console.log("Connected to Redis");
});

const connectRedis = async () => {
    if (process.env.NODE_ENV === "test") return false;
    try {
        if (!client.isOpen) {
            await client.connect();
        }
        return client.isReady;
    } catch (error) {
        if (!loggedUnavailable) {
            console.log("Redis unavailable, falling back to MongoDB:", error.message || error);
            loggedUnavailable = true;
        }
        return false;
    }
};

const isRedisReady = () => Boolean(client && client.isReady);

module.exports = {
    client,
    connectRedis,
    isRedisReady
};
