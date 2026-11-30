# Codex 归属目录类型验收

以 `dd64da94` 为基线。Node 24.22.1 和 TypeScript 5.9.3，按项目原有 `tsconfig.json` 运行 `node node_modules/typescript/bin/tsc --noEmit -p . --pretty false`，另指定一个新的 `--tsBuildInfoFile` 复验。两次错误的位置、类型和内容相同，三条消息里的字面量联合类型顺序不同。

| 统计范围 | 首次 | 复验 |
| --- | ---: | ---: |
| `app/lib/astro`、`app/lib/flight`、`app/lib/fiction`、`app/workers` | 0 | 0 |
| 整个 `app/` | 29 | 29 |
| `scripts/` | 13 | 13 |
| `.next/` 本地生成类型 | 2 | 2 |
| 整仓 | 44 | 44 |

归属目录在基线即为零，交付为诊断清单。整仓 `tsc` 退出码为 2。`.next/` 的两条来自本地生成的 GP 测试路由类型。定向回归覆盖天文、飞行、科幻、worker 和 Kerr 参考，共 36 个文件、282 项全部通过。上一提交同一 Kerr 代码的 GPU 检查已通过，见 [飞行详情页窄屏](flight-detail-narrow-layout.md)。

## 复验的完整编译器输出

```text
.next/dev/types/app/gp-catalog-check.html/page.ts(2,24): error TS2307: Cannot find module '../../../../../app/gp-catalog-check.html/page.js' or its corresponding type declarations.
.next/dev/types/app/gp-catalog-check.html/page.ts(7,29): error TS2307: Cannot find module '../../../../../app/gp-catalog-check.html/page.js' or its corresponding type declarations.
app/components/AtlasSceneFocusCameraBridgeM4.test.tsx(106,28): error TS2345: Argument of type '{ type: "start"; }' is not assignable to parameter of type 'BaseEvent<"start">'.
  Property 'target' is missing in type '{ type: "start"; }' but required in type 'BaseEvent<"start">'.
app/components/AtlasSceneFocusCameraBridgeM4.test.tsx(109,28): error TS2345: Argument of type '{ type: "end"; }' is not assignable to parameter of type 'BaseEvent<"end">'.
  Property 'target' is missing in type '{ type: "end"; }' but required in type 'BaseEvent<"end">'.
app/components/AtlasSceneFocusCameraBridgeM4.test.tsx(192,32): error TS2345: Argument of type '{ type: "start"; }' is not assignable to parameter of type 'BaseEvent<"start">'.
  Property 'target' is missing in type '{ type: "start"; }' but required in type 'BaseEvent<"start">'.
app/components/AtlasSceneFocusCameraBridgeM4.test.tsx(195,32): error TS2345: Argument of type '{ type: "end"; }' is not assignable to parameter of type 'BaseEvent<"end">'.
  Property 'target' is missing in type '{ type: "end"; }' but required in type 'BaseEvent<"end">'.
app/components/AtlasSceneFocusCameraBridgeM4.test.tsx(231,64): error TS2741: Property 'kind' is missing in type '{ id: string; rect: { x: number; y: number; width: number; height: number; }; }' but required in type 'Readonly<{ id: string; kind: "other" | "footer" | "navigation" | "topline" | "passport"; rect: Readonly<{ x: number; y: number; width: number; height: number; }>; }>'.
app/components/AtlasSceneFocusCameraBridgeM4.test.tsx(233,64): error TS2741: Property 'kind' is missing in type '{ id: string; rect: { x: number; y: number; width: number; height: number; }; }' but required in type 'Readonly<{ id: string; kind: "other" | "footer" | "navigation" | "topline" | "passport"; rect: Readonly<{ x: number; y: number; width: number; height: number; }>; }>'.
app/data/mainlineAMetadataV607.test.ts(108,45): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
  Type 'undefined' is not assignable to type 'string'.
app/lib/kerrObservationEnvelopeV560.test.ts(1,60): error TS2307: Cannot find module '../../dist/science/kerr-sparse-observation-envelope-v560/manifest.json' or its corresponding type declarations.
app/lib/mainlineABetaHeroArtEvidenceV615.test.ts(76,5): error TS2542: Index signature in type 'Readonly<Record<string, boolean>>' only permits reading.
app/lib/mainlineABetaStellarSourceClosureV616.test.ts(72,23): error TS2540: Cannot assign to 'runtimeAdmission' because it is a read-only property.
app/lib/mainlineABrowserEvidenceRecoveryV640.test.ts(165,52): error TS2345: Argument of type 'Record<string, unknown>' is not assignable to parameter of type 'Readonly<{ schema: "mainline-a-browser-evidence-recovery-v640"; generatedAt: string; action: "none" | "blocked" | "restore" | "merge" | "export-only"; planDigest: string; expectedBuild: Readonly<...>; ... 5 more ...; limits: { ...; }; }>'.
  Type 'Record<string, unknown>' is missing the following properties from type 'Readonly<{ schema: "mainline-a-browser-evidence-recovery-v640"; generatedAt: string; action: "none" | "blocked" | "restore" | "merge" | "export-only"; planDigest: string; expectedBuild: Readonly<...>; ... 5 more ...; limits: { ...; }; }>': schema, generatedAt, action, planDigest, and 7 more.
app/lib/mainlineABrowserEvidenceSessionV639.test.ts(174,12): error TS2531: Object is possibly 'null'.
app/lib/mainlineACanonicalRuntimeV635.test.ts(192,12): error TS2769: No overload matches this call.
  The last overload gave the following error.
    Type 'null' is not assignable to type 'string'.
      Type '[]' is not assignable to type 'string'.
        Type 'number' is not assignable to type 'string'.
          Type '{}' is not assignable to type 'string'.
            Type '{ toString: null; }' is not assignable to type 'string'.
app/lib/mainlineACanonicalRuntimeV635.test.ts(192,18): error TS2769: No overload matches this call.
  The last overload gave the following error.
    Type 'null' is not assignable to type 'string'.
      Type '[]' is not assignable to type 'string'.
        Type 'number' is not assignable to type 'string'.
          Type '{}' is not assignable to type 'string'.
            Type '{ toString: null; }' is not assignable to type 'string'.
app/lib/mainlineACanonicalRuntimeV635.test.ts(192,22): error TS2769: No overload matches this call.
  The last overload gave the following error.
    Type 'null' is not assignable to type 'string'.
      Type '[]' is not assignable to type 'string'.
        Type 'number' is not assignable to type 'string'.
          Type '{}' is not assignable to type 'string'.
            Type '{ toString: null; }' is not assignable to type 'string'.
app/lib/mainlineACanonicalRuntimeV635.test.ts(192,32): error TS2769: No overload matches this call.
  The last overload gave the following error.
    Type 'null' is not assignable to type 'string'.
      Type '[]' is not assignable to type 'string'.
        Type 'number' is not assignable to type 'string'.
          Type '{}' is not assignable to type 'string'.
            Type '{ toString: null; }' is not assignable to type 'string'.
app/lib/mainlineACanonicalRuntimeV635.test.ts(192,36): error TS2769: No overload matches this call.
  The last overload gave the following error.
    Type 'null' is not assignable to type 'string'.
      Type '[]' is not assignable to type 'string'.
        Type 'number' is not assignable to type 'string'.
          Type '{}' is not assignable to type 'string'.
            Type '{ toString: null; }' is not assignable to type 'string'.
app/lib/mainlineACanonicalRuntimeV635.test.ts(192,116): error TS2345: Argument of type '(raw: any) => void' is not assignable to parameter of type '(...args: any[] | [any]) => Awaitable<void>'.
  Types of parameters 'raw' and 'args' are incompatible.
    Type 'any[] | [any]' is not assignable to type '[raw: any]'.
      Type 'any[]' is not assignable to type '[raw: any]'.
        Target requires 1 element(s) but source may have fewer.
app/lib/mainlineACanonicalRuntimeV635.test.ts(280,24): error TS2540: Cannot assign to 'id' because it is a read-only property.
app/lib/mainlineANebulaReceiptLinkageV614.test.ts(26,21): error TS2367: This comparison appears to be unintentional because the types '"payload-linked" | "identity-linked"' and '"missing-reference"' have no overlap.
app/lib/mainlineANebulaReceiptLinkageV614.test.ts(28,92): error TS2367: This comparison appears to be unintentional because the types '"payload-linked" | "identity-linked"' and '"missing-reference"' have no overlap.
app/lib/mainlineANebulaReceiptLinkageV614.test.ts(30,10): error TS2367: This comparison appears to be unintentional because the types '"payload-linked" | "identity-linked"' and '"missing-reference"' have no overlap.
app/lib/mainlineANebulaReceiptLinkageV614.test.ts(32,19): error TS2367: This comparison appears to be unintentional because the types '"payload-linked" | "identity-linked"' and '"missing-reference"' have no overlap.
app/lib/mainlineANebulaReceiptLinkageV614.test.ts(33,12): error TS2367: This comparison appears to be unintentional because the types '"payload-linked" | "identity-linked"' and '"missing-reference"' have no overlap.
app/lib/mainlineANebulaReceiptLinkageV614.test.ts(38,119): error TS2345: Argument of type '"missing-reference"' is not assignable to parameter of type '"payload-linked" | "identity-linked" | undefined'.
app/lib/mainlineANebulaReceiptLinkageV614.test.ts(57,38): error TS2345: Argument of type '"missing-reference"' is not assignable to parameter of type '"payload-linked" | "identity-linked" | undefined'.
app/lib/mainlineANebulaReceiptLinkageV614.test.ts(72,79): error TS2345: Argument of type '"missing-reference"' is not assignable to parameter of type '"payload-linked" | "identity-linked" | undefined'.
app/lib/mainlineAStellarComponentEvidenceV634.test.ts(43,89): error TS7053: Element implicitly has an 'any' type because expression of type 'string' can't be used to index type 'Record<string, string> | { WDS: string; Disc: string; Comp: string; Obs1: string; Obs2: string; Nobs: string; sep2: string; RAJ2000: string; DEJ2000: string; n_RAh: string; Notes: string; }'.
  No index signature with a parameter of type 'string' was found on type 'Record<string, string> | { WDS: string; Disc: string; Comp: string; Obs1: string; Obs2: string; Nobs: string; sep2: string; RAJ2000: string; DEJ2000: string; n_RAh: string; Notes: string; }'.
app/lib/mainlineAStellarComponentEvidenceV634.test.ts(160,23): error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.
scripts/audit-mainline-a-browser-evidence-session-v639.test.ts(42,14): error TS18047: 'result.report.batch' is possibly 'null'.
scripts/build-mainline-a-beta-stellar-structured-candidate-v621.ts(6,100): error TS5097: An import path can only end with a '.ts' extension when 'allowImportingTsExtensions' is enabled.
scripts/build-mainline-a-beta-stellar-structured-candidate-v621.ts(99,218): error TS18046: 'error' is of type 'unknown'.
scripts/build-mainline-a-canonical-coverage-v622.ts(42,473): error TS2367: This comparison appears to be unintentional because the types '"signoff-pending" | "rights-pending" | "payload-pending" | "evidence-pending"' and '"asset-delivered"' have no overlap.
scripts/build-mainline-a-stellar-component-evidence-v634.ts(65,50): error TS2353: Object literal may only specify known properties, and 'ledgerPath' does not exist in type '{ root?: string | undefined; }'.
scripts/import-mainline-a-canonical-batch-v638.ts(38,9): error TS7034: Variable 'records' implicitly has type 'any[]' in some locations where its type cannot be determined.
scripts/import-mainline-a-canonical-batch-v638.ts(48,100): error TS7005: Variable 'records' implicitly has an 'any[]' type.
scripts/recover-mainline-a-browser-evidence-session-v640.ts(14,8): error TS2459: Module '"../app/lib/mainlineABrowserEvidenceRecoveryV640"' declares 'BrowserEvidenceBuildV639' locally, but it is not exported.
scripts/replay-mainline-a-beta-stellar-structured-v621.ts(131,41): error TS7006: Parameter 'candidate' implicitly has an 'any' type.
scripts/replay-mainline-a-beta-stellar-structured-v621.ts(173,49): error TS7006: Parameter 'candidate' implicitly has an 'any' type.
scripts/replay-mainline-a-beta-stellar-structured-v621.ts(187,47): error TS7006: Parameter 'candidate' implicitly has an 'any' type.
scripts/replay-mainline-a-canonical-runtime-v635.ts(79,9): error TS7034: Variable 'sourceReferences' implicitly has type 'any[]' in some locations where its type cannot be determined.
scripts/replay-mainline-a-canonical-runtime-v635.ts(83,9): error TS7005: Variable 'sourceReferences' implicitly has an 'any[]' type.
```
