---
name: acoustic-reasoning-v4
description: >-
  v2の「音響推論＋4層分離（Cartoonification肯定）」を土台に、v1の「AAA志向のアタック密度・音色造形力」と、
  v3から厳選した「数値安全規律（C1連続ソフトニー・Faust高精度減衰・境界条件分離）＋Level 1破損自動監査」を統合した
  実践的サウンド制作ワークフロー。過度な書類管理やLevel 2数値ゲートへの過剰最適化（Goodhartの法則）を排し、
  聴感品質と技術的健全性を両立させて SE・楽器・環境音・UI・BGM をコードのみで合成する。
  Use when designing or synthesizing high-impact procedural SFX, physical modeling instruments,
  lush ambience, modern UI audio, or BGM from acoustic reasoning with practical artistic craft and Level 1 DSP safety.
---

# Acoustic Reasoning v4 — 音響推論・AAA音色造形・数値安全ワークフロー

**「物理の骨格（因果と構造差）は正しく推論し、音の迫力・艶・空気感は Artistic 層で遠慮なく作り込み、明らかな DSP 破綻だけを機械監査（Level 1）で潰す」** ための実践的サウンド制作手順。

> v1 / v2 / v3 のブラインド比較から得た教訓：
> - 書類仕事（大量の根拠JSON記録）や Level 2 数値ゲートへの自動修正ループは、エージェントの思考予算を奪い、音色の作り込みと空気感を劣化させる（Goodhart の法則）。
> - 一方で、C1 連続ソフトニー・境界条件の正しい分離・Level 1 破損検知はコストが低く、聴感の欠陥を確実に防ぐ。

---

## 基本設計原則

### 1. 推論の入口を 3 系統に分ける（全音に物理を強制しない）

| 系統 | 主な対象 | 推論の出発点 |
| :--- | :--- | :--- |
| **Physical-first** | 物理SE・金属衝撃・破壊・機械・環境音・生楽器 | 材質・寸法・境界／支持条件・励起時間・因果グラフから構造骨格を決める |
| **Perceptual-first** | UI音・警告音・非現実的SF・魔法 | 情報伝達構造と現代のジャンル美学・マスキング回避を優先する |
| **Composition-first** | BGM・アンビエント・ジングル | 時間的体験・空間の余白（疎密）・揺らぎと空気の質感を構成する |

### 2. 4 層分離と「Artistic 造形の積極肯定」
物理的に正しい素の波形が、そのまま「気持ちいい・迫力ある音」になるとは限らない。以下 4 層を自覚的に分離し、**Artistic / Perceptual 層での音色造形を萎縮させない**。

1. **Physical Layer（物理骨格）**：材質・寸法・支持境界・因果グラフ・共有制御変数から、音の構造的アイデンティティ（厚装甲 vs 薄板 vs 自由支持アンビル、弦の調律と剛性、空間の反射構造など）を作る。
2. **Perceptual Layer（知覚明瞭化 / Cartoonification）**：人間が一瞬で材質・質量・距離を認知できるよう重要特徴を強調する（欠如基音 2/3 次倍音補強、金属アタックの明瞭さ確保、聴覚過敏帯の控えめなケア）。
3. **Artistic Layer（AAA 音色造形 — 遠慮なく作り込む）**：
   - 衝撃クラックや低域質量への **ADAA 非線形飽和によるパンチ・密度形成**。
   - ギターなら **3段非対称 ADAA 真空管歪み＋段間 HPF/LPF＋電源サグ＋多段 4×12 キャビネット EQ（Mid Scoop / Presence / Fizz Notch / マイク反射）＋左右微細デチューンのダブルトラック**。
   - アンビエント／BGM なら **1/f ピンクノイズ＋複数帯域の緩やかな LFO 揺らぎ＋多パーシャル個別デチューン/呼吸パッド＋豊かな共有空間残響**。
   - これらは「悪いマジックナンバー」ではなく、音響デザインの中核である。
4. **Presentation Layer（空間統一・ミキシング・出力安全）**：
   - 共有空間バス（Hadamard FDN 等）、カテゴリ別バス分離（SE / UI / BGM）、ボイス管理、ダッキング。
   - **Dry 物理計算と最終出力の音量揃えを混同しない**：連続パラメータ応答が必要な内部物理段では入力エネルギー比例を保ちつつ、最終ミックス／試聴出力ではゲームや試聴で適正に鳴るラウドネス・ヘッドルームへ整える。

### 3. 再生基盤非依存コア ＋ 薄い出力アダプタ
- 音源の核心は純粋な数値計算（`Float32Array` DSP プリミティブ）として設計し、Web Audio API 等は共有バス・出力ドライバとして使う。
- `sampleRate` 動的計算、GC スパイク回避、Autoplay 制限・`file://` 直開き対応、`stopAll()` 時の残響テール含めた完全消音を守る。

---

## 制作手順（5 ステップ）

### Step 1: 入口ルーティング ＆ 知覚・演出目標の定義
- 既存プロジェクトへ組み込む場合、既存の `AudioContext`・発火イベント・CSP・破棄処理を先に確認する。
- 対象を 3 系統へ分類し、[perceptual-and-audit.md](./references/perceptual-and-audit.md) を参考に **「聴き手に何を感じさせたいか」**（硬質な塊感、ブリキの響き、攻撃的な歪み、冷たく深い格納庫の空気感など）を言語化する。

### Step 2: 因果分解・モデル選定（境界条件を間違えない）
- `Physical-first` の場合、[model-selection.md](./references/model-selection.md) で **材質 × 寸法比 × 境界／支持条件 × 励起時間** を判定する。
  - 特に重要：**「厚み」だけで減衰を決めない**。自由支持の単一金属塊（鐘・アンビル）は長く澄んで響き、多点剛結の複合装甲は低次塊感＋高次収束、2mm 薄板は低域が抜けて 1〜4 kHz が明るく 200〜400ms 鳴る。
- 物理定数や解析式が必要なら [physical-constants.md](./references/physical-constants.md) を **参照辞書（カンペ）** として使う（全パラメータへのタグ付け義務は課さない）。
- 未知構造・架空機構は第一原理（質量・剛性・励起時間・減衰・放射経路）から因果を組み立てる。

### Step 3: 軽量な「音響推論サマリー」確認ゲート（5〜8 行）
実装前に、以下の 5〜8 行で認識を揃える（重厚な JSON 根拠台帳は作らない）。

```markdown
- 系統 / 知覚目標: （例：Physical-first / 厚手 80mm 複合装甲の硬質・重厚な斜め跳弾）
- 構造・境界・因果: （例：80mm 多点剛結複合装甲 [Mindlin-Reissner 厚板] ＋ Hertz 接触 ＋ 斜め擦過・破片 ＋ 回転ドップラー跳飛）
- 共有制御変数: （例：impactVelocity, plateThickness, incidenceAngle, distance）
- Artistic 造形方針: （例：初動クラックと低域シャーシに ADAA 飽和でパンチ付与。500Hz–4.5kHz の硬質金属モードを残し、3.5kHz 抑制は -1.8dB に留めて抜けを確保）
- 実行形態・確認点: （例：純JS事前合成＋共有 Hadamard FDN 空間バス。乾いた塊感寄りか、跳弾の余韻を強調するか？）
```

- **対話モード**：ユーザーに合意を取ってから Step 4 へ進む。
- **自律・ベンチマーク実行モード**：同サマリーを内部設計として確定し、`meta.notes` と納品報告冒頭に記載して進む。

### Step 4: 純 DSP 実装（AAA 造形 ＋ 必須の数値安全規律）
[dsp-and-sound-design.md](./references/dsp-and-sound-design.md) を参考に、Physical / Perceptual / Artistic / Presentation の 4 層を組み上げる。

**必ず守る 5 つの数値安全規律（これだけは破らない）**：
1. **$C^1$ 連続ソフトニーリミッターのみ使用**：`if (|x| > c) y = c * tanh(x / c)` のような $C^0$ 段差クリッパーは厳禁。閾値 $t < c$ から傾き 1 で滑らかに接続する $y = \operatorname{sgn}(x)\left(t + (c-t)\tanh\left(\frac{|x|-t}{c-t}\right)\right)$ を使う。
2. **Faust 式 `tanh(u/2)` 高精度モード減衰**：長い余韻（アンビル・鐘・ベル等）の 32-bit 桁落ちを防ぐ。
3. **導波管の安定化と清潔なリトリガー**：Thiran オールパスまたは 4 次 Lagrange 分数遅延＋ループフィルタの位相遅延補償＋`loopGain < 0.9999` 上限。コードや音高が切り替わる再ピッキング時は、旧音高の残響が濁らないようディレイラインをソフト減衰（例：`buf *= 0.10` 等）してクリーンに再発音させる。
4. **SVF と ADAA による破綻防止**：カットオフ高速変調は Cytomic 台形積分 SVF、強い非線形歪み・飽和は 1 次 ADAA（必要に応じ 2x オーバーサンプリング）＋ DC ブロッカーを通す。
5. **クリックレス終端・ループ連続・完全消音**：指数減衰のゼロ終端、BGM ループの循環ラップ／等パワー・オーバーラップ加算クロスフェード、`stopAll()` 時の残響テール含めた 40ms 以内完全消音。

### Step 5: 実行可能監査（Level 1 必須修正 ＋ Level 2 参考診断）
同梱の [scripts/audit-harness.js](./scripts/audit-harness.js) を実行し、結果を以下 2 層に分けて扱う。

- **Level 1（DSP 破損・破綻ゲート — 必須 PASS・自動修正対象）**：
  - `NaN` / `Infinity` = 0、クリッピング = 0、DC オフセット `< 0.003`、**$C^0$ 波形不連続スパイク = 0**、48k/44.1k 互換、ループ境界連続、`stopAll()` 後 `< -70 dBFS`。
  - ここに失敗があれば**必ず自動修正ループで直す**。
- **Level 2（音響プロファイル診断メータ — 参考レポートのみ・自動修正トリガーにしない）**：
  - スペクトル重心、帯域エネルギー比、帯域別 T20、立ち上がり鋭さ `sharp_db_ms`、ステレオ幅、BGM 余白比・動的レンジ、Dry 段のパラメータ応答。
  - **禁止事項**：Level 2 の数値を特定の範囲に押し込むために、アンビエント音量を潰したり、パッドを削ったり、金属の抜けを殺す「数値ハック（Goodhart の法則）」は行わない。数値は人間が設計意図とのズレに気づくための**診断メータ**として報告し、最終判断は人間の試聴（ブラインド A/B 比較）に委ねる。

---

## リファレンス（必要なものだけ参照）

- 物理モデル選定・境界条件分離・第一原理推論 → [references/model-selection.md](./references/model-selection.md)
- 安定化 DSP プリミティブ ＆ AAA 音色造形レシピ → [references/dsp-and-sound-design.md](./references/dsp-and-sound-design.md)
- SI 物理定数・吸音率・解析式チートシート（任意参照） → [references/physical-constants.md](./references/physical-constants.md)
- 知覚目標・UI美学・BGM疎密・Level 1/2 監査の切り分け → [references/perceptual-and-audit.md](./references/perceptual-and-audit.md)
- 実行可能監査ライブラリ（Level 1 ゲート ＋ Level 2 メータ） → [scripts/audit-harness.js](./scripts/audit-harness.js)
