# 既存 OSS 実ソースコード監査・ライセンス・採否ログ

v3 構築にあたり、対象 OSS 7 リポジトリの実コミット・実ソースコード・ライセンスを直接確認した技術監査記録。
**ライセンス遵守原則**：GPLv3（SDT）およびライセンス未記載リポジトリ（RP.Sound）からはコードの直接移植・機械的翻訳を禁止し、公開された物理式・理論・設計思想のみを独立実装する。

---

## 1. 調査サマリー（実測コミット・ライセンス・採否）

| OSS リポジトリ | 確認コミット（日付） | ライセンス | 採否判断 | 抽出した核心資産 |
| :--- | :--- | :--- | :---: | :--- |
| **`grame-cncm/faustlibraries`** (`physmodels.lib`) | `c0af0575` (2026-12-09) | LGPL-2.1 w/ Commercial Exception（個別関数 MIT / STK-4.3） | **採用（数式・安定化手法＋任意WASM連携）** | `modeFilter` の `tanh(u/2)` 高精度減衰係数、4次 Lagrange 導波管 `waveguideFd4`、2零点 `bridgeFilter`、物理長指定の `elecGuitar` / `nylonGuitar` 構造 |
| **`grame-cncm/faust`** (`tools/physicalModeling/mesh2faust`) | `a8727d91` (2026-12-14) | GPL / ツール別ライセンス | **参考のみ（オフライン研究オプション）** | 3D メッシュ→FEM→縮約モード出力の概念は有効だが、日常制作フローへの組み込みはツール負荷過大のため必須化しない |
| **`dickiepotter/RP.Sound`** | `fe9033cc` (2026-11-07) | **未記載（All Rights Reserved 相当）** | **思想・物理式・テスト手法のみ独立参照（コード移植禁止）** | SI 単位ハンドブック定数（8材質）、自由端棒厳密式、$\tau=1/(\pi f \eta)$、ストローハル則 $0.2 v/d$、**反自己循環の物理応答単体テスト (`PhysicsTests.cs`)** |
| **`joakimeriksson/brusverk`** | `69151521` (2026-11-15) | **Apache-2.0 / MIT デュアル** | **採用（建築音響定数表・機構設計・UI設計軸）** | 6オクターブ帯域の吸音率・散乱係数・壁面透過損失（質量則 +6dB/倍厚）表、`machines.rs` の幾何学由来リズム生成、`ui.rs` の調性・スケール・スタイル分離設計、`t60_coef` / 非対称 `slew` |
| **`Leonxlnx/earshot`** | `7a7f7c5c` (2026-11-20) | **MIT** | **採用（評価指標・残差分解・自動改善ループ思想）** | `fit/quality.py` のモデル非依存定量指標（マルチ解像度 mel、0.125ms 立ち上がり鋭さ `sharp_db_ms`、`excess_db`/`missing_db`、`side_db`/`tail_corr`、`floor`）、Sines→Modal→Spectral ハイブリッド残差分解、録音素材合成部は不採用 |
| **`SkAT-VG/SDT`** | `0509de41` (2024-03-27) | **GPLv3** | **理論・安定化思想のみ独立参照（コード移植禁止）** | `SDTResonators.c` の破片サイズスケーリング時のエネルギー保存（$v \leftarrow v\sqrt{m_{old}/m}$）、`SDTInteractors.c` の二分法による受動性（Passivity）保証ソルバー、Cartoonification 設計思想 |
| **`thestk/stk`** | `6aacd357` (2025-03-29) | **MIT-STK**（※一部導波管に歴史的特許注記あり、現在は満了済み多数） | **採用（純コード合成の安定化手法のみ）** | `Plucked.cpp` の位相遅延補償・発散防止 `loopGain < 1.0`・連続ピッキング加算注入、`ModalBar.cpp` の固定筐体モード表現と打点 `sin(nπ·pos)`（※`marmstk1.raw` 等の録音励起依存部は不採用） |

---

## 2. 主要ソースから抽出した具体的技術ノート

### A. Faust `physmodels.lib`（`faust_physmodels.lib` L640–775, L1700–1730, L5552）
- **桁落ち防止モードフィルター**：減衰係数 $r = e^{-u}$（$u = \frac{\ln 1000}{t_{60} \cdot f_s}$）で `1 - r` を直接引くと長い $T_{60}$ で 32-bit 精度が落ちるため、`t = tanh(0.5 * u)` から $1 - r = \frac{2t}{1+t}$ を計算する実装を採用。
- **導波管構造**：`waveguideFd4`（4次分数遅延）＋ `bridgeFilter`（2零点反射ローパス）により、高域の調律誤差と不自然な金属ノイズを回避。

### B. RP.Sound（`Material.cs`, `ModalBody.cs`, `PhysicsTests.cs`）
- **SI 単位物理導出の一貫性**：密度 $\rho$ [kg/m³]・ヤング率 $E$ [Pa]・損失係数 $\eta$ から、音速 $\sqrt{E/\rho}$、自由端棒固有周波数 $f_1 = \frac{(4.730)^2}{2\pi}\frac{h}{L^2}\sqrt{\frac{E}{12\rho}}$、モード比 `[1.0, 2.756, 5.404, 8.933, 13.345]`、減衰時定数 $\tau = \frac{1}{\pi f \eta}$ を完全導出。
- **物理応答単体テストの設計**：`SmallerObjectsRingHigher`, `StifferMaterialRingsHigher`, `HigherModesDieFaster`, `LossierMaterialDiesFaster`, `Impact_FasterIsLouder`（Dry 段での速度→音量関係保持）, `Impact_HarderStrikerIsBrighter`（2kHz HPF エネルギー比）, `Scrape_FasterScrapeHasEnergyHigherUp`, `Whoosh_CentreFollowsTheStrouhalLaw`。v3 の `scripts/audit-harness.js` にこの設計思想を独立実装で取り込んだ。

### C. Brusverk（`acoustics/material.rs`, `generators/machines.rs`, `generators/ui.rs`）
- **建築音響テーブル（Apache-2.0 / MIT）**：13表面材質の 6 オクターブ帯域吸音率・散乱係数、および 10壁面材質の基準厚み透過損失（質量則：厚み2倍で +6 dB、上限 80 dB）。
- **機械音のリズム原則**：`machines.rs` は「機械らしさは幾何学由来の一定リズムと、モーダル共鳴によるヒットごとの微細音色変化にある」と整理。車軸・歯車間隔と速度からクリック時刻を導出する。
- **UI キット設計**：`ui.rs` は Hz ハードコードを避け、キー・スケール・コードトーンと音色スタイルマクロを分離。さらに `EPS = 1e-3` オフセットで指数エンベロープを厳密ゼロ終端させてクリックを防ぐ。

### D. earshot（`docs/FIT.md`, `earshot/forge/fit/quality.py`）
- **ハイブリッド残差分解**：`sines`（決定論的トーン）→ `modal`（減衰共振）→ `spectral`（残差ノイズ）と、前段の決定論的成分を引いた残りに次層を当てることで、二重計上やステレオ幅の肥大化（+3 dB 問題）を防ぐ。
- **定量評価指標（MIT）**：特に **0.125 ms フレームでの立ち上がり鋭さ** `sharp_db_ms = 17.0 / rise_ms`（-20 dB → -3 dB 所要時間）と、余計なヒス・長すぎる尾を 100 dB 深度で捕まえる `excess_db`、残響テールの左右非相関 `tail_corr` を v3 の自動監査へ取り込んだ。

### E. SDT（`SDTResonators.c`, `SDTInteractors.c`）
- **サイズ変化時のエネルギー保存**：破片サイズ $s$ を変えるとき $u = \sqrt{s}$ で周波数 $\propto 1/u$・質量 $\propto s$ を更新し、速度状態に $\sqrt{m_{\text{old}}/m}$ を掛けて不自然な音量爆発を防ぐ。
- **受動性（Passivity）保証**：2物体間の非線形衝突力で総エネルギー $E = \frac{1}{2}(kp^2 + mv^2)$ が増加した場合、二分法で力を制限して発散を防ぐ（リアルタイム物理衝突 DSP の安定化指針として独立活用）。

### F. STK（`Plucked.cpp`, `ModalBar.cpp`）
- **導波管安定化**：`delay = sr / f - loopFilter.phaseDelay(f)` の正確な位相遅延補償、`loopGain < 1.0` の強制上限、再ピッキング時にバッファを全消去せず加算ブレンドしてクリックを防ぐ手法を採用。
- **固定共鳴モード**：基本ピッチに追従しない筐体・フレーム共鳴（負の比率指定相当）をモーダルバンクに混ぜる設計を採用。
