---
name: acoustic-reasoning-sound-creation
description: >-
  再生API（Web Audio 等）のノード構成から発想するのではなく、「音の発生原因（物理・因果）」と「人間の知覚・演出目標」を先に推論し、
  人間との認識合わせ（音響推論サマリー確認）を経て、プラットフォーム非依存の純 DSP プリミティブで高品質な SE・環境音・UI音・楽器・BGM を設計・合成・検証する。
  物理ベースSE（厚手装甲・破壊・機械・流体・爆発）、物理モデリング楽器（弦・管・打楽器）、現代的UIサウンド、引き算と余白を意識したBGM制作に使う。
  Use when designing or synthesizing procedural SFX, physical modeling instruments, ambience, modern UI audio, or BGM from first-principles acoustic reasoning rather than oscillator/filter guesswork.
---

# 音響推論・物理モデリング駆動 サウンド制作ワークフロー

「どのオシレーターやフィルターを並べるか」から考えず、**「なぜその音が鳴り、人間にどう知覚されるべきか（Acoustic Reasoning）」** を起点にして音の数理モデルとコードを構築する手順。

---

## 基本思想（アーキテクチャ）

### 1. 推論の入口を 3 系統に分ける（全音に物理を強制しない）
制作対象に応じて、最初に以下の 3 系統へルーティングする（複合依頼は対象ごとに分ける）。

| 系統 | 主な対象 | 推論の出発点 |
| :--- | :--- | :--- |
| **Physical-first** | 物理SE・爆発・機械・環境音・生楽器 | 何が・どの寸法/材質で・どうエネルギーをやり取りして音を出すか |
| **Perceptual-first** | UI音・警告音・非現実的SF・魔法 | 何の意味・状態を短時間でどう感じさせたいか（現代のジャンル美学を優先） |
| **Composition-first** | BGM・ジングル・アンビエント音楽 | どのような時間的体験・空間の余白（疎密）を構成するか |

### 2. 4 層分離と Cartoonification（物理のデフォルメ）
物理的に正しい波形がそのまま「気持ちいい音」とは限らない。以下 4 層を自覚的に分離して設計する。
1. **Physical Layer**：物理現象・因果グラフ・構造振動そのものの生成
2. **Perceptual Layer**：人間が現象や材質を即座に認知できるよう重要特徴を強調・簡略化（SDT の *Cartoonification* 思想）
3. **Artistic Layer**：世界観・爽快感・重厚感・現代的ミニマル美学・BGM の引き算設計
4. **Presentation Layer**：音響放射・遮蔽・空間残響・収音特性・バスミキシング・ヘッドルーム保護

### 3. 再生基盤非依存コア ＋ 薄い出力アダプタ
- 音源の核心は、再生 API に縛られない **純粋な数値計算（DSP プリミティブ／PCM 生成コア）** として設計する。
- Web Audio API（`AudioBuffer` / `AudioWorklet`）・WASM・ネイティブ音声 API は「出力ドライバおよび共有バス」として位置づける（ただし標準の Biquad フィルターやミキシング・リバーブ共有バスまで無意味に車輪の再発明はしない）。
- 計算コストに応じて実行形態を最適化する：**事前計算（固有モード抽出・事前PCM生成）**、**共有リアルタイム処理（空間・ミキサー）**、**リアルタイム DSP（エンジン・風・連続演奏表現）**。

---

## 制作手順（5 ステップ）

### Step 1: 入口ルーティングと知覚・疎密目標の定義
- 既存プロジェクトへ組み込む場合、先に既存のオーディオコンテキスト・発火イベント・UI設定・CSP・破棄処理を確認し、既存構造を壊さない範囲を把握する。
- 依頼を 3 系統（`Physical-first` / `Perceptual-first` / `Composition-first`）に分類し、コードや物理式に入る前に **知覚目標** を言語化する（[知覚・UI美学・BGM疎密ガイド](./references/perceptual-composition.md) 参照）。
  - 例（機械）：巨大な質量 / 高い精密性 / 老朽化 / 高出力
  - 例（UI）：現代ミリタリーSFの硬質マイクロパルス（古典的レトロ通知音に寄せない）
  - 例（BGM）：静謐な格納庫なら「同時発音数少・音符密度低・無音/余韻割合高」を先に数値目標化する

### Step 2: 因果分解・モデル適用判定（知識プール照合 または 第一原理推論）
- **`Physical-first` の場合**：
  - 音を独立レイヤーの寄せ集めにせず、**因果グラフと共有制御変数**（例：`impactEnergy`, `rpm`, `torque`, `thickness`, `distance`）で現象を分解する。
  - [物理モデル適用条件マトリクス](./references/model-selection.md) を参照し、**対象の寸法・厚み・材質・境界条件に合うモデルか** を判定する（例：ロボットの厚手装甲に薄板モデルを誤適用しない）。
  - 知識プールに該当モデルがある場合は **`[Verified Model]`** として引用し、該当がない未知構造・架空SF機構は第一原理（質量・剛性・励起時間・減衰・放射経路）から仮説を組み立て **`[First-Principles Inference]`** として明記する。
- **`Perceptual-first` / `Composition-first` の場合**：
  - [知覚・UI美学・BGM疎密ガイド](./references/perceptual-composition.md) と [一次資料リスト](./references/sources.md) を参照し、時代性・ジャンル文法・疎密バランスを定義する。古典的 UI 論文は情報伝達構造の参考に留め、音色美学の丸写しを禁じる。

### Step 3: 音響推論サマリー確認ゲート（Human Alignment Gate — 一貫必須）
知識プールからの引用か第一原理推論かを問わず、**実装コードを書く前に必ず 5〜8 行の「音響推論サマリー（Acoustic Reasoning Brief）」を整理**し、認識のズレを潰す。

```markdown
- 系統 / 知覚目標: （例：Physical-first / 厚手複合装甲に高速弾が斜めに弾かれる硬質・低重心な跳弾）
- 対象構造・因果: （例：厚さ 80mm 硬化鋼 [Verified Model: Mindlin-Reissner 厚板思想] ＋ 超短接触 Hertz 衝撃 ＋ 表面擦過＋跳飛 [Inferred]）
- 共有制御変数: （例：impactVelocity, incidenceAngle, plateThickness, distance）
- 演出・疎密方針: （例：高域の金属耳障りを抑えつつ 120–400Hz の塊感と超短アタックを強調 / BGM なら同時発音上限・無音割合）
- 実行形態・出力先: （例：モード係数事前計算 → 事前PCM複数バリアント＋Web Audio 共有空間バス）
- 不確実性・確認点: （例：複合材内部減衰は仮説値。乾いた塊感寄りか、金属余韻長めか？）
```

- **対話モード（通常時）**：このサマリーをユーザーへ提示し、**「この物理認識・知覚目標・疎密方針で進めてよいか？」の合意を得てから** Step 4 へ進む。
- **自律・一括実行モード**（途中質問できないベンチマーク・バッチ実行時）：同じサマリーを必ず内部設計として確定し、コード内メタデータおよび納品報告の冒頭に明記して進む（人間が後から前提のズレを即座に特定・修正できるようにする）。

### Step 4: 純 DSP プリミティブ実装と 4 層統合
- [純 DSP プリミティブ設計カタログ](./references/dsp-primitives.md) を参考に、共有制御変数で駆動する DSP コア（Modal Resonator Bank / Transient Excitation / Time-varying Filtered Noise / Rotational Order / Digital Waveguide / Nonlinear / Procedural Residual 等）を実装する。
- 4 層（Physical / Perceptual / Artistic / Presentation）の役割を混ぜず、演出調整で物理の因果を破壊しない。
- 出力アダプタ（Web Audio API 等）の制約を守る：
  - `sampleRate` を固定値に決め打ちせず動的計算する。
  - `AudioWorkletProcessor.process()` 内での毎フレームアロケーション（GC スパイク）と `SharedArrayBuffer` 必須化を避ける。
  - ブラウザの Autoplay 制限および `file://` 直開き時のフォールバックを確保する。
  - 連打SEの同時発音数制限（ボイス管理）・微細パラメータ揺らぎ・バス分離（Master / BGM / SE / UI / Ambience）・終段ピーク保護を実装する。

### Step 5: 2 段階自動検証（Level 1 ＋ Level 2）と聴感テスト環境
納品前に以下 2 段階の自動数値検査と試聴環境を揃える（詳細は [知覚・UI美学・BGM疎密ガイド](./references/perceptual-composition.md)）。
- **Level 1（DSP 正常性）**：`NaN` / `Infinity` ゼロ、無音でないこと、クリッピングゼロ、DC オフセット抑制、ループ端点クリックゼロ、停止時の残響含めた完全消音。
- **Level 2（物理応答・知覚/疎密妥当性）**：
  - **パラメータ応答テスト**：共有制御変数を変えたとき期待通りに音響特徴が変化するか（例：厚み増加で減衰・支配帯域が変化、回転数2倍で次数ピークが追従、距離増大で高域とDRRが低下）。
  - **スペクトル・時間構造チェック**：帯域別減衰時間、スペクトル重心の時間推移、BGM のオンセット密度・無音/低密度区間の比率（盛りすぎ検知）。
- **聴感テスト環境**：音量一致（RMS / LUFS 揃え）で A/B 比較できる試聴手段を用意する。SE は単音・連打・最密同時発火、BGM はパート別 ON/OFF とソロ（S）切替を提供する。
- **納品報告**：Step 3 の音響推論サマリー、参照モデル／推論根拠、Level 1 / Level 2 検査結果、調整可能な制御変数、未確認点（実聴未実施の有無）を明記して渡す。
