# audio-sound-creation-skills

外部サンプル音源や高レベル音源ラッパー（Tone.js 等）に頼らず、コードと音響原理のみで高品質（AAA 志向）の BGM・SE・環境音・UI 音・物理モデリング楽器を設計・合成・検証するためのエージェントスキル集です。

## 収録スキル

1. **`skills/webaudio-sound-creation/`（v1：Web Audio / AudioWorklet 直接設計）**
   - 素の Web Audio API と AudioWorklet の 3 層ハイブリッド構成で、一次資料ベースに音を設計・合成・検証するワークフロー。
2. **`skills/acoustic-reasoning-sound-creation/`（v2：音響推論・物理モデリング駆動）**
   - 再生 API のノード構成から発想せず、**「音の発生原因（物理・因果）」と「人間の知覚・疎密目標」の推論**を起点にするプラットフォーム非依存ワークフロー。
3. **`skills/acoustic-reasoning-v3/`（v3：根拠管理・OSS 実コード知識・実行可能自動監査）**
   - v2 を基盤に、**パラメータ由来 8 分類（Measured / Derived / Calibrated / Literature / Estimated / Heuristic / Artistic / Unknown）**、物理法則・近似・経験則・演出の厳格分離、既存 OSS 7 件の実ソース監査知見（Faust / RP.Sound / Brusverk / earshot / SDT / STK）、および **実行可能な共通自動監査ツール（`scripts/audit-harness.js`）＋自動修正ループ** を統合。
4. **`skills/acoustic-reasoning-v4/`（v4：v2土台 × v1 AAAパンチ造形 × v3安全規律の厳選統合）**
   - v1/v2/v3 ブラインド比較の知見を反映し、v2 の音響推論・4層分離（Cartoonification 肯定）を土台に、v1 のアタック密度・音色造形と、v3 から厳選した安全装置（$C^1$ 連続ソフトニー・Faust 高精度減衰・境界条件分離・**Level 1 破損検知ゲート**）を統合。過度な書類管理（Provenance 8分類義務化）や Level 2 数値ゲートへの過剰最適化（Goodhart の法則）を廃止。
5. **`skills/webaudio-sound-creation-v5/`（v5：v1 超軽量骨格 × 誇張方針 3 モード分岐）**
   - v1〜v4 の比較から「モノの種類（物理 / UI / BGM）」ではなく **「演出上の誇張方針（A: 誇張・インパクト / B: 実在感・物理連鎖 / C: 空間・引き算）」** を入口で切り替える設計へ刷新。v1 の 2 ファイル超軽量構成と威力・キレ・手応えをそのまま保ちつつ、楽器・共鳴系の直列エネルギー連鎖（高精度補間・剛性分散・多軸連動・個体差厚み）とアンビエントの引き算空間表現を統合。

## 構成

```text
audio-sound-creation-skills/
├── README.md
├── skills/
│   ├── webaudio-sound-creation/              # v1（比較対象として維持）
│   ├── acoustic-reasoning-sound-creation/    # v2（比較対象として維持）
│   ├── acoustic-reasoning-v3/                # v3（比較対象として維持）
│   ├── acoustic-reasoning-v4/                # v4（比較対象として維持）
│   └── webaudio-sound-creation-v5/           # v5（v1 骨格 × 誇張方針 3 モード分岐）
│       ├── SKILL.md
│       └── references/
│           └── sources.md
└── results/                                  # ブラインド比較ベンチマーク結果（v1〜v5 試聴可）
    ├── v2-benchmark/                         # v1 vs v2 ブラインド A/B
    ├── v3-benchmark/                         # v1 vs v2 vs v3 ブラインド A/B/C
    ├── v4-benchmark/                         # v1 vs v2 vs v3 vs v4 ブラインド A/B/C/D
    └── v5-benchmark/                         # v1 vs v2 vs v3 vs v4 vs v5 ブラインド A/B/C/D/E
```

## 使い方

利用したいスキルディレクトリ（最新は `skills/webaudio-sound-creation-v5/`）を、お使いのエージェントのスキル配置先（例：プロジェクトの `.agents/skills/` やグローバルのスキルディレクトリ）にコピーまたは配置して利用します。

5者ブラインド試聴は `results/v5-benchmark/index.html` をブラウザ（Chrome / Edge 等）で直接開いてください（`file://` 直開き対応）。
