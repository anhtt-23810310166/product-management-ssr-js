const jwt = require("jsonwebtoken");
const Chat = require("../models/chat.model");
const RoomChat = require("../models/room-chat.model");
const User = require("../models/user.model");
const Account = require("../models/account.model");
const cloudinary = require("../config/cloudinary");

let onlineUsers = {}; // Map socket.id => userId

async function canAccessRoom(socket, roomChatId) {
    if (!roomChatId || typeof roomChatId !== "string") return false;
    if (socket.data.adminAccountId) return true;
    if (!socket.data.clientUserId) return false;
    const exists = await RoomChat.exists({
        _id: roomChatId,
        user_id: socket.data.clientUserId,
        deleted: false
    });
    return Boolean(exists);
}

function parseSessionOnSocket(sessionMiddleware, req) {
    return new Promise((resolve) => {
        if (!sessionMiddleware) return resolve();
        const noop = () => {};
        const stubRes = {
            getHeader: () => undefined,
            setHeader: noop,
            on: noop,
            once: noop,
            emit: noop
        };
        try {
            sessionMiddleware(req, stubRes, () => resolve());
        } catch {
            resolve();
        }
    });
}

module.exports = async (io, sessionMiddleware) => {
    // ---- Reset tất cả statusOnline = false khi Server khởi động ----
    await User.updateMany({}, { statusOnline: false });
    console.log("[Socket] Reset all users statusOnline to false");

    // ---- Xác thực Session / JWT từ cookie handshake ----
    io.use(async (socket, next) => {
        try {
            await parseSessionOnSocket(sessionMiddleware, socket.request);
            const session = socket.request.session || {};
            const jwtSecret = process.env.JWT_SECRET;

            if (jwtSecret && session.userToken) {
                try {
                    const decoded = jwt.verify(session.userToken, jwtSecret);
                    const user = await User.findOne({
                        _id: decoded.id,
                        status: "active",
                        deleted: false
                    }).select("_id");
                    if (user) socket.data.clientUserId = user._id.toString();
                } catch {
                    // Invalid/expired client JWT
                }
            }

            if (jwtSecret && session.token) {
                try {
                    const decoded = jwt.verify(session.token, jwtSecret);
                    const account = await Account.findOne({
                        _id: decoded.id,
                        status: "active",
                        deleted: false
                    }).select("_id");
                    if (account) socket.data.adminAccountId = account._id.toString();
                } catch {
                    // Invalid/expired admin JWT
                }
            }
        } catch {
            // Keep anonymous if handshake parse fails
        }
        next();
    });

    io.on("connection", (socket) => {
        // ----- Tham gia phòng kín (Room Private) -----
        socket.on("CLIENT_JOIN_ROOM", async (roomChatId) => {
            try {
                if (await canAccessRoom(socket, roomChatId)) {
                    socket.join(roomChatId);
                }
            } catch (error) {
                console.log("Socket join room error:", error.message);
            }
        });

        // ----- Khách hàng Online -----
        socket.on("CLIENT_ONLINE", async () => {
            const userId = socket.data.clientUserId;
            if (!userId) return;
            try {
                onlineUsers[socket.id] = userId;
                await User.updateOne({ _id: userId }, { statusOnline: true });
                socket.broadcast.emit("SERVER_RETURN_USER_ONLINE", {
                    userId: userId,
                    statusOnline: true
                });
            } catch (error) {
                console.log("Socket online error:", error.message);
            }
        });

        // ----- Khách hàng Disconnect (Offline) -----
        socket.on("disconnect", async () => {
            const userId = onlineUsers[socket.id];
            if (!userId) return;
            try {
                await User.updateOne({ _id: userId }, { statusOnline: false });
                socket.broadcast.emit("SERVER_RETURN_USER_ONLINE", {
                    userId: userId,
                    statusOnline: false
                });
            } catch (error) {
                console.log("Socket disconnect error:", error.message);
            } finally {
                delete onlineUsers[socket.id];
            }
        });

        // ----- Client gửi tin nhắn -----
        socket.on("CLIENT_SEND_MESSAGE", async (data) => {
            try {
                const verifiedUserId = socket.data.clientUserId;
                if (!verifiedUserId || !data) return;
                if (!(await canAccessRoom(socket, data.roomChatId))) return;

                const content = typeof data.content === "string" ? data.content.trim() : "";
                const rawImages = Array.isArray(data.images) ? data.images.slice(0, 5) : [];
                const uploadedImages = [];

                for (const imageBase64 of rawImages) {
                    if (typeof imageBase64 !== "string" || !imageBase64.startsWith("data:image/")) continue;
                    const result = await cloudinary.uploader.upload(imageBase64, {
                        folder: "product-management/chat",
                        resource_type: "image"
                    });
                    if (result && result.secure_url) {
                        uploadedImages.push(result.secure_url);
                    }
                }

                if (!content && uploadedImages.length === 0) return;

                const chat = new Chat({
                    room_chat_id: data.roomChatId,
                    sender_id: verifiedUserId,
                    sender_type: "user",
                    content: content,
                    images: uploadedImages
                });
                await chat.save();

                io.to(data.roomChatId).emit("SERVER_RETURN_MESSAGE", {
                    roomChatId: data.roomChatId,
                    sender_id: verifiedUserId,
                    sender_type: "user",
                    content: content,
                    images: uploadedImages,
                    createdAt: chat.createdAt
                });
            } catch (error) {
                console.log("Socket chat error:", error);
            }
        });

        // ----- Typing indicator -----
        socket.on("CLIENT_SEND_TYPING", async (data) => {
            if (!socket.data.clientUserId || !data || !data.roomChatId) return;
            if (!(await canAccessRoom(socket, data.roomChatId))) return;
            socket.to(data.roomChatId).emit("SERVER_RETURN_TYPING", {
                sender_type: "user",
                type: data.type
            });
        });

        // ============================================
        // ----- ADMIN Gửi tin nhắn -----
        // ============================================
        socket.on("ADMIN_SEND_MESSAGE", async (data) => {
            try {
                const adminId = socket.data.adminAccountId;
                if (!adminId || !data || !data.roomChatId) return;

                const content = typeof data.content === "string" ? data.content.trim() : "";
                if (!content) return;

                const chat = new Chat({
                    room_chat_id: data.roomChatId,
                    sender_id: adminId,
                    sender_type: "admin",
                    content: content,
                    images: Array.isArray(data.images) ? data.images.slice(0, 5) : []
                });
                await chat.save();

                io.to(data.roomChatId).emit("SERVER_RETURN_MESSAGE", {
                    roomChatId: data.roomChatId,
                    sender_id: adminId,
                    sender_type: "admin",
                    content: content,
                    images: chat.images,
                    createdAt: chat.createdAt
                });
            } catch (error) {
                console.log("Admin socket chat error:", error);
            }
        });

        // ----- ADMIN Typing indicator -----
        socket.on("ADMIN_SEND_TYPING", (data) => {
            if (!socket.data.adminAccountId || !data || !data.roomChatId) return;
            socket.to(data.roomChatId).emit("SERVER_RETURN_TYPING", {
                sender_type: "admin",
                type: data.type
            });
        });
    });
};
