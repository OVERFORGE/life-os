const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");
const path = require("path");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

// Watch workspace packages alongside root node_modules for symlinked @life-os/* packages
config.watchFolders = [
  path.resolve(workspaceRoot, "node_modules"),
  path.resolve(workspaceRoot, "packages"),
];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];
config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules || {}),
  "@life-os/design-system": path.resolve(workspaceRoot, "packages/design-system"),
  "@life-os/execution-kernel": path.resolve(workspaceRoot, "packages/execution-kernel"),
};

// Block irrelevant directories from Metro's file watcher and crawler
const defaultBlockList = Array.isArray(config.resolver.blockList)
  ? config.resolver.blockList
  : config.resolver.blockList
  ? [config.resolver.blockList]
  : [];

config.resolver.blockList = [
  ...defaultBlockList,
  /[/\\]apps[/\\]web[/\\]\.next[/\\].*/,
  /[/\\]apps[/\\]desktop[/\\](dist|build)[/\\].*/,
  /[/\\]\.gemini[/\\].*/,
  /[/\\]\.git[/\\].*/,
  /[/\\]\.turbo[/\\].*/,
];

module.exports = withNativeWind(config, { input: "./global.css", projectRoot });
