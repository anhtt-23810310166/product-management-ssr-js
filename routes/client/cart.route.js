const express = require("express");
const router = express.Router();
const controller = require("../../controllers/client/cart.controller");

router.get("/", controller.index);
router.get("/checkout", controller.checkout);
router.post("/checkout", controller.checkoutPost);
router.post("/add/:productId", controller.addPost);
router.patch("/update/:productId", controller.update);
router.delete("/remove/:productId", controller.remove);

// Áp dụng mã giảm giá (AJAX)
router.post("/apply-discount", controller.applyDiscount);

// Tính phí ship theo tỉnh/thành
router.get("/shipping/fee", controller.getShippingFee);
router.get("/provinces", controller.getProvinces);

// VNPay return callback & IPN webhook
router.get("/vnpay-return", controller.vnpayReturn);
router.get("/vnpay-ipn", controller.vnpayIpn);
router.get("/zalopay-return", controller.zalopayReturn);

module.exports = router;

