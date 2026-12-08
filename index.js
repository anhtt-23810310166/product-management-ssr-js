const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const methodOverride = require("method-override");
const cookieSession = require("cookie-session");
const flash = require("express-flash");
const path = require("path");

const dotenv = require("dotenv");

dotenv.config();

const passport = require("./helpers/passport");

const database = require("./config/database");
const redisConfig = require("./config/redis");
database.connect();
if (process.env.NODE_ENV !== "test") {
    redisConfig.connectRedis();
}

// Require routes AFTER model is defined
const route = require("./routes/client/index.route");
const adminRoutes = require("./routes/admin/index.route");

const app = express();
const port = process.env.PORT || 3000;

// Trust proxy (nhận diện đúng https và client IP qua Cloudflare, Nginx, Render, v.v.)
app.set('trust proxy', 1);

// Chuyển hướng ép buộc HTTPS trên môi trường Production (301 Permanent Redirect)
if (process.env.NODE_ENV === 'production') {
    app.use((req, res, next) => {
        if (req.headers['x-forwarded-proto'] && req.headers['x-forwarded-proto'] !== 'https') {
            return res.redirect(301, `https://${req.hostname}${req.originalUrl}`);
        }
        next();
    });
}

// Chuẩn hóa URL: 301 Redirect bỏ dấu gạch chéo cuối trang (trailing slash) để tránh duplicate content
app.use((req, res, next) => {
    if (req.path.length > 1 && req.path.endsWith('/')) {
        const query = req.url.slice(req.path.length);
        const safePath = req.path.slice(0, -1);
        return res.redirect(301, safePath + query);
    }
    next();
});

// Tạo HTTP server và gắn Socket.IO
const server = http.createServer(app);
const io = new Server(server, {
    maxHttpBufferSize: 2e7 // Tăng buffer lên 20MB cho phép gửi file/ảnh base64 dung lượng lớn
});

app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'pug');

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(methodOverride("_method"));
app.use(express.static(path.join(__dirname, 'public'), {
    maxAge: process.env.NODE_ENV === 'production' ? '7d' : '0',
    redirect: false
}));

// Session & Flash
const sessionMiddleware = cookieSession({
    name: 'session',
    keys: [process.env.SESSION_SECRET || 'PRODUCT_MANAGEMENT_SECRET_KEY'],
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production'
});
app.use(sessionMiddleware);
app.use(flash());

// Stable cache-busting version per server boot
app.locals.assetVersion = Date.now();

// Passport OAuth
app.use(passport.initialize());

// System config
const systemConfig = require("./config/system");
systemConfig(app);

// Middlewares
const settingMiddleware = require("./middlewares/client/setting.middleware");
const settingSeoMiddleware = require("./middlewares/client/setting-seo.middleware");

app.use(settingMiddleware.settingGeneral);
app.use(settingSeoMiddleware.settingSeo);

// Routes
route(app);
adminRoutes(app);

// Socket.IO
require("./sockets/chat.socket")(io, sessionMiddleware);

// 404 Handler
app.use((req, res, next) => {
    res.status(404).render("client/pages/errors/404", {
        pageTitle: "404 Not Found"
    });
});

// Global Error Handler (phải đặt sau tất cả routes)
const errorHandler = require("./middlewares/errorHandler.middleware");
app.use(errorHandler);

if (require.main === module) {
    server.listen(port, () => {
        console.log(`Example app listening on port ${port}`);
    });
}

module.exports = app