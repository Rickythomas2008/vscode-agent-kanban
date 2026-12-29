# Marketplace 发布准备

当前候选版本：`0.5.0`

## 已准备

- Manifest 元数据：`displayName`、简述、`publisher`、SemVer、分类、关键词、项目主页、源码仓库、问题跟踪链接。
- Marketplace PNG 图标：`media/marketplace-icon.png`（128 × 128）。
- 用户说明、隐私/数据来源说明与变更记录：`README.md`、`CHANGELOG.md`。
- MIT 许可文件：`LICENSE`。
- 本地打包入口：`npm test`、`npm run package`。

## 发布前人工确认

- 确认账号拥有 Visual Studio Marketplace 的 publisher ID `zefeng`，并确认显示名称。`publisher` ID 创建后不可修改。
- 确认 `LICENSE` 中 `Rickythomas2008` 是正确的版权主体，且所有随包代码和素材均有再分发权。
- 在将要发布的提交上运行 `npm ci`、`npm test`，并检查 VSIX 内容和版本；确保 `README.md`、`CHANGELOG.md`、`LICENSE` 与图标均已包含。
- 在干净的 VS Code Profile 测试安装、自动打开、刷新、空数据、会话打开回退及设置路径。声明的 VS Code 最低版本为 `1.90.0`；会话打开接口依赖 VS Code 命令/URI，需对目标版本验证。
- 确认公开仓库与 Issue 页面可访问；README 不包含个人目录、会话内容、密钥或机器专属信息。
- 准备可联系的维护者支持渠道。Marketplace publisher profile 可补充显示名称与链接。

## 发布途径

1. 在 [Visual Studio Marketplace publisher management](https://marketplace.visualstudio.com/manage) 创建或选择 `zefeng` publisher。
2. 优先选择受信任发布（GitHub Actions OIDC），避免长期保存 Personal Access Token。先按官方流程为仓库配置 Trusted Publishing policy 与 workflow。
3. 本地手动发布可用 `vsce publish`，或运行 `npm run package` 后从 publisher 管理页面上传 VSIX。不要把 PAT 写入仓库、脚本或提交记录。
4. 每次发布先提升 `package.json` 版本，再测试、打包、检查 VSIX；已发布的版本号不可复用。
5. 发布后检查 Marketplace 页面、安装流程、README 渲染、图标、命令、设置和实际运行，再发布公告。

## 构建命令

```sh
npm ci
npm test
npm run package
```

官方参考：

- [Publishing Extensions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
- [Extension Manifest](https://code.visualstudio.com/api/references/extension-manifest)
