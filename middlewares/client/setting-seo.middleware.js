const SettingSeo = require("../../models/setting-seo.model");
const cache = require("../../helpers/cache");

module.exports.settingSeo = async (req, res, next) => {
    try {
        const settingSeo = await cache.getOrSet(
            cache.CACHE_KEYS.SETTING_SEO,
            cache.CACHE_TTL.SETTINGS,
            () => SettingSeo.findOne({}).lean()
        );

        if (settingSeo) {
            res.locals.settingSeo = settingSeo;
        }
    } catch (error) {
        console.log("Setting SEO middleware error:", error);
    }

    next();
};
