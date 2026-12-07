const Product = require("../../models/product.model");
const Order = require("../../models/order.model");
const Cart = require("../../models/cart.model");
const FlashSale = require("../../models/flash-sale.model");
const {
    getDiscountedPrice,
    getCartTotalQuantity,
    calculateCartTotal
} = require("../../helpers/product");
const vnpayHelper = require("../../helpers/vnpay");
const zalopayHelper = require("../../helpers/zalopay");
const sendMailHelper = require("../../helpers/sendMail");
const discountService = require("../../services/discount.service");
const { calculateShippingFee, getProvinceList } = require("../../helpers/shipping");
const loyalty = require("../../helpers/loyalty");
const cache = require("../../helpers/cache");

// Helper: Lấy Map Flash Sale đang chạy cho danh sách productId (key: productId string -> discountPercentage)
const getActiveFlashDiscountMap = async (productIds) => {
    const map = new Map();
    if (!Array.isArray(productIds) || productIds.length === 0) return map;

    const now = new Date();
    const activeSales = await FlashSale.find({
        status: "active",
        deleted: false,
        startTime: { $lte: now },
        endTime: { $gte: now },
        "products.product_id": { $in: productIds }
    });

    for (const sale of activeSales) {
        for (const fp of sale.products || []) {
            if (!fp.product_id) continue;
            if ((fp.sold || 0) < (fp.stock || 0) && fp.discountPercentage > 0) {
                const pid = fp.product_id.toString();
                const prev = map.get(pid) || 0;
                if (fp.discountPercentage > prev) {
                    map.set(pid, fp.discountPercentage);
                }
            }
        }
    }
    return map;
};

// Helper: Lấy cartItems và cartTotal từ Cart document
const getCartDetails = async (cart) => {
    const productIds = cart.items.map(item => item.productId);
    const products = await Product.find({
        _id: { $in: productIds },
        deleted: false
    });
    const flashMap = await getActiveFlashDiscountMap(products.map(p => p._id));

    const cartItems = [];
    let cartTotal = 0;

    for (const item of cart.items) {
        const product = products.find(p => p.id === item.productId);
        if (product) {
            let variant = null;
            if (item.variantId && product.variants) {
                variant = product.variants.find(v => v._id.toString() === item.variantId.toString());
            }

            const flashPct = flashMap.get(product.id) || 0;
            const unitPrice = getDiscountedPrice(product, variant, flashPct);
            const itemTotal = unitPrice * item.quantity;
            cartTotal += itemTotal;

            cartItems.push({
                itemId: item._id,
                product,
                variant,
                variantInfo: item.variantInfo,
                quantity: item.quantity,
                unitPrice,
                flashDiscountPercentage: flashPct,
                itemTotal
            });
        }
    }

    return { cartItems, cartTotal };
};

// [GET] /cart
module.exports.index = async (req, res) => {
    try {
        const cart = req.cart; // Middleware đã gán sẵn

        const { cartItems, cartTotal } = await getCartDetails(cart);

        res.render("client/pages/cart/index", {
            title: "Giỏ hàng",
            cartItems,
            cartTotal
        });
    } catch (error) {
        console.log("Cart index error:", error);
        res.render("client/pages/cart/index", {
            title: "Giỏ hàng",
            cartItems: [],
            cartTotal: 0
        });
    }
};

// [POST] /cart/add/:productId
module.exports.addPost = async (req, res) => {
    try {
        const productId = req.params.productId;
        const quantity = parseInt(req.body.quantity) || 1;
        const isAjax = req.headers.accept && req.headers.accept.includes("application/json");

        // Kiểm tra sản phẩm tồn tại
        const product = await Product.findOne({
            _id: productId,
            status: "active",
            deleted: false
        });

        if (!product) {
            if (isAjax) return res.json({ success: false, message: "Sản phẩm không tồn tại" });
            return res.redirect("back");
        }

        const cart = req.cart;
        let variantId = req.body.variantId || "";

        // Nếu sản phẩm có biến thể nhưng chưa chọn biến thể -> Tự động chọn biến thể đầu tiên
        if (product.variants && product.variants.length > 0 && !variantId) {
            variantId = product.variants[0]._id.toString();
        }

        let variantInfo = null;
        let maxStock = product.stock;

        if (variantId && product.variants && product.variants.length > 0) {
            const variant = product.variants.find(v => v._id.toString() === variantId);
            if (!variant) {
                if (isAjax) return res.json({ success: false, message: "Phân loại không hợp lệ!" });
                req.flash("error", "Phân loại không hợp lệ!");
                return res.redirect("back");
            }
            maxStock = variant.stock;
            variantInfo = {
                name: variant.name,
                value: variant.value
            };
        }

        // Check if item exceeds standard stock or flash sale limit
        // Find if this product has an active flash sale (to check flash stock logic)
        const FlashSale = require("../../models/flash-sale.model");
        const now = new Date();
        const activeFlashSale = await FlashSale.findOne({
            status: "active", deleted: false,
            startTime: { $lte: now }, endTime: { $gte: now },
            "products.product_id": product._id
        });

        if (activeFlashSale) {
            const fp = activeFlashSale.products.find(p => p.product_id.toString() === productId);
            if (fp && fp.sold < fp.stock) {
                // If there's an active flash sale, we want to restrict to remaining flash stock
                const remainingFlashStock = fp.stock - (fp.sold || 0);
                if (remainingFlashStock < maxStock) {
                    maxStock = remainingFlashStock;
                }
            }
        }

        // Kiểm tra sản phẩm đã có trong giỏ chưa (cùng productId VÀ cùng variantId)
        const existingItem = cart.items.find(
            item => item.productId === productId && (item.variantId || "") === variantId
        );

        const currentQuantity = existingItem ? existingItem.quantity : 0;
        const newTotalQuantity = currentQuantity + quantity;

        if (newTotalQuantity > maxStock) {
            if (isAjax) return res.json({ success: false, message: `Số lượng vượt quá giới hạn (có sẵn: ${maxStock})`});
            req.flash("error", `Không thể thêm! Khả dụng: ${maxStock} sản phẩm`);
            return res.redirect("back");
        }

        if (existingItem) {
            // Đã có -> cộng thêm số lượng
            await Cart.updateOne(
                { _id: cart._id, "items._id": existingItem._id },
                { $inc: { "items.$.quantity": quantity } }
            );
        } else {
            // Chưa có -> thêm mới
            await Cart.updateOne(
                { _id: cart._id },
                { $push: { items: { productId, quantity, variantId, variantInfo } } }
            );
        }

        if (req.body.buyNow === "true") {
            const updatedCartState = await Cart.findById(cart._id);
            const addedItem = updatedCartState.items.find(item => 
                 item.productId === productId && (item.variantId || "") === variantId
            );
            if (addedItem) {
                 return res.redirect(`/cart/checkout?itemId=${addedItem._id}`);
            }
            return res.redirect("/cart/checkout");
        }

        // Nếu là gọi AJAX thì trả về JSON + tổng số sản phẩm mới
        if (isAjax || req.xhr) {
            // Lấy lại cart để đếm tổng số lượng chính xác
            const updatedCart = await Cart.findById(cart._id);
            const totalQuantity = getCartTotalQuantity(updatedCart.items);
            return res.json({ success: true, message: "Đã thêm vào giỏ hàng!", cartTotalQuantity: totalQuantity });
        }

        req.flash("success", "Đã thêm sản phẩm vào giỏ hàng!");
        res.redirect("back");
    } catch (error) {
        console.log("Add to cart error:", error);
        if (req.headers.accept && req.headers.accept.includes("application/json")) {
            return res.json({ success: false, message: "Lỗi thêm giỏ hàng" });
        }
        res.redirect("back");
    }
};

// [PATCH] /cart/update/:productId (AJAX)
module.exports.update = async (req, res) => {
    try {
        const productId = req.params.productId;
        const quantity = parseInt(req.body.quantity);

        if (!quantity || quantity < 1) {
            return res.json({ success: false, message: "Số lượng không hợp lệ" });
        }

        // Kiểm tra sản phẩm tồn tại
        const targetProduct = await Product.findOne({
            _id: productId,
            status: "active",
            deleted: false
        });

        if (!targetProduct) {
            return res.json({ success: false, message: "Sản phẩm không tồn tại" });
        }

        let maxStock = targetProduct.stock;

        // Find if this product has an active flash sale
        const FlashSale = require("../../models/flash-sale.model");
        const now = new Date();
        const activeFlashSale = await FlashSale.findOne({
            status: "active", deleted: false,
            startTime: { $lte: now }, endTime: { $gte: now },
            "products.product_id": productId
        });

        if (activeFlashSale) {
            const fp = activeFlashSale.products.find(p => p.product_id.toString() === productId);
            if (fp && fp.sold < fp.stock) {
                const remainingFlashStock = fp.stock - (fp.sold || 0);
                if (remainingFlashStock < maxStock) {
                    maxStock = remainingFlashStock;
                }
            }
        }

        const currentCart = await Cart.findById(req.cart._id);
        const itemId = req.body.itemId; // Try to use exact Item ID in cart since multiple variants might exist

        let findCondition = {};
        if (itemId) {
            findCondition = { _id: currentCart._id, "items._id": itemId };
        } else {
            findCondition = { _id: currentCart._id, "items.productId": productId }; // Fallback
        }

        let existingItem = null;
        if (itemId) {
            existingItem = currentCart.items.id(itemId);
        } else {
            existingItem = currentCart.items.find(item => item.productId === productId);
        }

        if (!existingItem) {
            return res.json({ success: false, message: "Sản phẩm không tồn tại trong giỏ" });
        }

        if (existingItem.variantId && targetProduct.variants) {
            const variant = targetProduct.variants.find(v => v._id.toString() === existingItem.variantId.toString());
            if (variant) {
                maxStock = variant.stock;
            }
        }

        if (quantity > maxStock) {
            return res.json({ success: false, message: `Chỉ còn ${maxStock} sản phẩm khả dụng`});
        }

        // Cập nhật số lượng trong DB
        await Cart.updateOne(
            findCondition,
            { $set: { "items.$.quantity": quantity } }
        );

        // Tính lại tổng
        const product = await Product.findById(productId);
        let variant = null;
        if (existingItem.variantId && product.variants) {
            variant = product.variants.find(v => v._id.toString() === existingItem.variantId.toString());
        }
        const updatedCart = await Cart.findById(req.cart._id);
        const productIds = updatedCart.items.map(item => item.productId);
        const products = await Product.find({ _id: { $in: productIds }, deleted: false });
        const flashMap = await getActiveFlashDiscountMap(products.map(p => p._id));
        const unitPrice = getDiscountedPrice(product, variant, flashMap.get(product.id) || 0);
        const itemTotal = unitPrice * quantity;
        const cartTotal = calculateCartTotal(updatedCart.items, products, flashMap);

        res.json({
            success: true,
            cartTotalQuantity: getCartTotalQuantity(updatedCart.items),
            itemTotal,
            cartTotal
        });
    } catch (error) {
        console.log("Update cart error:", error);
        res.json({ success: false, message: "Lỗi cập nhật" });
    }
};

// [DELETE] /cart/remove/:productId (AJAX)
module.exports.remove = async (req, res) => {
    try {
        const productId = req.params.productId;

        const itemId = req.body.itemId;

        const cart = req.cart;

        // Xóa item khỏi giỏ trong DB
        let pullCondition = {};
        if (itemId) {
            pullCondition = { _id: itemId };
        } else {
            pullCondition = { productId: productId };
        }

        await Cart.updateOne(
            { _id: cart._id },
            { $pull: { items: pullCondition } }
        );

        // Lấy cart mới từ DB để tính tổng
        const updatedCart = await Cart.findById(cart._id);
        const productIds = updatedCart.items.map(item => item.productId);
        const products = await Product.find({ _id: { $in: productIds }, deleted: false });
        const flashMap = await getActiveFlashDiscountMap(products.map(p => p._id));
        const cartTotal = calculateCartTotal(updatedCart.items, products, flashMap);

        res.json({
            success: true,
            cartTotalQuantity: getCartTotalQuantity(updatedCart.items),
            cartTotal
        });
    } catch (error) {
        console.log("Remove from cart error:", error);
        res.json({ success: false, message: "Lỗi xóa sản phẩm" });
    }
};

// [GET] /cart/checkout
module.exports.checkout = async (req, res) => {
    try {
        const cart = req.cart;

        if (cart.items.length === 0) {
            return res.redirect("/cart");
        }

        let cartToProcess = cart;
        const buyNowItemId = req.query.itemId;
        if (buyNowItemId) {
            const specificItem = cart.items.find(item => item._id.toString() === buyNowItemId);
            if (specificItem) {
                cartToProcess = { ...cart.toObject(), items: [specificItem] };
            }
        }

        const { cartItems, cartTotal } = await getCartDetails(cartToProcess);

        let defaultAddress = null;
        if (res.locals.clientUser && res.locals.clientUser.addresses) {
            if (req.query.addressId) {
                defaultAddress = res.locals.clientUser.addresses.find(addr => addr._id.toString() === req.query.addressId);
            }
            if (!defaultAddress) {
                defaultAddress = res.locals.clientUser.addresses.find(addr => addr.isDefault) || res.locals.clientUser.addresses[0];
            }
        }

        // Lấy điểm loyalty nếu đăng nhập
        let userPoints = 0;
        let maxRedeemPoints = 0;
        let redeemValue = 0;
        if (res.locals.clientUser) {
            userPoints = await loyalty.getPoints(res.locals.clientUser.id);
            maxRedeemPoints = loyalty.calcMaxRedeemPoints(cartTotal, userPoints);
            redeemValue = loyalty.REDEEM_VALUE;
        }

        res.render("client/pages/cart/checkout", {
            title: "Thanh toán",
            cartItems,
            cartTotal,
            defaultAddress,
            req: req,
            userPoints,
            maxRedeemPoints,
            redeemValue,
            buyNowItemId // Pass to view to include in POST form
        });
    } catch (error) {
        console.log("Checkout error:", error);
        res.redirect("/cart");
    }
};

// [POST] /cart/checkout
module.exports.checkoutPost = async (req, res) => {
    try {
        const cart = req.cart;

        if (cart.items.length === 0) {
            req.flash("error", "Giỏ hàng trống!");
            return res.redirect("/cart");
        }

        const { customerName, customerPhone, customerAddress, customerEmail, customerNote, buyNowItemId } = req.body;

        if (!customerName || !customerPhone || !customerAddress || !customerEmail) {
            req.flash("error", "Vui lòng điền đầy đủ thông tin!");
            const redirectUrl = buyNowItemId ? `/cart/checkout?itemId=${buyNowItemId}` : "/cart/checkout";
            return res.redirect(redirectUrl);
        }

        let itemsToCheckout = cart.items;
        if (buyNowItemId) {
            const specificItem = cart.items.find(item => item._id.toString() === buyNowItemId);
            if (specificItem) {
                itemsToCheckout = [specificItem];
            }
        }

        if (itemsToCheckout.length === 0) {
            req.flash("error", "Không có sản phẩm để thanh toán!");
            return res.redirect("/cart");
        }

        // Lấy thông tin sản phẩm
        const productIds = itemsToCheckout.map(item => item.productId);
        const products = await Product.find({
            _id: { $in: productIds },
            deleted: false
        });
        const flashMap = await getActiveFlashDiscountMap(products.map(p => p._id));

        const items = [];
        const decrementedItems = [];
        let totalAmount = 0;

        for (const cartItem of itemsToCheckout) {
            const product = products.find(p => p.id === cartItem.productId);
            if (!product) {
                // Hoàn tác các mục đã trừ trước đó nếu có sản phẩm không hợp lệ
                for (const dec of decrementedItems) {
                    if (dec.variantId) {
                        await Product.updateOne(
                            { _id: dec.productId, "variants._id": dec.variantId },
                            { $inc: { "variants.$.stock": dec.quantity } }
                        );
                    } else {
                        await Product.updateOne(
                            { _id: dec.productId },
                            { $inc: { stock: dec.quantity } }
                        );
                    }
                }
                req.flash("error", "Một số sản phẩm trong giỏ không còn tồn tại!");
                return res.redirect("/cart");
            }

            let variant = null;
            if (cartItem.variantId && product.variants) {
                variant = product.variants.find(v => v._id.toString() === cartItem.variantId.toString());
            }

            // Trừ tồn kho atomic (chỉ trừ khi đủ số lượng)
            let stockUpdate;
            if (variant) {
                stockUpdate = await Product.updateOne(
                    {
                        _id: product._id,
                        variants: { $elemMatch: { _id: variant._id, stock: { $gte: cartItem.quantity } } }
                    },
                    { $inc: { "variants.$.stock": -cartItem.quantity } }
                );
            } else {
                stockUpdate = await Product.updateOne(
                    { _id: product._id, stock: { $gte: cartItem.quantity } },
                    { $inc: { stock: -cartItem.quantity } }
                );
            }

            if (!stockUpdate || stockUpdate.modifiedCount !== 1) {
                for (const dec of decrementedItems) {
                    if (dec.variantId) {
                        await Product.updateOne(
                            { _id: dec.productId, "variants._id": dec.variantId },
                            { $inc: { "variants.$.stock": dec.quantity } }
                        );
                    } else {
                        await Product.updateOne(
                            { _id: dec.productId },
                            { $inc: { stock: dec.quantity } }
                        );
                    }
                }
                req.flash("error", `Sản phẩm "${product.title}" vừa hết hàng hoặc không đủ tồn kho!`);
                return res.redirect("/cart");
            }

            decrementedItems.push({
                productId: product._id,
                variantId: variant ? variant._id : null,
                quantity: cartItem.quantity
            });

            const flashPct = flashMap.get(product.id) || 0;
            const unitPrice = getDiscountedPrice(product, variant, flashPct);
            const itemTotal = unitPrice * cartItem.quantity;
            totalAmount += itemTotal;

            items.push({
                productId: product._id,
                variantId: cartItem.variantId || "",
                variantName: cartItem.variantInfo ? cartItem.variantInfo.name : "",
                variantValue: cartItem.variantInfo ? cartItem.variantInfo.value : "",
                title: product.title,
                thumbnail: product.thumbnail,
                price: variant ? variant.price : product.price,
                discountPercentage: flashPct > 0 ? flashPct : (product.discountPercentage || 0),
                unitPrice,
                quantity: cartItem.quantity,
                itemTotal
            });

            // Cập nhật Flash Sale sold nếu sản phẩm nằm trong Flash Sale đang diễn ra
            const now = new Date();
            await FlashSale.updateOne(
                {
                    status: "active",
                    deleted: false,
                    startTime: { $lte: now },
                    endTime: { $gte: now },
                    "products.product_id": product._id
                },
                {
                    $inc: { "products.$.sold": cartItem.quantity }
                }
            );
        }

        // Xử lý phương thức thanh toán
        const paymentMethod = req.body.paymentMethod || "cod";

        // Áp dụng mã giảm giá (nếu có)
        let discountAmount = 0;
        let discountCode = "";
        if (req.body.discountCode) {
            try {
                const result = await discountService.applyCode(req.body.discountCode, totalAmount);
                discountAmount = result.discountAmount;
                discountCode = result.discount.code;
                await discountService.incrementUsage(discountCode);
            } catch (e) {
                // Mã không hợp lệ → bỏ qua, không block đặt hàng
            }
        }

        const finalAmount = totalAmount - discountAmount;

        // Xử lý điểm loyalty (nếu có)
        let loyaltyPointsUsed = 0;
        let loyaltyDiscount = 0;
        if (res.locals.clientUser && req.body.redeemPoints) {
            const requestedPoints = parseInt(req.body.redeemPoints) || 0;
            if (requestedPoints > 0) {
                const userPoints = await loyalty.getPoints(res.locals.clientUser.id);
                const maxRedeem = loyalty.calcMaxRedeemPoints(finalAmount, userPoints);
                loyaltyPointsUsed = Math.min(requestedPoints, maxRedeem);
                loyaltyDiscount = loyalty.calcRedeemAmount(loyaltyPointsUsed);
            }
        }

        const shippingInfo = calculateShippingFee(customerAddress);
        const shippingFee = shippingInfo.fee || 0;
        const grandTotal = Math.max(0, finalAmount - loyaltyDiscount) + shippingFee;

        // Tạo đơn hàng
        const order = new Order({
            userId: res.locals.clientUser ? res.locals.clientUser.id : "",
            customerName,
            customerEmail,
            customerPhone,
            customerAddress,
            customerNote: customerNote || "",
            items,
            shippingFee: shippingFee,
            totalAmount: grandTotal,
            discountCode: discountCode,
            discountAmount: discountAmount + loyaltyDiscount,
            paymentMethod: paymentMethod,
            paymentStatus: "unpaid"
        });
        await order.save();

        // Trừ điểm đã dùng ngay khi đặt; cộng điểm mới ngay cho COD hoặc khi VNPay/ZaloPay xác nhận thanh toán
        if (res.locals.clientUser) {
            if (loyaltyPointsUsed > 0) {
                await loyalty.redeemPoints(res.locals.clientUser.id, loyaltyPointsUsed);
            }
            if (paymentMethod !== "vnpay" && paymentMethod !== "zalopay") {
                await loyalty.addPoints(res.locals.clientUser.id, grandTotal);
            }
        }

        // Xóa các sản phẩm đã thanh toán khỏi giỏ hàng trong DB & làm mới cache trang chủ
        await Cart.updateOne(
            { _id: cart._id },
            { $pull: { items: { _id: { $in: itemsToCheckout.map(item => item._id) } } } }
        );
        await cache.invalidateHome();

        // Xử lý VNPay / ZaloPay redirect hoặc render COD success
        if (paymentMethod === "vnpay") {
            // Lấy IP client
            const ipAddr = req.headers['x-forwarded-for'] ||
                req.connection.remoteAddress ||
                req.socket.remoteAddress ||
                req.connection.socket.remoteAddress || "127.0.0.1";

            const vnpayInfo = vnpayHelper.createPaymentUrl(order.id, grandTotal, ipAddr);
            await Order.updateOne({ _id: order.id }, { vnpayTransactionNo: vnpayInfo.txnRef });
            return res.redirect(vnpayInfo.paymentUrl);
        } else if (paymentMethod === "zalopay") {
            const zpayInfo = await zalopayHelper.createPaymentUrl(order.id, grandTotal, "Thanh toan don hang", customerName);
            if (zpayInfo) {
                await Order.updateOne({ _id: order.id }, { vnpayTransactionNo: zpayInfo.appTransId }); // Dùng chung field cho tiện lưu vết
                return res.redirect(zpayInfo.paymentUrl);
            } else {
                req.flash("error", "Lỗi khởi tạo thanh toán ZaloPay, đơn hàng sẽ chuyển sang COD.");
                await Order.updateOne({ _id: order.id }, { paymentMethod: "cod" });
                if (res.locals.clientUser) {
                    await loyalty.addPoints(res.locals.clientUser.id, grandTotal);
                }
            }
        }

        // Gửi email xác nhận (Nếu là COD hoặc lỗi thanh toán online chuyển sang COD)
        const emailHtml = `
            <h3>Cảm ơn ${customerName} đã đặt hàng tại TechZone!</h3>
            <p>Mã đơn hàng: <strong>#${order._id.toString().slice(-8).toUpperCase()}</strong></p>
            <p>Tổng tiền: <strong>${grandTotal.toLocaleString('vi-VN')}₫</strong> (Thanh toán khi nhận hàng)</p>
            <p>Chúng tôi sẽ sớm liên hệ với bạn để xác nhận đơn hàng.</p>
        `;
        sendMailHelper.sendMail(customerEmail, `[TechZone] Xác nhận đơn hàng #${order._id.toString().slice(-8).toUpperCase()}`, emailHtml);

        res.render("client/pages/cart/checkout-success", {
            title: "Đặt hàng thành công",
            order
        });
    } catch (error) {
        console.log("Checkout post error:", error);
        req.flash("error", "Có lỗi xảy ra, vui lòng thử lại!");
        res.redirect("/cart/checkout");
    }
};

// [POST] /cart/apply-discount (AJAX)
module.exports.applyDiscount = async (req, res) => {
    try {
        const { code, cartTotal } = req.body;
        if (!code) {
            return res.json({ code: 400, message: "Vui lòng nhập mã giảm giá!" });
        }

        const total = parseInt(cartTotal) || 0;
        const result = await discountService.applyCode(code, total);

        res.json({
            code: 200,
            message: "Áp dụng mã giảm giá thành công!",
            discountCode: result.discount.code,
            discountAmount: result.discountAmount,
            finalTotal: result.finalTotal,
            description: result.discount.description
        });
    } catch (error) {
        let message = "Có lỗi xảy ra!";
        if (error.message === "INVALID_CODE") message = "Mã giảm giá không hợp lệ hoặc đã hết hạn!";
        else if (error.message === "USAGE_LIMIT_REACHED") message = "Mã giảm giá đã hết lượt sử dụng!";
        else if (error.message.startsWith("MIN_ORDER:")) {
            const min = parseInt(error.message.split(":")[1]);
            message = `Đơn hàng tối thiểu ${min.toLocaleString("vi-VN")}₫ để áp dụng mã này!`;
        }
        res.json({ code: 400, message });
    }
};

// Helper: Hoàn lại tồn kho khi giao dịch thanh toán online thất bại/hủy
async function restoreOrderStock(order) {
    if (!order || !Array.isArray(order.items)) return;
    for (const item of order.items) {
        if (item.variantId) {
            await Product.updateOne(
                { _id: item.productId, "variants._id": item.variantId },
                { $inc: { "variants.$.stock": item.quantity } }
            );
        } else {
            await Product.updateOne(
                { _id: item.productId },
                { $inc: { stock: item.quantity } }
            );
        }
    }
    await cache.invalidateHome();
}

// [GET] /cart/vnpay-ipn (Server-to-server VNPay IPN webhook)
module.exports.vnpayIpn = async (req, res) => {
    try {
        const vnpParams = req.query || {};
        if (!vnpayHelper.verifyReturnUrl(vnpParams)) {
            return res.status(200).json({ RspCode: "97", Message: "Fail checksum" });
        }

        const txnRef = vnpParams.vnp_TxnRef;
        const order = await Order.findOne({ vnpayTransactionNo: txnRef });
        if (!order) {
            return res.status(200).json({ RspCode: "01", Message: "Order not found" });
        }

        const vnpAmount = Number(vnpParams.vnp_Amount);
        const expectedAmount = Math.round(Number(order.totalAmount || 0) * 100);
        if (!Number.isFinite(vnpAmount) || vnpAmount !== expectedAmount) {
            return res.status(200).json({ RspCode: "04", Message: "Invalid amount" });
        }

        if (order.paymentStatus === "paid" || order.status === "cancelled") {
            return res.status(200).json({ RspCode: "02", Message: "Order already confirmed" });
        }

        const rspCode = vnpParams.vnp_ResponseCode;
        const txnStatus = vnpParams.vnp_TransactionStatus;

        if (rspCode === "00" && (!txnStatus || txnStatus === "00")) {
            const paidUpdate = await Order.updateOne(
                { _id: order._id, paymentStatus: { $ne: "paid" } },
                { paymentStatus: "paid" }
            );

            if (paidUpdate.modifiedCount === 0) {
                return res.status(200).json({ RspCode: "02", Message: "Order already confirmed" });
            }

            if (order.userId) {
                await loyalty.addPoints(order.userId, order.totalAmount);
            }
            if (order.customerEmail) {
                try {
                    const orderCode = (order._id || order.id || "").toString().slice(-8).toUpperCase();
                    const emailHtml = `
                        <h3>Cảm ơn ${order.customerName} đã đặt hàng tại TechZone!</h3>
                        <p>Mã đơn hàng: <strong>#${orderCode}</strong></p>
                        <p>Tổng tiền: <strong>${Number(order.totalAmount).toLocaleString('vi-VN')}₫</strong> (Đã thanh toán qua VNPay)</p>
                        <p>Đơn hàng của bạn đang được xử lý.</p>
                    `;
                    await sendMailHelper.sendMail(order.customerEmail, `[TechZone] Xác nhận đơn hàng #${orderCode} (Đã thanh toán)`, emailHtml);
                } catch (mailErr) {
                    console.log("VNPay IPN email error:", mailErr);
                }
            }

            return res.status(200).json({ RspCode: "00", Message: "Confirm Success" });
        }

        const cancelUpdate = await Order.updateOne(
            { _id: order._id, status: { $ne: "cancelled" }, paymentStatus: "unpaid" },
            { status: "cancelled", paymentStatus: "unpaid" }
        );
        if (cancelUpdate.modifiedCount === 1) {
            await restoreOrderStock(order);
        }

        return res.status(200).json({ RspCode: "00", Message: "Confirm Success" });
    } catch (error) {
        console.log("VNPay IPN error:", error);
        return res.status(200).json({ RspCode: "99", Message: "Unknown error" });
    }
};

// [GET] /cart/vnpay-return
module.exports.vnpayReturn = async (req, res) => {
    try {
        let vnpParams = req.query;

        // Verify checksum
        const isSecure = vnpayHelper.verifyReturnUrl(vnpParams);

        if (isSecure) {
            // response code vnpay trả về
            const rspCode = vnpParams['vnp_ResponseCode'];
            const txnRef = vnpParams['vnp_TxnRef']; // orderId_timestamp

            // Tìm đơn hàng theo txnRef
            const order = await Order.findOne({ vnpayTransactionNo: txnRef });

            if (!order) {
                req.flash("error", "Không tìm thấy đơn hàng!");
                return res.redirect("/");
            }

            if (rspCode === "00") {
                // Thanh toán thành công -> Cập nhật paymentStatus atomic chống cộng điểm/gửi mail 2 lần
                const paidUpdate = await Order.updateOne(
                    { _id: order.id, paymentStatus: { $ne: "paid" } },
                    { paymentStatus: "paid" }
                );

                if (paidUpdate.modifiedCount === 1) {
                    if (order.userId) {
                        await loyalty.addPoints(order.userId, order.totalAmount);
                    }
                    const emailHtml = `
                        <h3>Cảm ơn ${order.customerName} đã đặt hàng tại TechZone!</h3>
                        <p>Mã đơn hàng: <strong>#${order._id.toString().slice(-8).toUpperCase()}</strong></p>
                        <p>Tổng tiền: <strong>${order.totalAmount.toLocaleString('vi-VN')}₫</strong> (Đã thanh toán qua VNPay)</p>
                        <p>Đơn hàng của bạn đang được xử lý.</p>
                    `;
                    if (order.customerEmail) {
                        sendMailHelper.sendMail(order.customerEmail, `[TechZone] Xác nhận đơn hàng #${order._id.toString().slice(-8).toUpperCase()} (Đã thanh toán)`, emailHtml);
                    }
                }

                res.render("client/pages/cart/checkout-success", {
                    title: "Đặt hàng thành công",
                    order,
                    paymentMessage: "Thanh toán VNPay thành công!"
                });
            } else {
                // Thanh toán thất bại -> Hủy & hoàn lại tồn kho (1 lần duy nhất)
                const cancelUpdate = await Order.updateOne(
                    { _id: order.id, status: { $ne: "cancelled" }, paymentStatus: "unpaid" },
                    { status: "cancelled", paymentStatus: "unpaid" }
                );
                if (cancelUpdate.modifiedCount === 1) {
                    await restoreOrderStock(order);
                }

                req.flash("error", "Thanh toán thất bại hoặc đã bị hủy!");
                res.redirect("/cart/checkout");
            }
        } else {
            req.flash("error", "Tham số không hợp lệ. Sai checksum!");
            res.redirect("/");
        }
    } catch (error) {
        console.log("VNPay return error: ", error);
        req.flash("error", "Có lỗi xảy ra khi xác nhận thanh toán!");
        res.redirect("/");
    }
};

// [GET] /cart/shipping/fee?province=Hà Nội
module.exports.getShippingFee = (req, res) => {
    const province = req.query.province || "";
    const result = calculateShippingFee(province);
    res.json({
        code: 200,
        ...result,
        feeFormatted: result.fee.toLocaleString("vi-VN") + "đ"
    });
};

// [GET] /cart/provinces  - trả về danh sách tỉnh cho autocomplete
module.exports.getProvinces = (req, res) => {
    res.json({ code: 200, provinces: getProvinceList() });
};
// [GET] /cart/zalopay-return
module.exports.zalopayReturn = async (req, res) => {
    try {
        let reqQuery = req.query;

        // Verify MAC
        const isValid = zalopayHelper.verifyReturnUrl(reqQuery);
        
        if (!isValid) {
            req.flash("error", "Tham số không hợp lệ. Sai checksum ZaloPay!");
            return res.redirect("/");
        }

        const apptransid = reqQuery.apptransid;
        const status = parseInt(reqQuery.status);

        // Tìm đơn hàng
        const order = await Order.findOne({ vnpayTransactionNo: apptransid });

        if (!order) {
            req.flash("error", "Không tìm thấy đơn hàng!");
            return res.redirect("/");
        }

        if (status === 1) {
            // Thanh toán thành công -> atomic check chống replay
            const paidUpdate = await Order.updateOne(
                { _id: order.id, paymentStatus: { $ne: "paid" } },
                { paymentStatus: "paid" }
            );

            if (paidUpdate.modifiedCount === 1) {
                if (order.userId) {
                    await loyalty.addPoints(order.userId, order.totalAmount);
                }
                const emailHtml = `
                    <h3>Cảm ơn ${order.customerName} đã đặt hàng tại TechZone!</h3>
                    <p>Mã đơn hàng: <strong>#${order._id.toString().slice(-8).toUpperCase()}</strong></p>
                    <p>Tổng tiền: <strong>${order.totalAmount.toLocaleString('vi-VN')}₫</strong> (Đã thanh toán qua ZaloPay)</p>
                    <p>Đơn hàng của bạn đang được xử lý.</p>
                `;
                if (order.customerEmail) {
                    sendMailHelper.sendMail(order.customerEmail, `[TechZone] Xác nhận đơn hàng #${order._id.toString().slice(-8).toUpperCase()} (Đã thanh toán ZaloPay)`, emailHtml);
                }
            }

            res.render("client/pages/cart/checkout-success", {
                title: "Đặt hàng thành công",
                order,
                paymentMessage: "Thanh toán ZaloPay thành công!"
            });
        } else {
            // Thanh toán thất bại -> Hủy & hoàn lại tồn kho (1 lần duy nhất)
            const cancelUpdate = await Order.updateOne(
                { _id: order.id, status: { $ne: "cancelled" }, paymentStatus: "unpaid" },
                { status: "cancelled", paymentStatus: "unpaid" }
            );
            if (cancelUpdate.modifiedCount === 1) {
                await restoreOrderStock(order);
            }

            req.flash("error", "Thanh toán ZaloPay thất bại hoặc đã bị hủy!");
            res.redirect("/cart/checkout");
        }
    } catch (error) {
        console.log("ZaloPay return error: ", error);
        req.flash("error", "Có lỗi xảy ra khi xác nhận thanh toán ZaloPay!");
        res.redirect("/");
    }
};
