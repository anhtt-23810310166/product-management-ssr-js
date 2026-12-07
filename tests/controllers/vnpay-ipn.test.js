process.env.VNPAY_TMN_CODE = "TESTCODE";
process.env.VNPAY_HASH_SECRET = "TESTHASHSECRET123456789";
process.env.VNPAY_URL = "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html";
process.env.VNPAY_RETURN_URL = "http://localhost:3000/cart/vnpay-return";

const crypto = require("crypto");
const qs = require("qs");

jest.mock("../../models/order.model", () => ({
    findOne: jest.fn(),
    updateOne: jest.fn()
}));
jest.mock("../../models/product.model", () => ({
    updateOne: jest.fn()
}));
jest.mock("../../models/cart.model", () => ({}));
jest.mock("../../models/flash-sale.model", () => ({}));
jest.mock("../../helpers/loyalty", () => ({
    addPoints: jest.fn(),
    redeemPoints: jest.fn()
}));
jest.mock("../../helpers/sendMail", () => ({
    sendMail: jest.fn()
}));
jest.mock("../../helpers/cache", () => ({
    invalidateHome: jest.fn().mockResolvedValue()
}));

const Order = require("../../models/order.model");
const Product = require("../../models/product.model");
const loyalty = require("../../helpers/loyalty");
const sendMailHelper = require("../../helpers/sendMail");
const cache = require("../../helpers/cache");
const { vnpayIpn } = require("../../controllers/client/cart.controller");

function signVnpParams(params) {
    const sorted = {};
    Object.keys(params)
        .sort()
        .forEach((key) => {
            sorted[key] = encodeURIComponent(params[key]).replace(/%20/g, "+");
        });
    const signData = qs.stringify(sorted, { encode: false });
    const signed = crypto
        .createHmac("sha512", process.env.VNPAY_HASH_SECRET)
        .update(Buffer.from(signData, "utf-8"))
        .digest("hex");
    return { ...sorted, vnp_SecureHash: signed };
}

function mockRes() {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
}

describe("controllers/client/cart - vnpayIpn", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test("trả RspCode 97 khi chữ ký không hợp lệ", async () => {
        const res = mockRes();
        await vnpayIpn(
            {
                query: {
                    vnp_TxnRef: "ORD1_123",
                    vnp_Amount: "50000000",
                    vnp_ResponseCode: "00",
                    vnp_SecureHash: "bad_signature"
                }
            },
            res
        );

        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith({ RspCode: "97", Message: "Fail checksum" });
        expect(Order.findOne).not.toHaveBeenCalled();
    });

    test("trả RspCode 01 khi không tìm thấy đơn hàng", async () => {
        Order.findOne.mockResolvedValue(null);
        const query = signVnpParams({
            vnp_TxnRef: "MISSING_123",
            vnp_Amount: "50000000",
            vnp_ResponseCode: "00"
        });
        const res = mockRes();

        await vnpayIpn({ query }, res);

        expect(res.json).toHaveBeenCalledWith({ RspCode: "01", Message: "Order not found" });
    });

    test("trả RspCode 04 khi số tiền không khớp", async () => {
        Order.findOne.mockResolvedValue({
            _id: "ord1",
            totalAmount: 500000,
            paymentStatus: "unpaid",
            status: "pending"
        });
        const query = signVnpParams({
            vnp_TxnRef: "ORD1_123",
            vnp_Amount: "10000000",
            vnp_ResponseCode: "00"
        });
        const res = mockRes();

        await vnpayIpn({ query }, res);

        expect(res.json).toHaveBeenCalledWith({ RspCode: "04", Message: "Invalid amount" });
        expect(Order.updateOne).not.toHaveBeenCalled();
    });

    test("trả RspCode 02 khi đơn hàng đã được xác nhận thanh toán trước đó", async () => {
        Order.findOne.mockResolvedValue({
            _id: "ord1",
            totalAmount: 500000,
            paymentStatus: "paid",
            status: "pending",
            userId: "user1"
        });
        const query = signVnpParams({
            vnp_TxnRef: "ORD1_123",
            vnp_Amount: "50000000",
            vnp_ResponseCode: "00"
        });
        const res = mockRes();

        await vnpayIpn({ query }, res);

        expect(res.json).toHaveBeenCalledWith({ RspCode: "02", Message: "Order already confirmed" });
        expect(loyalty.addPoints).not.toHaveBeenCalled();
    });

    test("cập nhật paid, cộng điểm và gửi mail khi IPN thành công hợp lệ", async () => {
        Order.findOne.mockResolvedValue({
            _id: "507f1f77bcf86cd799439011",
            totalAmount: 500000,
            paymentStatus: "unpaid",
            status: "pending",
            userId: "user1",
            customerName: "Anh Tuan",
            customerEmail: "test@example.com"
        });
        Order.updateOne.mockResolvedValue({ modifiedCount: 1 });

        const query = signVnpParams({
            vnp_TxnRef: "ORD1_123",
            vnp_Amount: "50000000",
            vnp_ResponseCode: "00",
            vnp_TransactionStatus: "00"
        });
        const res = mockRes();

        await vnpayIpn({ query }, res);

        expect(Order.updateOne).toHaveBeenCalledWith(
            { _id: "507f1f77bcf86cd799439011", paymentStatus: { $ne: "paid" } },
            { paymentStatus: "paid" }
        );
        expect(loyalty.addPoints).toHaveBeenCalledWith("user1", 500000);
        expect(sendMailHelper.sendMail).toHaveBeenCalledTimes(1);
        expect(res.json).toHaveBeenCalledWith({ RspCode: "00", Message: "Confirm Success" });
    });

    test("hủy đơn và hoàn lại tồn kho khi giao dịch VNPay thất bại", async () => {
        Order.findOne.mockResolvedValue({
            _id: "ord2",
            totalAmount: 500000,
            paymentStatus: "unpaid",
            status: "pending",
            items: [{ productId: "prod1", quantity: 2 }]
        });
        Order.updateOne.mockResolvedValue({ modifiedCount: 1 });
        Product.updateOne.mockResolvedValue({ modifiedCount: 1 });

        const query = signVnpParams({
            vnp_TxnRef: "ORD2_123",
            vnp_Amount: "50000000",
            vnp_ResponseCode: "24"
        });
        const res = mockRes();

        await vnpayIpn({ query }, res);

        expect(Order.updateOne).toHaveBeenCalledWith(
            { _id: "ord2", status: { $ne: "cancelled" }, paymentStatus: "unpaid" },
            { status: "cancelled", paymentStatus: "unpaid" }
        );
        expect(Product.updateOne).toHaveBeenCalledWith(
            { _id: "prod1" },
            { $inc: { stock: 2 } }
        );
        expect(cache.invalidateHome).toHaveBeenCalledTimes(1);
        expect(res.json).toHaveBeenCalledWith({ RspCode: "00", Message: "Confirm Success" });
    });
});
