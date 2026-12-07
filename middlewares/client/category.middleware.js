const ProductCategory = require("../../models/product-category.model");
const ArticleCategory = require("../../models/article-category.model");
const cache = require("../../helpers/cache");

// Hàm xây dựng cây phân cấp từ danh sách phẳng
const buildTree = (items, parentId = "") => {
    const tree = [];
    for (const item of items) {
        if ((item.parent_id || "") === parentId) {
            const idStr = String(item._id);
            const children = buildTree(items, idStr);
            tree.push({
                _id: idStr,
                title: item.title,
                slug: item.slug,
                thumbnail: item.thumbnail,
                children: children
            });
        }
    }
    return tree;
};

// [Middleware] Lấy danh mục sản phẩm & bài viết cho menu client
module.exports.categoryMiddleware = async (req, res, next) => {
    try {
        const cachedTrees = await cache.getOrSet(
            cache.CACHE_KEYS.CATEGORIES_TREE,
            cache.CACHE_TTL.CATEGORIES_TREE,
            async () => {
                // Lấy danh mục sản phẩm (active, chưa xóa)
                const productCategories = await ProductCategory.find({
                    status: "active",
                    deleted: false
                }).sort({ position: "asc" }).lean();

                // Lấy danh mục bài viết (active, chưa xóa)
                const articleCategories = await ArticleCategory.find({
                    status: "active",
                    deleted: false
                }).sort({ position: "asc" }).lean();

                return {
                    productCategories: buildTree(productCategories),
                    articleCategories: buildTree(articleCategories)
                };
            }
        );

        res.locals.productCategories = cachedTrees.productCategories || [];
        res.locals.articleCategories = cachedTrees.articleCategories || [];
    } catch (error) {
        console.log("Category middleware error:", error);
        res.locals.productCategories = [];
        res.locals.articleCategories = [];
    }

    next();
};
