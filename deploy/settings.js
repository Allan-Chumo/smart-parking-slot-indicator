// Node-RED settings for the public deployment.
// The dashboard (/dashboard) is public; the editor and admin API (/admin) need a login.
const crypto = require("crypto");

const adminUser = process.env.NODE_RED_ADMIN_USER || "admin";
const adminPassword = process.env.NODE_RED_ADMIN_PASSWORD || "";
const credentialSecret = process.env.NODE_RED_CREDENTIAL_SECRET || "";

// Refuse to start with a missing or weak password rather than expose the editor.
if (adminPassword.length < 12) {
    throw new Error("Set NODE_RED_ADMIN_PASSWORD (at least 12 characters) in deploy/.env");
}
if (credentialSecret.length < 16) {
    throw new Error("Set NODE_RED_CREDENTIAL_SECRET (at least 16 characters) in deploy/.env");
}

function sameText(a, b) {
    const x = crypto.createHash("sha256").update(String(a)).digest();
    const y = crypto.createHash("sha256").update(String(b)).digest();
    return crypto.timingSafeEqual(x, y);
}

module.exports = {
    uiPort: 1880,
    flowFile: "flows.json",
    credentialSecret: credentialSecret,
    httpAdminRoot: "/admin",

    adminAuth: {
        type: "credentials",
        users: (username) => Promise.resolve(
            username === adminUser ? { username: adminUser, permissions: "*" } : null
        ),
        authenticate: (username, password) => Promise.resolve(
            sameText(username, adminUser) && sameText(password, adminPassword)
                ? { username: adminUser, permissions: "*" }
                : null
        ),
        sessionExpiryTime: 8 * 60 * 60
    },

    // Packages are baked into the image; nobody can install new ones at runtime.
    functionExternalModules: false,
    externalModules: {
        palette: { allowInstall: false, allowUpload: false },
        modules: { allowInstall: false }
    },
    exportGlobalContextKeys: false,
    diagnostics: { enabled: false },
    editorTheme: {
        projects: { enabled: false }
    },
    logging: { console: { level: "info", metrics: false, audit: false } }
};
