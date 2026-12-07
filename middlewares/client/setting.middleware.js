const SettingGeneral = require("../../models/setting-general.model");
const cache = require("../../helpers/cache");

module.exports.settingGeneral = async (req, res, next) => {
    try {
        const settingGeneral = await cache.getOrSet(
            cache.CACHE_KEYS.SETTING_GENERAL,
            cache.CACHE_TTL.SETTINGS,
            () => SettingGeneral.findOne({}).lean()
        );

        if (settingGeneral) {
            res.locals.settingGeneral = settingGeneral;
        }
    } catch (error) {
        console.log("Setting general middleware error:", error);
    }

    next();
};
