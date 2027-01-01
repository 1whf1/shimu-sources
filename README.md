# 拾幕站源

这个仓库管理拾幕的在线站源和安装包预装名单。站源代码位于 `modules/<模块 ID>/`。

## 修改模块

- `manifest.json` 管理名称、版本、介绍、接口版本和访问域名。更新已有站源时保留原 ID，并提高 `version`。
- `main.js` 管理分类、内容筛选、搜索、详情和播放解析。
- `bundled.json` 是预装模块 ID 数组，例如 `["jsexample"]`。它在下一次应用打包时生效。
- `examples/jsexample/` 是拾幕项目里的假数据示例。需要测试时，可把它复制到 `modules/jsexample/`。

## 发布在线更新

站源仓库从 v0.0.1 开始编号，下一版为 v0.0.2，之后按补丁号递增。

把模块改动与预装名单提交到 `main`，为该提交创建一个未使用过的 Git 标签，例如 `v0.0.2`。标签代表整仓快照，各模块用自己的 `version` 判定是否有更新。

```sh
git tag v0.0.2
python publish_index.py v0.0.2
git push origin v0.0.2
git add index.json
git commit -m "发布站源索引 v0.0.2"
git push origin main
```

脚本从标签读取文件并生成 SHA-256。发布下一版时创建新标签。用户在拾幕的「在线仓库」或「内置」页刷新后可选择更新。

## 打包到拾幕

将此仓库克隆到本机。构建拾幕前，将 `SHIMU_SOURCES_DIR` 设置为此仓库的绝对路径，将 `SHIMU_SOURCES_TAG` 设置为要构建的标签。打包脚本从该标签读取 `bundled.json` 和选中模块的文件。
