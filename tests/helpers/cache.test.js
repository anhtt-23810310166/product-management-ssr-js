const {
    CACHE_KEYS,
    CACHE_TTL,
    getOrSet,
    del,
    invalidateHome,
    invalidateCategories,
    invalidateSettings,
    invalidateOnMutation
} = require("../../helpers/cache");

describe("helpers/cache", () => {
    test("trả về dữ liệu từ Redis khi cache hit mà không gọi fetcher", async () => {
        const mockRedis = {
            isReady: true,
            get: jest.fn().mockResolvedValue(JSON.stringify({ items: [1, 2, 3] })),
            setEx: jest.fn()
        };
        const fetcher = jest.fn();

        const result = await getOrSet("tz:test", 60, fetcher, mockRedis);

        expect(result).toEqual({ items: [1, 2, 3] });
        expect(mockRedis.get).toHaveBeenCalledWith("tz:test");
        expect(fetcher).not.toHaveBeenCalled();
        expect(mockRedis.setEx).not.toHaveBeenCalled();
    });

    test("gọi fetcher và ghi Redis với TTL khi cache miss", async () => {
        const mockRedis = {
            isReady: true,
            get: jest.fn().mockResolvedValue(null),
            setEx: jest.fn().mockResolvedValue("OK")
        };
        const fetcher = jest.fn().mockResolvedValue({ ok: true });

        const result = await getOrSet("tz:test", 120, fetcher, mockRedis);

        expect(result).toEqual({ ok: true });
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(mockRedis.setEx).toHaveBeenCalledWith("tz:test", 120, JSON.stringify({ ok: true }));
    });

    test("fallback về fetcher khi Redis chưa sẵn sàng hoặc lỗi", async () => {
        const offlineRedis = { isReady: false, get: jest.fn(), setEx: jest.fn() };
        const fetcherOffline = jest.fn().mockResolvedValue("db-data");
        expect(await getOrSet("tz:test", 60, fetcherOffline, offlineRedis)).toBe("db-data");
        expect(offlineRedis.get).not.toHaveBeenCalled();

        const brokenRedis = {
            isReady: true,
            get: jest.fn().mockRejectedValue(new Error("ECONNRESET")),
            setEx: jest.fn().mockRejectedValue(new Error("ECONNRESET"))
        };
        const fetcherBroken = jest.fn().mockResolvedValue("fallback-data");
        expect(await getOrSet("tz:test", 60, fetcherBroken, brokenRedis)).toBe("fallback-data");
        expect(fetcherBroken).toHaveBeenCalledTimes(1);
    });

    test("xóa đúng danh sách key khi invalidate", async () => {
        const mockRedis = {
            isReady: true,
            del: jest.fn().mockResolvedValue(1)
        };

        await del("custom:key", mockRedis);
        await invalidateHome(mockRedis);
        await invalidateCategories(mockRedis);
        await invalidateSettings(mockRedis);

        expect(mockRedis.del).toHaveBeenNthCalledWith(1, ["custom:key"]);
        expect(mockRedis.del).toHaveBeenNthCalledWith(2, [CACHE_KEYS.HOME_DATA]);
        expect(mockRedis.del).toHaveBeenNthCalledWith(3, [CACHE_KEYS.CATEGORIES_TREE, CACHE_KEYS.HOME_DATA]);
        expect(mockRedis.del).toHaveBeenNthCalledWith(4, [CACHE_KEYS.SETTING_GENERAL, CACHE_KEYS.SETTING_SEO]);
        expect(CACHE_TTL.HOME_DATA).toBe(60);
    });

    test("invalidateOnMutation chỉ invalidate trên request thay đổi dữ liệu thành công", () => {
        const invalidator = jest.fn().mockResolvedValue();
        const middleware = invalidateOnMutation(invalidator);

        const runReq = (method, statusCode) => {
            let finishHandler;
            const res = {
                statusCode,
                on: jest.fn((event, cb) => {
                    if (event === "finish") finishHandler = cb;
                })
            };
            const next = jest.fn();
            middleware({ method }, res, next);
            expect(next).toHaveBeenCalledTimes(1);
            if (finishHandler) finishHandler();
        };

        runReq("GET", 200);
        expect(invalidator).not.toHaveBeenCalled();

        runReq("POST", 400);
        expect(invalidator).not.toHaveBeenCalled();

        runReq("PATCH", 302);
        expect(invalidator).toHaveBeenCalledTimes(1);
    });
});
