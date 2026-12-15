# Benchmark Results — Baseline vs Skilled (Armored Core 風プロシージャル音響)

同一モデル（4体の独立サブエージェント並列実行）による **「スキルなし (Baseline)」vs「スキルあり (Skilled)」** の公平 A/B 比較実験の生成物です。

## 聴き比べ方（ブラインド A/B 試聴）

1. [index.html](./index.html) をブラウザ（Chrome / Edge 等）で直接開きます（`file://` 直開き対応・外部ライブラリ／外部音声ファイル不使用）。
2. デフォルトでは **Blind Mode** で起動し、SE ペア・BGM ペアそれぞれランダムに `A / B` にシャッフルされています。
3. 以下の機能で先入観なく聴き比べができます：
   - **SE 7種**（`mech` / `physics` / `env` / `ui` / `exp_small` / `exp_medium` / `exp_large`）：単発、連打・斉射、A→B 交互ワンクリック比較、最密同時発火テスト
   - **BGM 3種**（`daily` / `explore` / `battle`）：シームレス A↔B 切替、パート別 ON/OFF・ソロ（`S`）切替、SE との同時再生
   - **リアルタイム表示**：波形・FFT スペクトラム・Peak / RMS dBFS メーター、候補別ゲイン調整（音量揃え）
4. 聴き終えたら **「種明かし (Reveal)」** ボタンを押すと、A / B の正体（Baseline vs Skilled）と各エンジンの設計メモ・単体ページリンクが表示されます。

## 公平性（実験統制）の条件

- **4体すべて同一モデル・独立コンテキスト**で並列制作（互いに他の `results/` サブフォルダは参照禁止）。
- **Baseline 側**（`se-baseline` / `bgm-baseline`）：ワークスペース内の `README.md`・`skills/` 配下を一切読まず、同一のお題とインターフェース契約のみで制作。
- **Skilled 側**（`se-skilled` / `bgm-skilled`）：`skills/webaudio-sound-creation/SKILL.md` と `references/sources.md` を読み込み、ワークフロー・一次資料調査・数値検査の品質ゲートに従って制作。

## フォルダ構成

```text
results/
├── index.html               # ブラインド A/B 比較試聴ページ
├── README.md                # 本ドキュメント
├── se-baseline/             # SE 7種（スキルなし）
│   ├── engine.js
│   └── index.html
├── se-skilled/              # SE 7種（スキルあり）
│   ├── engine.js
│   └── index.html
├── bgm-baseline/            # BGM 3種（スキルなし）
│   ├── engine.js
│   └── index.html
└── bgm-skilled/             # BGM 3種（スキルあり）
    ├── engine.js
    └── index.html
```
