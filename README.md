# 穿搭盲评：GitHub Pages + CSV

这是独立的静态版。评审者不需要账号，填完昵称和性别即可开始。评分、最佳组和备注存在当前浏览器；评完点 **下载评分 CSV**，把文件发给组织者。请用同一地址和浏览器继续评审，避免使用无痕窗口或清除站点数据；可以随时下载一份进度留底。

## 发布

1. 创建一个空的 GitHub 公开仓库，例如 `fashion-blind-review`。公开 Pages 的页面和图片可被任何拿到链接的人访问。
2. 在静态包根目录（`index.html` 所在目录）运行以下命令，把 `<owner>` 和 `<repo>` 换为实际值：

   ```sh
   git init -b main
   git add index.html assets .nojekyll README.md
   git commit -m "Publish static fashion review"
   git remote add origin https://github.com/<owner>/<repo>.git
   git push -u origin main
   ```

3. 到 **Settings → Pages**，选择 **Deploy from a branch → main → / (root) → Save**。页面发布后，用 `https://<owner>.github.io/<repo>/` 做一次完整评审和 CSV 下载验证，再分享链接。

不需要服务器、后端地址、域名配置或构建工作流。当前已有的线上评审和历史评分是另一套系统；这个包不含数据库、凭据、历史评分或真实路线映射。GitHub Pages 是否能从评审者的大陆网络稳定打开，需要实际测一次。

## 收表

每个有填写内容的案例导出 A/B/C 三行，包含评审者 ID、昵称、性别、需求满足分、审美分、最佳组标记和备注。CSV 使用 UTF-8 BOM，便于 Excel 打开。同一评审者再次发送的是完整进度快照，保留其最新一份即可。用 `dataset_id + case_id + blind_group` 和同版本的私有路线映射对齐；不要把映射或评审者发回的 CSV 加进公开仓库。
