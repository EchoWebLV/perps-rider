const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
// Expo's default store ($TMPDIR/metro-cache) is shared by every checkout; the same class
// rooted here keeps this checkout's cache its own.
const stores = config.cacheStores;
if (Array.isArray(stores) && stores.length === 1 && stores[0]?.constructor?.name === "FileStore") {
  config.cacheStores = [new stores[0].constructor({ root: path.join(__dirname, ".metro-cache") })];
}

module.exports = config;
