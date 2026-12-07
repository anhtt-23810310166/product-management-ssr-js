const Product = require("../../models/product.model");
const Article = require("../../models/article.model");
const FlashSale = require("../../models/flash-sale.model");
const cache = require("../../helpers/cache");

// [GET] /
module.exports.index = async (req, res) => {
    try {
        const homeData = await cache.getOrSet(
            cache.CACHE_KEYS.HOME_DATA,
            cache.CACHE_TTL.HOME_DATA,
            async () => {
                // Sản phẩm nổi bật
                const featuredProducts = await Product.find({
                    featured: true,
                    status: "active",
                    deleted: false,
                    stock: { $gt: 0 }
                }).sort({ position: "desc" }).limit(4).lean();

                // Sản phẩm mới nhất
                const newestProducts = await Product.find({
                    status: "active",
                    deleted: false,
                    stock: { $gt: 0 }
                }).sort({ createdAt: -1 }).limit(4).lean();

                // Bài viết mới nhất cho trang chủ
                const featuredArticles = await Article.find({
                    status: "active",
                    deleted: false
                }).sort({ position: "desc", createdAt: -1 }).limit(6).lean();

                // Flash Sale đang diễn ra
                const now = new Date();
                let flashSale = null;
                const activeFlashSale = await FlashSale.findOne({
                    status: "active",
                    deleted: false,
                    startTime: { $lte: now },
                    endTime: { $gte: now }
                }).sort({ createdAt: -1 }).lean();

                if (activeFlashSale && activeFlashSale.products && activeFlashSale.products.length > 0) {
                    const productIds = activeFlashSale.products.map(p => p.product_id);
                    const flashProducts = await Product.find({
                        _id: { $in: productIds },
                        deleted: false,
                        status: "active"
                    }).lean();

                    const flashSaleProducts = activeFlashSale.products.map(fp => {
                        const prod = flashProducts.find(p => String(p._id) === String(fp.product_id));
                        if (!prod) return null;
                        return {
                            ...prod,
                            flashDiscountPercentage: fp.discountPercentage,
                            flashStock: fp.stock,
                            flashSold: fp.sold
                        };
                    }).filter(p => p && p.flashSold < p.flashStock); // Ẩn sản phẩm flash sale nếu đã bán hết số lượng cho phép

                    flashSale = {
                        title: activeFlashSale.title,
                        endTime: new Date(activeFlashSale.endTime).toISOString(),
                        products: flashSaleProducts
                    };
                }

                return {
                    featuredProducts,
                    newestProducts,
                    featuredArticles,
                    flashSale
                };
            }
        );

        const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");

        res.render("client/pages/home/index", {
            title: "Trang chủ",
            canonicalUrl: `${baseUrl}/`,
            featuredProducts: homeData.featuredProducts,
            newestProducts: homeData.newestProducts,
            featuredArticles: homeData.featuredArticles,
            flashSale: homeData.flashSale
        });
    } catch (error) {
        console.log(error);
        res.render("client/pages/home/index", {
            title: "Trang chủ",
            featuredProducts: [],
            newestProducts: [],
            featuredArticles: [],
            flashSale: null
        });
    }
};
