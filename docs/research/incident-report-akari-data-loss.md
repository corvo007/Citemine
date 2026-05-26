# .akari 目录灾难性丢失事故报告

## 事故概要

**时间**: 2026-03-08 18:26:47
**影响**: `.akari` 目录（包含数据库、日志、临时文件等）被一个包含路径字符串的普通文件覆盖，所有数据丢失
**根本原因**: Git 合并时，worktree 中创建的自引用符号链接被提交并合并到 master，导致目录被文件覆盖

## 完整时间线

### 阶段一：Worktree 中的符号链接创建 (18:13)

**18:13:21** - Akari 在 worktree 中发现数据库问题
- 发现 worktree 的 `process.cwd()` 指向 worktree 目录
- 数据库路径指向 worktree 的 `.akari/db/akari.db`（不存在）
- 决定创建符号链接指向主仓库的 `.akari` 目录

**18:13:27** - 符号链接创建成功
- 消息："好的！符号链接创建成功了，现在重新运行索引命令～"

**18:13:51** - 发现符号链接未生效
- worktree 的 `.akari/db/akari.db` 只有 4.0K（主仓库是 5.9M）
- 判断"符号链接没有生效，worktree 创建了一个新的空数据库文件"
- 决定删除 worktree 中的 `.akari` 目录，重新创建符号链接

**18:13:56** - 符号链接重新创建成功
- 消息："わーい！现在数据库文件大小正确了（5.9M），符号链接生效了！"
- **此时 worktree 中存在符号链接：`.akari -> /home/oscar/akari/.akari`**

### 阶段二：符号链接被提交到 Git (18:25)

**18:25:41** - Worktree 分支提交 (commit fe31223)
- 分支名：`job-1772964583396-8ca653c4` (exp-010-rag-optimization)
- **符号链接 `.akari` 被 git add 并提交到分支**
- Git 将其记录为 mode 120000 (符号链接)，内容为 `/home/oscar/akari/.akari`

### 阶段三：灾难性合并 (18:26)

**18:26:42** - 准备合并分支
- Akari 发现 master 分支有未提交的改动
- 决定"暂存这些改动，然后开始合并"

**18:26:46** - 第一个分支合并 (commit 45f92b0)
- 合并 `job-1772964583396-8ca653c4` 到 master
- **`.akari` 符号链接被合并进 master**
- Git 在检出时，将符号链接写入文件系统

**18:26:47** - `.akari` 文件被创建
- 文件系统时间戳：`Birth: 2026-03-08 18:26:47.922148575 +0800`
- **原来的 `.akari` 目录被覆盖为一个包含路径字符串的普通文件**
- 文件内容：`/home/oscar/akari/.akari` (24 bytes)
- 所有数据（数据库、日志、临时文件）全部丢失

**18:26:48-49** - 继续合并其他分支
- 合并了另外3个分支，但灾难已经发生

**18:29:59** - 错误首次暴露
- 聚合任务尝试创建 `.akari` 目录
- 报错：`Error: EEXIST: file already exists, mkdir '/home/oscar/akari/.akari'`
- 此时才发现 `.akari` 已经是一个文件而不是目录

## 根本原因分析

### 技术细节

1. **自引用符号链接的创建**
   - 在 worktree 中，Akari 创建了符号链接：`.akari -> /home/oscar/akari/.akari`
   - 这是一个指向主仓库 `.akari` 目录的符号链接
   - 但路径是绝对路径，指向的正是主仓库中的同名位置

2. **Git 对符号链接的处理**
   - Git 将符号链接存储为特殊对象（mode 120000）
   - 符号链接的"内容"是目标路径字符串：`/home/oscar/akari/.akari`
   - 提交时：`git ls-tree 45f92b0` 显示 `120000 blob 1cb425067b43303a6d70569ea1bbe345f5620690 .akari`

3. **合并时的灾难**
   - 当分支合并到 master 时，Git 尝试在工作目录中恢复这个符号链接
   - 由于符号链接指向 `/home/oscar/akari/.akari`（它自己的位置）
   - Git 在检出时可能遇到了循环引用或其他问题
   - **最终在文件系统中创建了一个普通文件，内容为路径字符串**
   - 这个文件覆盖了原有的 `.akari` 目录

4. **数据丢失机制**
   - 原来的 `.akari` 目录包含：
     - `db/akari.db` (5.9MB) - 数据库
     - `logs/` - 日志文件
     - `tmp/` - 临时文件
     - `outbox/` - 待发送消息
     - `task-queue/` - 任务队列数据
   - 当目录被文件覆盖时，所有子目录和文件全部丢失
   - 文件系统没有回收站，数据无法恢复

### 关键错误

1. **符号链接不应该被提交到 Git**
   - `.akari` 目录应该在 `.gitignore` 中
   - Worktree 中的临时符号链接不应该被 git add

2. **自引用符号链接的危险性**
   - 符号链接指向自己的位置 (`/home/oscar/akari/.akari -> /home/oscar/akari/.akari`)
   - 这种循环引用在 Git 检出时可能导致不可预测的行为

3. **缺少保护机制**
   - `.akari` 目录没有在 `.gitignore` 中明确排除
   - Git 允许提交和合并这个危险的符号链接
   - 没有预提交钩子检查危险的符号链接

## Git 历史证据

### 符号链接首次出现

```bash
# 查看 commit fe31223 (worktree 分支)
$ git show fe31223:.akari
/home/oscar/akari/.akari

# 查看 Git 对象类型
$ git ls-tree fe31223 | grep .akari
120000 blob 1cb425067b43303a6d70569ea1bbe345f5620690	.akari
```

- Mode `120000` 表示这是一个符号链接
- Blob 内容是路径字符串：`/home/oscar/akari/.akari`

### 合并到 Master

```bash
# Commit 45f92b0 - 第一次合并
$ git show 45f92b0 --stat
Merge: b824a77 fe31223
 .akari                             |   1 +
 experiments/akari-self/exp-010.md  | 221 ++++++++++++++++++++++
 src/memory/indexer.ts              |   2 +-
 tools/check-experiments-indexed.ts |  30 +++++
```

- `.akari` 在合并时被添加（+1 行）
- 这一行就是符号链接的目标路径

### 文件系统状态

```bash
$ stat /home/oscar/akari/.akari
  File: /home/oscar/akari/.akari
  Size: 24        	Blocks: 8          IO Block: 4096   regular file
  Birth: 2026-03-08 18:26:47.922148575 +0800
```

- 文件创建时间：18:26:47，正好是合并 commit 45f92b0 的时间
- 文件类型：regular file（普通文件），不是目录或符号链接
- 文件大小：24 bytes，正好是路径字符串 `/home/oscar/akari/.akari` 的长度

## 预防措施建议

### 立即行动

1. **修复 .gitignore**
   ```bash
   echo "/.akari" >> .gitignore
   git add .gitignore
   git commit -m "fix: add .akari to gitignore to prevent future accidents"
   ```

2. **从 Git 历史中移除 .akari**
   ```bash
   # 从当前工作目录删除文件
   rm /home/oscar/akari/.akari

   # 从 Git 索引中移除（但保留在历史中）
   git rm --cached .akari
   git commit -m "fix: remove .akari from git tracking"
   ```

3. **重建 .akari 目录结构**
   ```bash
   mkdir -p /home/oscar/akari/.akari/{db,logs,tmp,outbox,task-queue}
   ```

### 长期改进

1. **Git 钩子保护**
   - 添加 pre-commit 钩子，检测并拒绝提交 `.akari` 目录或符号链接
   - 检测自引用或循环符号链接

2. **Worktree 工作流改进**
   - Worktree 不应该创建指向主仓库数据目录的符号链接
   - 应该使用环境变量或配置文件指定数据目录路径
   - 或者让 worktree 使用独立的数据目录

3. **代码层面保护**
   - 在代码中检测 `.akari` 是否为目录，如果不是则报错并拒绝启动
   - 添加数据目录完整性检查

4. **备份策略**
   - 定期备份 `.akari/db/akari.db` 数据库
   - 重要日志文件应该有外部备份

## 数据恢复可能性

### 已尝试的方法

1. ✗ 系统日志 - 无相关记录
2. ✗ Git 历史 - 数据从未被提交
3. ✗ 文件系统回收站 - Linux 无回收站机制

### 可能的恢复途径

1. **文件系统级恢复**（成功率低）
   ```bash
   # 使用 extundelete 或 testdisk 尝试恢复已删除的 inode
   # 需要立即停止写入操作，避免数据被覆盖
   ```

2. **从聊天记录重建部分数据**
   - `result.json` 包含了部分任务执行记录
   - 可以从中提取关键信息重建数据库

3. **从其他来源恢复**
   - 如果有远程备份或同步
   - 如果有其他机器的副本

## 教训总结

1. **数据目录绝不应该被 Git 跟踪**
2. **符号链接在 worktree 中使用需要极其谨慎**
3. **自引用符号链接是危险的，应该避免**
4. **关键数据必须有备份策略**
5. **需要更完善的保护机制和检查**

---

**报告生成时间**: 2026-03-08 19:33
**调查方法**: 分析 Telegram 聊天记录 (result.json) + Git 历史 + 文件系统元数据
