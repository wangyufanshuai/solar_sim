# S4 清洁集成计划

## 当前事实

| 项目 | 状态 |
| --- | --- |
| 主线 | `codex/solar-sim-mainline-a` 已在 `5659bb82`，A9 已进入本地主线 |
| F1 画面线 | `claude/f1-flight-visuals` 包含 F0、C1、C2 提交，尚未基于 A9 主线重放 |
| S4 分支 | `codex/s4-reference-errors`，HEAD `636b9826`，包含 S3/S4/S5 科研提交 |
| S4 worktree | 原有 136 个未提交删除保留，迁移后换行与 stat 差异已校正 |
| 已提交删除 | S4 提交范围内没有已提交删除 |
| 三个内容冲突 | `app/lib/physicsEngine.ts`、`app/lib/solarSystemPhysics.ts`、`scripts/kerr-v4/validate.mts` |
| IAU GM | S4 分支的常数和 `planetsJ2000.ts` 需要按用户决定进入默认路径或诊断路径 |

## 集成方式

S4 使用新的 clean integration worktree。集成基线来自 A9 主线，S4 原 worktree 的未提交状态不参与集成。

1. 从 `codex/solar-sim-mainline-a` 创建 `codex/s4-integration-candidate`。
2. 在 candidate worktree 中执行 `git merge --no-commit --no-ff codex/s4-reference-errors`。
3. 检查 `git status`，确认删除列表来自当前 candidate 的 merge 结果，而非 S4 worktree 的本地删除。
4. 手工合并三个冲突文件。
5. 保留主线的 A9、A8、A10 和当前 Kerr 参考验证，再吸收 S4 的物理报告、S3/S5 结果和太阳系误差面板。
6. 运行 S4 定向测试、Kerr 参考测试和 `scripts/kerr-v4/validate.mts`。
7. 生成一份集成报告，记录每个冲突文件的取舍和 IAU GM 状态。
8. 通过检查后再把 candidate 合并回主线。

## 冲突文件处理

### `app/lib/physicsEngine.ts`

保留主线当前的动力学接口、A11 木星卫星软化和 J2 实现。逐段吸收 S4 对受力分解、相对论项和诊断输出的提交。每个合并段都要回看对应测试和误差报告。

### `app/lib/solarSystemPhysics.ts`

保留主线的 worker 执行策略和当前默认值。吸收 S4 的实验模式、误差记录和受控软化选项。默认交互路径的行为由单独回归报告确认。

### `scripts/kerr-v4/validate.mts`

合并 S4 的验证候选与主线当前薄盘和步数预算逻辑。最终脚本需要覆盖当前主线配置、S4 配置和极端自旋配置。

## IAU GM 处理

当前计划把 IAU 太阳 GM 保留为显式诊断选项。用户确认采用后，再单独修改默认天体质量，并重新生成画面对照基线。S4 的报告、常数和测试可以先进入 candidate，默认路径的改变等待决策登记。

## 进入条件

- 采用明确的主线和 S4 提交作为合并输入。
- S4 candidate 的删除清单为空，或每项删除有明确来源和审查记录。
- IAU GM 的默认状态在集成报告中明确。
- 三个冲突文件完成逐段审查。

## 退出条件

- S4 误差报告和研究页面数据可以从 candidate 读取。
- 主线物理测试、Kerr 测试和 S4 定向测试通过。
- candidate worktree 干净并有单独提交。
- 原 S4 worktree 保留，136 个未提交删除仍可追溯。

## 2026-11-16 执行结果

候选分支 `codex/s4-integration-candidate` 已提交 `25b47d50`。三个内容冲突已解决，暂存删除项为 0。定向测试 63 项通过，A11 最大事件误差 12.940827 秒。完整 Atlas 仍有 1 项缺失 Catalog V7 产物的失败。完整结果记录在候选分支的 `docs/s4/integration-report.md`。
