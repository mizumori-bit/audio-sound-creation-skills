# audio-sound-creation-skills

素の **Web Audio API** と **AudioWorklet** を使い、外部サンプル音源や高レベル音源ラッパー（Tone.js 等）に頼らず、コードのみで高品質（AAA志向）の BGM・SE・環境音・UI音を設計・合成・検証するためのエージェントスキル集です。

## コンセプト

- **固定の定数辞書やプリセット集を持たない（プロセス特化）**: 特定のライブラリ制約や狭いプリセットに引きずられないよう、スキル本体は「一次資料の調査 → 設計・合成 → 自動＆聴感検証 → 必要時の参照音解析」というワークフローと品質ゲートに絞っています。
- **素の Web Audio API ＋ AudioWorklet のハイブリッド構成**: 事前レンダリング（`AudioBuffer`）、標準ノードによるミキシング・空間化・高精度スケジューリング、そして標準ノードの天井を超える核心 DSP のみを `AudioWorklet` で担う設計を標準とします。
- **一次資料ベースの音作り**: 勘で波形やノイズを組まず、物理音響・合成理論・音響規格の一次資料を参照してから設計します。

## 構成

```text
audio-sound-creation-skills/
├── README.md
└── skills/
    └── webaudio-sound-creation/
        ├── SKILL.md                  # メインのワークフローと品質ゲート
        └── references/
            └── sources.md            # 分野別の一次資料・参考資料リスト
```

## 使い方

`skills/webaudio-sound-creation/` を、お使いのエージェントのスキル配置先（例：プロジェクトの `.agents/skills/` やグローバルのスキルディレクトリ）にコピーまたは配置して利用します。
