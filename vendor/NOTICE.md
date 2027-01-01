# 第三方组件

## WebWallGL 3.5.1

场景播放器使用 [WebWallGL](https://github.com/oneincase/webwallgl) 的 [3.5.1 浏览器构建](https://registry.npmjs.org/webwallgl/-/webwallgl-3.5.1.tgz)。原始版权和许可声明完整保存在 [webwallgl/LICENSE](webwallgl/LICENSE)。

源码保留上游的 `webwallgl.global.min.js`。运行包使用适配版 `webwallgl.agy.js`，并行准备基础着色器，在缺少并行编译支持时分步执行。可在源码根目录运行 `node tools/prepare-renderer.mjs --check-renderer` 校验适配结果。

第三方组件的许可适用于对应组件。Steam 工坊项目及用户壁纸不随项目分发。
