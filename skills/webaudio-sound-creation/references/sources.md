# 一次資料・参考資料リスト

音作りや DSP 実装の前に、対象の物理構造・スペクトル・合成アルゴリズムを確認するための分野別リファレンス。
特定の1冊に固執せず、作る音の性質に合わせて適切な一次資料・実測データを参照する。

---

## 1. 物理SE・環境音・プロシージャルオーディオ

衝撃・破壊・摩擦・流体（風・水・炎）・機械・巨大構造物など、録音に頼らず物理現象から音を分解・再構築する際の一次資料。

- **Andy Farnell, *Designing Sound* (MIT Press)**
  - 物理現象の分解から DSP ブロック設計までを網羅したプロシージャルオーディオの標準教科書。風・雨・炎・爆発・機械・エンジン・足音・SF音などの構造設計に有用。
- **Sound Design Toolkit (SDT) — 論文群・モデル解説**
  - 剛体衝撃（モーダル）、粒状崩落（crumbling）、摩擦（scraping / rolling / stick-slip）、流体（泡・流れ・空力）などの物理ベース合成モデルとパラメータ設計。
- **Perry R. Cook, *Real Sound Synthesis for Interactive Applications* (A K Peters / CRC Press)**
  - インタラクティブ音響・ゲーム向けのモーダル合成、ウェーブガイド、確率的粒状合成（PhISEM）などの実装教科書。
- **Julius O. Smith III, *Physical Audio Signal Processing* (CCRMA, Stanford University)**
  - 弦（Karplus-Strong / 導波管）・管楽器・打楽器・遅延線・物理モデルの無料公開オンライン専門書。
- **Kees van den Doel & Dinesh K. Pai, *Modal Synthesis for Vibrating Objects* 関連論文**
  - 材質（金属・木・石・ガラス等）の共振モード比・減衰と打点制御の数理モデル。

---

## 2. シンセサイザー・楽器音色・電子音合成

リード、ベース、パッド、ドラムマシン、鍵盤・管弦楽器の再現、および高品位なオシレーター／フィルター実装の資料。

- **Gordon Reid, *Sound On Sound: Synth Secrets* (連載アーカイブ)**
  - 減算合成・FM・ドラム・ブラス・ストリングス・ピアノ・オルガン等の音色合成を系統立てて解説した定番シリーズ。
- **Vadim Zavalishin, *The Art of VA Filter Design* (Native Instruments)**
  - Zero-Delay Feedback（ZDF）フィルターや非線形サチュレーション付きラダーフィルターなど、アナログモデリングフィルター実装の決定版（無料公開PDF）。
- **John M. Chowning, *The Synthesis of Complex Audio Spectra by Means of Frequency Modulation* (JAES, 1973)**
  - FM / PM 合成におけるキャリア・モジュレータ比（Ratio）と変調指数（Modulation Index）による倍音制御の原論文。
- **Miller Puckette, *The Theory and Technique of Electronic Music* (World Scientific / オンライン公開)**
  - 電子音楽のデジタル信号処理・オシレーター・変調・時間制御の体系書。
- **Julius O. Smith III, *Spectral Audio Signal Processing* (CCRMA, Stanford University)**
  - FFT、スペクトル解析、Sinusoidal + Residual（SMS）分解、参照音解析の基礎理論。

---

## 3. 空間音響・リバーブ・伝播・建築音響

霧・屋外・格納庫・室内などの距離感、残響の艶、空気減衰、立体定位を設計する際の資料。

- **Jon Dattorro, *Effect Design, Part 1: Reverberator and Other Filters* (JAES, 1997)**
  - 変調付きオールパスとディレイラインによる高品位プレート／空間リバーブの標準アルゴリズム。
- **Jean-Marc Jot / Sebastian J. Schlecht による FDN（Feedback Delay Network）研究群**
  - Hadamard 行列・Householder 反射・周波数依存減衰を用いた高密度で自然なステレオリバーブ設計。
- **ISO 9613-1（屋外音響伝播における空気吸収減衰）**
  - 距離・周波数・温度・湿度に応じた高域減衰（dB/100m）の国際規格。遠景の爆発や環境音の距離感に有用。
- **ISO 354 / ASTM C423（建築・表面材料の吸音率測定規格）**
  - コンクリート・木材・ガラス・雪・水面などの周波数帯域別吸音特性の基準。

---

## 4. ダイナミクス・ミキシング・マスタリング・ゲーム音楽

音圧、クリアな抜け、乱戦時の音割れ防止、およびゲーム状態に連動する作曲・編曲の資料。

- **Dimitrios Giannoulis, Michael Massberg & Joshua D. Reiss, *Digital Dynamic Range Compressor Design — A Tutorial and Analysis* (JAES, 2012)**
  - スムーズなコンプレッサーや先読み（Lookahead）リミッターを DSP / AudioWorklet で実装するための標準リファレンス。
- **Udo Zölzer (ed.), *DAFX: Digital Audio Effects* (Wiley)**
  - サチュレーション、EQ、モジュレーション、空間処理、ダイナミクス、ピッチ・タイム処理のアルゴリズム実装集。
- **ITU-R BS.1770 / EBU R128**
  - 知覚ラウドネス（LUFS）とトゥルーピーク（dBTP）の国際測定基準。音量一致の A/B 比較やヘッドルーム設計の指針。
- **Winifred Phillips, *A Composer's Guide to Game Music* (MIT Press)**
  - ステムの重ね合わせ（Vertical Remixing）や区間遷移（Horizontal Resequencing）など、インタラクティブなゲームBGM設計の実践書。

---

## 5. Web Audio API / AudioWorklet 一次仕様と実装パターン

ブラウザ上での正確なタイミング制御・スレッド設計・制約回避のための公式資料。

- **W3C Web Audio API Specification / MDN Web Audio API**
  - 標準ノード（`PannerNode` HRTF、`BiquadFilterNode`、`WaveShaperNode`、`AudioParam` オートメーション等）の仕様一次情報。
- **Chris Wilson, *A Tale of Two Clocks* (web.dev)**
  - JavaScript タイマーと Web Audio ハードウェアクロックを組み合わせた先読み（Lookahead）スケジューリングの定番手法。
- **Chrome for Developers, *Enter AudioWorklet* / *AudioWorklet Design Pattern***
  - オーディオスレッドでの GC 回避、リングバッファ、パラメータ通信など実戦的な実装パターン。
