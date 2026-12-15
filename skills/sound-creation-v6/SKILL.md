---
name: sound-creation-v6
description: >-
  素の Web Audio API と純 JS DSP / AudioWorklet を使い、外部サンプルや Tone.js 等に依存せず
  高品質な BGM・SE・環境音・UI・楽器をコードのみで設計・合成する。
  入口を「実在・日常 vs 非実在・非日常」×「誇張あり vs 非誇張」の 2×2 認知マトリクスで 4 象限に分類し、
  該当象限の独立プロファイルだけを読み込んで設計することで、相反する設計思想の混線を防ぐ。
  Use when designing or synthesizing procedural SFX, UI, instruments, ambience, or BGM with native Web Audio API and pure JS DSP.
---

# Sound Creation v6 — 2×2 認知マトリクス・ルーター

人間の耳は **「日常で聴き慣れた音（実在・日常）」** にはリアリティ判定が極めて厳しく、**「普段生きていて聴かない音（非実在・非日常）」** には映画的インパクトや空間的客観性を求める。
最初に以下の **2×2 認知マトリクス** で対象を 4 象限に振り分け、**該当する象限のプロファイルファイルだけを読んで** 制作する。

---

## Step 1: 入口ルーティング（2×2 認知マトリクス）

| | **誇張あり（主役・演出・迫力）** | **非誇張（自然・余白・俯瞰）** |
| :--- | :--- | :--- |
| **非実在・非日常**<br>（耳に「生音の正解」がない） | **Q1：非実在 × 誇張**<br>戦闘の鋼板ヒット・爆発・銃撃・魔法・現代 UI<br>→ [references/q1-hyperreal-impact.md](./references/q1-hyperreal-impact.md) | **Q4：非実在 × 非誇張**<br>当事者ではない遠景の戦闘音・壁越し/艦橋越しの砲撃・遠隔の巨大 SF 機構<br>→ [references/q4-distant-nonreal.md](./references/q4-distant-nonreal.md) |
| **実在・日常**<br>（耳が「本物」を知っている） | **Q3：実在 × 誇張**<br>歪みエレキギター・レコーディング楽器・強調フォーリー・自由支持金属塊<br>→ [references/q3-crafted-instrument.md](./references/q3-crafted-instrument.md) | **Q2：実在 × 非誇張**<br>アンビエント・雨・砂利・風・自然・静謐な格納庫空気／BGM<br>→ [references/q2-natural-ambient.md](./references/q2-natural-ambient.md) |

---

## Step 2: 象限隔離ルール（混線禁止 — 最重要）

1. **必要な象限ファイルだけを読む**：単発依頼では該当する 1 象限のファイルのみを読み込み、他象限の設計思想を混ぜない。
2. **複合依頼では空間・ダイナミクス処理を象限ごとに完全分離する**：
   - Q1（戦闘打撃・UI）に **Q2 用の長いアンビエント空間リバーブ（2s+）を流用しない**。
   - Q2（自然・アンビエント）に **Q1 用の音圧コンプや飽和を流用しない**。
   - バスも用途ごとに分離する（例：`q1ImpactBus`＋短くタイトな専用反射 / `q1UiBus`〔完全ドライ〕 / `q2AmbienceBus`＋深い空間 FDN / `q3InstrumentBus` / `q4DistantBus`）。

---

## Step 3: 共通の技術制約 ＆ 最小限の安全規律

- **ゼロ依存・環境耐性**：素の Web Audio API と純 JS DSP で完結させる（Tone.js・外部音声ファイル不使用）。`sampleRate` を動的計算し、`file://` 直開き・Autoplay 制限に対応し、`AudioWorklet` 必須化や毎フレーム GC スパイクを避ける。
- **$C^1$ 連続ソフトニー保護**：最終段リミッター（および Web Audio マスター保護 `WaveShaperNode`）は必ず閾値 $t < c$ から傾き 1 で滑らかに接続する $C^1$ 連続式 $y = \operatorname{sgn}(x)(t + (c-t)\tanh((|x|-t)/(c-t)))$ を使う（`if (|x|>c) c*tanh(x/c)` の段差クリッパーは厳禁）。
- **破損チェックのみ実施**：納品前に `NaN/Inf = 0`・クリッピング `= 0`・DC 抑制・ループ連続性・48k/44.1k 互換・`stopAll()` 後の残響含めた完全消音（`< -70 dBFS`）を確認する。数値メータ合わせのために音色や空気感を削る調整はしない。
- **一次資料の参照**：対象の物理・心理音響・合成アルゴリズムを確認したいときは [references/sources.md](./references/sources.md) を引く。
