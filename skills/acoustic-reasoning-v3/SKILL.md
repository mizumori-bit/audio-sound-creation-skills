---
name: acoustic-reasoning-v3
description: >-
  再生APIのノード構成ではなく「音の発生原因（物理・因果）」と「人間の知覚目標」を起点とし、
  パラメータの由来8分類（Measured/Derived/Calibrated/Literature/Estimated/Heuristic/Artistic/Unknown）を厳格管理しながら、
  既存OSS（Faust/STK/Brusverk/earshot/RP.Sound/SDT）から抽出した安定化DSPプリミティブと
  実行可能な自動監査スクリプト（物理段・ミックス段分離検証＋自動修正ループ）で高品質なSE・楽器・環境音・UI・BGMを制作する。
  Use when designing or synthesizing high-precision procedural SFX, physical modeling instruments, ambience, modern UI audio, or BGM with strict parameter provenance and automated acoustic auditing.
---

# Acoustic Reasoning v3 — 根拠管理・物理モデリング・自動監査ワークフロー

「物理的にそれっぽい説明を書いた後、肝心の係数を勘のマジックナンバーで埋めてしまう」問題と「自動検証の形骸化」を解消するための、プラットフォーム非依存サウンド制作手順。

---

## 基本設計原則

1. **3 系統の入口ルーティング（全音に物理を強制しない）**
   - **Physical-first**（物理SE・機械・爆発・環境・生楽器）：音の発生原因・材質・寸法・境界条件・エネルギー収支から導出する。
   - **Perceptual-first**（UI音・警告音・非現実的SF）：情報伝達構造と現代ジャンルの音色美学から設計する。
   - **Composition-first**（BGM・ジングル）：時間構造・和声・疎密（余白と引き算）から設計する。
2. **4 層分離と根拠（Provenance）の厳格管理**
   - **Physical**（物理現象）／**Perceptual**（Cartoonification・明瞭化）／**Artistic**（世界観・演出誇張・引き算）／**Presentation**（放射・遮蔽・空間・ミキシング）を分離する。
   - モデル選定の根拠と数値パラメータの根拠を混同せず、[parameter-provenance.md](./references/parameter-provenance.md) の **8 分類**（`Measured` / `Derived` / `Calibrated` / `Literature` / `Estimated` / `Heuristic` / `Artistic` / `Unknown`）で明示する。推定値や演出値を使うこと自体は禁止しないが、物理導出値であるかのように装うことを禁じる。
3. **再生基盤非依存コア ＋ 薄い出力アダプタ**
   - 音源コアは純粋な数値計算（DSP プリミティブ・Float32 PCM 生成）として設計し、Web Audio API 等は出力ドライバ・共有ミキサーとして使う（車輪の再発明はしない）。
   - **物理音源段（Dry / Unnormalized）** と **最終ミックス段（Limiter / Bus）** をコード上も検証上も必ず分離し、安易なピーク正規化で「物理入力エネルギーと出力音量の関係」を破壊しない。

---

## 制作手順（5 ステップ ＋ 自動修正ループ）

### Step 1: 入口ルーティング ＆ 知覚・疎密目標の定義
- 既存プロジェクトへ組み込む場合、先に既存のオーディオコンテキスト・イベント・CSP・破棄処理を確認する。
- 依頼を 3 系統へ分類し、[perceptual-composition.md](./references/perceptual-composition.md) を参考に知覚目標（または BGM の疎密プロフィール、UI のジャンル・時代性）を設計例に照らして設定する。

### Step 2: 因果分解・モデル適用判定 ＆ パラメータ導出
- [model-selection.md](./references/model-selection.md) で対象物の **材質 × 寸法 × 境界／支持条件 × 励起時間** を照合する（例：自由支持の厚い鐘と、多点剛結の複合装甲を混同しない）。
- 知識プールに該当モデルがあれば `[Verified Model]`、未知構造・架空SFは 6 質問プロトコルで第一原理推論し `[First-Principles Inference]` と明記する。
- [calibrated-physics-and-dsp.md](./references/calibrated-physics-and-dsp.md) の SI 物理定数・解析式・較正済み定数テーブルを用いて可能な限り `Derived` / `Calibrated` / `Literature` から数値を導出し、不足分のみ `Estimated` / `Heuristic` / `Artistic` として単位・適用条件・変更可能範囲とともに記録する。
- 音は独立レイヤーの寄せ集めにせず、**因果グラフ＋共有制御変数**（`impactVelocity`, `thickness`, `rpm`, `torque`, `distance` 等）で連動させる。

### Step 3: 音響推論サマリー確認ゲート（Human Alignment Gate — 一貫必須）
知識プールからの引用か第一原理推論かを問わず、実装前に 6〜10 行の **音響推論サマリー（＋軽量 JSON メタデータ）** を作成する。

```markdown
- 系統 / 知覚目標: （例：Physical-first / 厚手複合装甲の硬質・低重心な斜め跳弾）
- 対象構造・境界条件: （例：厚さ 80mm 硬化鋼＋制振裏打ち・多点剛結 [Verified Model: Mindlin-Reissner 厚板分散] ＋ Hertz 接触 ＋ 擦過・残差 [Inferred]）
- 共有制御変数: （例：plateThickness [m], impactVelocity [m/s], incidenceAngle [deg], effectiveLossFactor [-], distance [m]）
- 主要パラメータ由来: （例：E=200GPa/ρ=7850 [Literature], κ²=π²/12 [Derived], 複合制振 η_eff=0.055 [Estimated: 0.03..0.10], 3.5kHzディップ [Artistic]）
- 演出・疎密方針 / 実行形態: （例：Dry 物理段で入力速度比例を保持→共有 FDN 空間バス。事前モード計算＋PCM複数バリアント）
- 不確実性・確認点: （例：複合装甲の制振率 η_eff は推定値。乾いた塊感か、やや金属余韻を残すか？）
```

- **対話モード**：このサマリーをユーザーへ提示し、合意を得てから Step 4 へ進む。
- **自律・一括実行モード**（途中質問できないベンチマーク等）：同サマリーと軽量 JSON メタデータ（`provenance` 配列含む）をエンジン内の `meta` および納品報告の冒頭に必ず記録して進む。

### Step 4: 純 DSP プリミティブ実装 ＆ 必須の数値安全規律
- [calibrated-physics-and-dsp.md](./references/calibrated-physics-and-dsp.md) と [oss-audit-notes.md](./references/oss-audit-notes.md) の知見に基づき、決定論的成分（Modal / Waveguide / Order）＋ 確率成分（PhISEM / 乱流）＋ 手続き型残差（Procedural Residual）を共有制御変数で実装する。
- **必須の実装禁止事項（v2 監査から得た鉄則）**：
  1. **不連続リミッターの禁止**：`if (|x| > c) y = c * tanh(x / c)` のような $C^0$ / $C^1$ 不連続クリッパーは厳禁。必ず閾値 $t < c$ から傾き 1 で滑らか接続する $C^1$ 連続ソフトニー $y = \operatorname{sgn}(x)\left(t + (c-t)\tanh\left(\frac{|x|-t}{c-t}\right)\right)$ を使うこと。
  2. **物理音源段での無条件ピーク正規化の禁止**：速度・質量・距離を変えても音量が常に同じになる `normalizeStereo()` を物理段に適用しない。基準条件（例：`vel=1.0, dist=10m`）に対する**固定リファレンスゲイン**で設計し、物理入力エネルギーと出力レベルの関係を保存すること。
  3. **32-bit 桁落ち・発散対策**：長い $T_{60}$ のモード係数は Faust 式の `tanh(u/2)` 等で精度を保ち、導波管は位相遅延補償とループゲイン `< 1.0` 上限を強制する。
  4. **ブラウザ制約**：`sampleRate` 動的計算、GC スパイク回避、Autoplay・`file://` 直開き対応、`stopAll()` 時の残響テール含めた完全消音。

### Step 5: 実行可能監査ツールによる自動検証 ＋ 自動修正ループ
納品前に、同梱の共通監査スクリプト [scripts/audit-harness.js](./scripts/audit-harness.js) を用いて **Level 1 / Level 2 自動検証を実際に実行**し、固定文字列の自己申告ではなく実測 JSON レポートを生成する。

```text
音響推論 → モデル選択・数値導出 → DSP実装 → 監査スクリプト実行（Dry物理段 ＆ 最終Mix段）
     ↑                                                    │
     └────────── 問題特定（不連続 / 物理応答異常 / 過密）←┘
                 ※係数調整で治らない場合はモデル選択へ戻る
```

- **Level 1（DSP 正常性）**：NaN/Inf=0、クリップ=0、DC<0.003、**急峻な波形不連続（クリック/リミッター段差）異常なし**、48k/44.1k 互換、ループ連続性、停止後消音。
- **Level 2（物理応答・知覚/疎密妥当性）**：
  - **物理音源段（Dry）での非自己循環テスト**：速度増加→出力 RMS 単調増加（ピーク正規化で潰れていないこと）、材質・板厚・支持条件変更→帯域重心・帯域別減衰時間（T20/T30）が物理式から自然に応答すること、0.125ms 立ち上がり鋭さ（`sharp_db_ms`）、ステレオ幅・テール非相関性。
  - **BGM 疎密チェック**：オンセット密度、動的レンジ、低エネルギー余白比が Step 3 の目標範囲内か。
- **任意（Level 3）**：参照音源が提供された場合のみ、マルチ解像度ログメル距離・`excess_db`・オンセット差を比較較正する（参照音は必須にしない）。
- **納品報告**：Step 3 サマリー、パラメータ由来一覧、監査スクリプト実測結果、自動修正ループで直した点、未確認点（人間による実聴未実施の有無）を明記して渡す。

---

## リファレンス読み込み指針（必要なものだけ読む）

- パラメータ由来8分類・物理法則/経験則/演出の分離・v2監査の落とし穴 → [references/parameter-provenance.md](./references/parameter-provenance.md)
- 物理モデル適用条件・厚板 vs 薄板 vs 鐘・第一原理推論 → [references/model-selection.md](./references/model-selection.md)
- SI物理定数・吸音率表・解析導出式・安定化DSPプリミティブ・残差合成 → [references/calibrated-physics-and-dsp.md](./references/calibrated-physics-and-dsp.md)
- 知覚目標・現代UI設計軸・BGM疎密例・Level 1/2/3 評価指標 → [references/perceptual-composition.md](./references/perceptual-composition.md)
- 調査済み OSS 7件のソース監査・ライセンス・採否記録 → [references/oss-audit-notes.md](./references/oss-audit-notes.md)
- 実行可能な共通自動監査ライブラリ → [scripts/audit-harness.js](./scripts/audit-harness.js)
