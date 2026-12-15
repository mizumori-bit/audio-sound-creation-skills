# 一次資料・参考資料リスト（Acoustic Reasoning 版）

音の発生原因（物理モデル）・知覚設計・純 DSP 実装・編曲と疎密設計の裏付けを取るための一次資料リファレンス。
**重要**：すべての資料を無条件に適用せず、[model-selection.md](./model-selection.md) の適用条件と [perceptual-composition.md](./perceptual-composition.md) の時代性・疎密ルールに照らして取捨選択する。

---

## 1. 物理モデリング・接触・厚板／薄板・プロシージャルオーディオ

- **Andy Farnell, *Designing Sound* (MIT Press)**
  - 物理現象の因果分解から DSP ブロック設計までを体系化したプロシージャルオーディオの標準書。流体・爆発・機械・エンジン・足音・SF音に有用。
- **Davide Rocchesso & Federico Fontana, *The Sounding Object* (2003) / Sound Design Toolkit (SDT)**（[GitHub](https://github.com/SkAT-VG/SDT) / [Docs](https://skat-vg.github.io/SDT/)）
  - 物理現象をそのまま計算せず、聴覚上重要な特徴を抽出・強調する **Cartoonification（物理のデフォルメ）** の原典と、衝突・摩擦・流体・機械モデル群。
- **Raymond D. Mindlin, *Influence of Rotatory Inertia and Shear on Flexural Motions of Isotropic, Elastic Plates* (*Journal of Applied Mechanics*, ASME, 1951) / Eric Reissner (1945)**
  - せん断変形と回転慣性を考慮した **Mindlin–Reissner 厚板振動理論** の原典。厚手装甲や剛性の高い構造板に薄板モデルを誤適用しないための物理基準。
- **Changxi Zheng & Doug L. James, *Toward High-Quality Modal Contact Sound* (SIGGRAPH 2011, Cornell)**
  - 接触・摩擦・微小衝突（チャタリング）と振動エネルギー交換を扱う高品質モーダル接触音の原論文。
- **D. Brandon Lloyd, Nikunj Raghuvanshi & Naga K. Govindaraju, *Sound Synthesis for Impact Sounds in Video Games* (Microsoft Research, 2011)**
  - ゲーム実戦（*Crackdown 2*）へ導入されたモーダル衝撃音＋**残差信号（Residual）** 合成の実証研究。完全コード生成における Procedural Residual 層の設計根拠。
- **Perry R. Cook, *Real Sound Synthesis for Interactive Applications* (A K Peters / CRC Press)**
  - モーダル合成、デジタル導波管、確率的粒状合成（PhISEM）の実装教科書。
- **Julius O. Smith III, [*Physical Audio Signal Processing*](https://ccrma.stanford.edu/~jos/pasp/) (CCRMA, Stanford University)**
  - 弦（デジタル導波管）・管楽器・打楽器・遅延線・物理モデルの無料公開オンライン専門書。
- **Kees van den Doel & Dinesh K. Pai, *Modal Synthesis for Vibrating Objects* 関連論文**
  - 共振モード比・減衰・打点制御の数理モデル（※薄板近似の適用範囲に注意）。

---

## 2. 材質知覚・心理音響学・聴覚情景分析

- **Bruno L. Giordano & Stephen McAdams, *Material identification of real impact sounds: Effects of size variation in steel, glass, wood, and plexiglass plates* (*JASA*, 2006)**
  - 材質知覚が内部減衰だけでなく**物体サイズ・絶対周波数・持続時間**に強く依存することを示した重要論文。寸法と材質をセットで推論する根拠。
- **Hugo Fastl & Eberhard Zwicker, *Psychoacoustics: Facts and Models* (Springer, 3rd ed. 2007)**
  - 臨界帯域（Bark）、ラウドネス、シャープネス、ラフネス、同時・時間マスキングの数理モデル決定版。
- **Brian C. J. Moore, *An Introduction to the Psychology of Hearing* (Brill) / Glasberg & Moore (*Hearing Research*, 1990)**
  - 聴覚フィルター（ERB）と周波数選択性・マスキングの基礎。
- **ISO 226:2023（等ラウドネスレベル曲線） / ISO 532-1・532-2・532-3:2023（心理音響ラウドネス算出規格）**
  - 小音量時の帯域バランス補正、3–4 kHz の聴覚感度ピーク配慮、時間変動音のラウドネス評価基準。
- **Albert S. Bregman, *Auditory Scene Analysis* (MIT Press, 1990)**
  - 多層音の融合と分離（共通オンセット・調和性・空間位置）の原典。
- **Reinier Plomp & Willem J. M. Levelt, *Tonal Consonance and Critical Bandwidth* (*JASA*, 1965)**
  - 臨界帯域の約 1/4 で最大化する感覚的不協和（ラフネス）の原論文。
- **Ernst Terhardt (*JASA*, 1974) / Erik Larsen & Ronald M. Aarts, *Audio Bandwidth Extension* (Wiley, 2004)**
  - 欠如基音（Missing Fundamental）による小型スピーカー向け低音知覚増強の一次資料。
- **John M. Grey (1977) / Stephen McAdams et al. (1995), *Timbre Space* 関連論文**
  - 音色知覚を支配する主要軸（アタック時間・スペクトル重心・時間的スペクトル変動）。
- **Jens Blauert (*Spatial Hearing*) / Ruth Y. Litovsky et al. (*JASA*, 1999, 先行音効果) / Pavel Zahorik et al. (*Acta Acustica*, 2005, 距離知覚・DRR)**
  - 方向定位・先行音効果（ハース効果）・遠近知覚の一次資料。

---

## 3. 楽器音響学・声（フォルマント）・シンセ・編曲

- **Neville H. Fletcher & Thomas D. Rossing, *The Physics of Musical Instruments* (Springer, 2nd ed. 1998)**
  - 弦・管・打楽器・鍵盤・共鳴胴の振動モード、放射特性、インハーモニシティの決定版。
- **Jürgen Meyer, *Acoustics and the Performance of Music* (Springer, 5th ed. 2009) / Joe Wolfe et al., [*UNSW Music Acoustics*](https://newt.phys.unsw.edu.au/music/)**
  - 楽器ごとの実測スペクトル、フォルマント帯域、放射指向性パターン。
- **Gunnar Fant (1960) / Dennis H. Klatt (*JASA*, 1980) / Peterson & Barney (1952) / Hillenbrand et al. (1995) / Xavier Rodet (*CMJ*, 1984, FOF) / Johan Sundberg (1987)**
  - ソース・フィルタ理論、Klatt フォルマント合成、母音フォルマント統計、FOF 歌唱合成、シンガーズフォルマント。
- **Gordon Reid, [*Sound On Sound: Synth Secrets*](https://www.soundonsound.com/series/synth-secrets) / John M. Chowning (*JAES*, 1973, FM) / Miller Puckette ([UCSD 公開版](http://msp.ucsd.edu/techniques.htm))**
  - 電子音合成・FM・変調理論の体系書。
- **Samuel Adler, *The Study of Orchestration* / Justin London, *Hearing in Time* (Oxford, 2nd ed. 2012)**
  - 帯域配置・ダブリング・余白の編曲理論と、グルーヴ・マイクロタイミングの音楽認知研究。

---

## 4. 空間音響・ダイナミクス・ゲーム設計・UI・アクセシビリティ

- **Jon Dattorro, [*Effect Design, Part 1*](https://ccrma.stanford.edu/~dattorro/EffectDesignPart1.pdf) (JAES, 1997) / Jot & Schlecht (FDN 研究群) / ISO 9613-1（空気吸収） / ISO 354・ASTM C423（吸音率）**
  - 高密度アルゴリズムリバーブ、大気高域減衰、表面吸音特性の一次基準。
- **Dimitrios Giannoulis et al. (*JAES*, 2012, コンプ／リミッター) / Udo Zölzer (*DAFX*) / [ITU-R BS.1770](https://www.itu.int/rec/R-REC-BS.1770) / [EBU R128](https://tech.ebu.ch/publications/r128)**
  - ダイナミクス実装、LUFS ラウドネス、ヘッドルーム設計。
- **Karen Collins (*Game Sound*) / Stevens & Raybould (*Game Audio Implementation*) / Winifred Phillips & Michael Sweet / Audiokinetic Wwise ([HDR Audio](https://www.audiokinetic.com/en/library/edge/?source=Help&id=understanding_hdr))**
  - ゲームオーディオのイベント駆動・優先度ボイス管理・HDR 動的ミキシング・インタラクティブ BGM 設計。
- **[*The Sonification Handbook*](https://sonification.de/handbook/download/) (2011) / William W. Gaver (1986, Auditory Icons) / Meera M. Blattner et al. (1989, Earcons)**
  - **※用途限定**：情報伝達・階層構造・認知負荷低減の理論として参照する。音色そのものを 1980年代風に模倣せず、現代ジャンルの美学へ翻訳すること。
- **[W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/)（1.4.2 / 1.4.7） / [Xbox Accessibility Guidelines](https://learn.microsoft.com/en-us/gaming/accessibility/guidelines) / [Game Accessibility Guidelines](https://gameaccessibilityguidelines.com/)**
  - 自動再生制御、独立ボリューム、前景／背景 20 dB 分離、視覚キュー併用などの公式基準。

---

## 5. 純 DSP アルゴリズム ＆ 出力アダプタ（Web Audio / AudioWorklet）

- **Robert Bristow-Johnson, [*Audio EQ Cookbook*](https://www.w3.org/TR/audio-eq-cookbook/) (W3C Note) / Andrew Simper (Cytomic), [*Linear Trapezoidal Integrated SVF*](https://cytomic.com/?q=technical-papers) / Vadim Zavalishin, *The Art of VA Filter Design***
  - Biquad 係数公式、高速変調耐性の高い SVF、ZDF / TPT 非線形フィルターの決定版。
- **Julius O. Smith III, [*Introduction to Digital Filters*](https://ccrma.stanford.edu/~jos/filters/) & [*Spectral Audio Signal Processing*](https://ccrma.stanford.edu/~jos/sasp/) (CCRMA)**
  - デジタルフィルター安定性、FFT、スペクトル解析、Sinusoidal + Residual 分解。
- **Vesa Välimäki & Antti Huovilainen (*IEEE SPM*, 2007, PolyBLEP) / Esqueda et al. ([DAFx-16](https://dafx.de/paper-archive/2016/), PolyBLAMP) / Parker, Zavalishin & Le Bivic ([DAFx-16](https://dafx.de/paper-archive/2016/), ADAA)**
  - オシレーターおよび非線形ウェーブシェイピングのエイリアシング抑制原論文群。
- **Laakso et al. (*IEEE SPM*, 1996, 分数遅延) / Olli Niemitalo ([yehar.com](https://yehar.com/), 多項式補間) / F. J. Harris (1978, 窓関数) / Lipshitz et al. (1992, 量子化とディザ)**
  - 導波管の精密調律、高品質リサンプリング、FFT 窓関数、ディザリング。
- **[W3C Web Audio API](https://www.w3.org/TR/webaudio/) / [MDN Web Audio API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API) / Chris Wilson, [*A Tale of Two Clocks*](https://web.dev/articles/audio-scheduling) / Chrome [*Enter AudioWorklet*](https://developer.chrome.com/blog/audio-worklet) & [*Design Pattern*](https://developer.chrome.com/blog/audio-worklet-design-pattern)**
  - ブラウザ向け出力アダプタ・先読みスケジューリング・オーディオスレッド設計の公式一次仕様。
