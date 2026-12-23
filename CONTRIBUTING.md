# Contributing / 参与开发

1. Read [SECURITY.md](SECURITY.md). Use a disposable workspace and synthetic transcripts. Do not attach real desktop captures or local client configuration.
2. Follow [development setup](docs/DEVELOPMENT.md). Reproduce the problem with a failing test, then make a focused change. Add parser fixtures for new clients and test missing files, project isolation, and manual unlink behavior.
3. Run `npm run privacy`, `npm test` and the macOS checks for desktop changes. Document any steps you could not run.
4. Update both READMEs, relevant guide sections, the changelog and notices. Explain configuration migrations and any new data access.
5. Submit a short pull request with expected and observed behavior. Contributions are provided under the project MIT license. Only submit work you are authorized to share.

请先阅读[安全说明](SECURITY.md)，使用临时项目和虚构会话。提交前完成隐私扫描、回归测试及相关桌面验证。新增客户端请覆盖项目隔离、文件缺失和取消关联，并说明读取的数据与权限。同步更新中英文说明及许可声明。仅提交有权按 MIT 许可共享的内容。
