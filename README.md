# audio-sound-creation-skills

外部サンプル音源や高レベル音源ラッパー（Tone.js 等）に頼らず、コードと音響原理のみで高品質（AAA 志向）の BGM・SE・環境音・UI 音・物理モデリング楽器を設計・合成・検証するためのエージェントスキル集です。

## 収録スキル

1. **`skills/webaudio-sound-creation/`（v1：Web Audio / AudioWorklet 直接設計）**
   - 素の Web Audio API と AudioWorklet の 3 層ハイブリッド構成で、一次資料ベースに音を設計・合成・検証するワークフロー。
2. **`skills/acoustic-reasoning-sound-creation/`（v2：音響推論・物理モデリング駆動）**
   - 再生 API のノード構成から発想せず、**「音の発生原因（物理・因果）」と「人間の知覚・疎密目標」の推論**を起点にするプラットフォーム非依存ワークフロー。
3. **`skills/acoustic-reasoning-v3/`（v3：根拠管理・OSS 実コード知識・実行可能自動監査）**
   - v2 を基盤に、**パラメータ由来 8 分類（Measured / Derived / Calibrated / Literature / Estimated / Heuristic / Artistic / Unknown）**、物理法則・近似・経験則・演出の厳格分離、既存 OSS 7 件の実ソース監査知見（Faust / RP.Sound / Brusverk / earshot / SDT / STK）、および **実行可能な共通自動監査ツール（`scripts/audit-harness.js`）＋自動修正ループ** を統合。

## 構成

```text
audio-sound-creation-skills/
├── README.md
├── skills/
│   ├── webaudio-sound-creation/              # v1（比較対象として維持）
│   ├── acoustic-reasoning-sound-creation/    # v2（比較対象として維持）
│   └── acoustic-reasoning-v3/                # v3（最新：根拠管理＋OSS知見＋監査スクリプト）
│       ├── SKILL.md
│       ├── references/
│       │   ├── parameter-provenance.md       # 8分類・5階層分離・v2監査アンチパターン
│       │   ├── model-selection.md            # 適用条件マトリクス（厚板vs鐘分離＋第一原理推論）
│       │   ├── calibrated-physics-and-dsp.md # SI物理定数・吸音率表・解析導出式・安定化DSP
│       │   ├── perceptual-composition.md     # 知覚目標・UI設計軸・BGM疎密例・3段階評価
│       │   └── oss-audit-notes.md            # 7 OSS の実コミット・ライセンス・採否ログ
│       └── scripts/
│           └── audit-harness.js              # Level 1 / Level 2 実行可能自動監査ライブラリ
└── results/                                  # ブラインド A/B 比較ベンチマーク結果（v1/v2/v3 試聴可）
```

## 使い方

利用したいスキルディレクトリ（`skills/webaudio-sound-creation/` または `skills/acoustic-reasoning-sound-creation/`）を、お使いのエージェントのスキル配置先（例：プロジェクトの `.agents/skills/` やグローバルのスキルディレクトリ）にコピーまたは配置して利用します。
