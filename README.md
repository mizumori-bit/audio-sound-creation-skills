# audio-sound-creation-skills

外部サンプル音源や高レベル音源ラッパー（Tone.js 等）に頼らず、コードと音響原理のみで高品質（AAA 志向）の BGM・SE・環境音・UI 音・物理モデリング楽器を設計・合成・検証するためのエージェントスキル集です。

## 収録スキル

1. **`skills/webaudio-sound-creation/`（v1：Web Audio / AudioWorklet 直接設計）**
   - 素の Web Audio API と AudioWorklet の 3 層ハイブリッド構成で、一次資料ベースに音を設計・合成・検証するワークフロー。
2. **`skills/acoustic-reasoning-sound-creation/`（新設計：音響推論・物理モデリング駆動）**
   - 再生 API のノード構成から発想せず、**「音の発生原因（物理・因果）」と「人間の知覚・疎密目標」の推論**を起点にするプラットフォーム非依存ワークフロー。
   - **3 系統の入口ルーティング**（`Physical-first` / `Perceptual-first` / `Composition-first`）、知識プール照合＋第一原理推論を統合した**一貫した「音響推論サマリー確認ゲート」**、**4 層分離（Physical / Perceptual / Artistic / Presentation）**、**Level 1/2 自動検証**を備える。

## 構成

```text
audio-sound-creation-skills/
├── README.md
├── skills/
│   ├── webaudio-sound-creation/
│   │   ├── SKILL.md                         # Web Audio / AudioWorklet ワークフロー
│   │   └── references/
│   │       └── sources.md                   # 分野別の一次資料リスト（全9章・逆引き付き）
│   └── acoustic-reasoning-sound-creation/
│       ├── SKILL.md                         # 音響推論・3系統・確認ゲート・5ステップ手順
│       └── references/
│           ├── model-selection.md           # 物理モデル適用条件マトリクス＋第一原理推論
│           ├── dsp-primitives.md            # 純DSPプリミティブ設計カタログ＋実行形態切り分け
│           ├── perceptual-composition.md    # 知覚目標・現代UI美学・BGM疎密・Level 2検証
│           └── sources.md                   # 一次資料リスト（厚板・接触・Cartoonification追加）
└── results/                                 # ブラインド A/B 比較ベンチマーク結果（index.html で試聴可）
```

## 使い方

利用したいスキルディレクトリ（`skills/webaudio-sound-creation/` または `skills/acoustic-reasoning-sound-creation/`）を、お使いのエージェントのスキル配置先（例：プロジェクトの `.agents/skills/` やグローバルのスキルディレクトリ）にコピーまたは配置して利用します。
