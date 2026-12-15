# 一次資料・参考資料リスト

音作りや DSP 実装の前に、対象の物理構造・スペクトル・合成アルゴリズム・聴覚特性を確認するための分野別リファレンス。
特定の1冊に固執せず、作る音の性質に合わせて適切な一次資料・実測データを参照する。

---

## 目的別の逆引きガイド

| 作りたい音・解決したい課題 | まず参照する一次資料 | 該当章 |
| :--- | :--- | :---: |
| **打撃・破壊・金属・木・ガラス・足音** | Farnell (*Designing Sound*), SDT, van den Doel & Pai (Modal Synthesis), Cook (PhISEM) | 1 |
| **風・雨・水・炎・エンジン・機械音** | Farnell (*Designing Sound*), SDT（流体・摩擦・空力モデル） | 1 |
| **爆発・遠景SE・屋外／室内の距離感** | ISO 9613-1（空気吸収）, ISO 354 / ASTM C423（吸音率）, Zahorik et al.（距離知覚・DRR） | 4, 5 |
| **アナログ風シンセ・ベース・リード・歪み** | *Synth Secrets*, Zavalishin (ZDF), Simper (SVF), Välimäki (PolyBLEP), Esqueda (BLAMP), Parker et al. (ADAA) | 2, 8 |
| **生楽器の再現（弦・管・打楽器・ピアノ）** | Fletcher & Rossing, Jürgen Meyer, UNSW Music Acoustics, Smith (*PASP*), Laakso et al.（分数遅延） | 1, 3, 8 |
| **声・コーラス・クリーチャー・音声風UI音** | Fant, Klatt (1980), Peterson & Barney / Hillenbrand, Rodet (FOF), Sundberg（シンガーズフォルマント） | 3 |
| **UIサウンド・操作音・通知音・状態伝達** | *The Sonification Handbook*, Gaver (Auditory Icons), Blattner et al. (Earcons) | 7 |
| **リバーブ・立体定位・ステレオの広がり** | Dattorro (1997), Jot / Schlecht (FDN), Blauert (*Spatial Hearing*), Litovsky et al.（先行音効果） | 4, 5 |
| **多層SEの融合・乱戦時のBGM/SE分離・聴き疲れ対策** | Bregman (*ASA*), Fastl & Zwicker, ISO 226:2023, Glasberg & Moore (ERB), Plomp & Levelt | 5 |
| **小型スピーカー（PC／スマホ）での低音感強化** | Terhardt (1974), Larsen & Aarts (*Audio Bandwidth Extension* / 欠如基音) | 5 |
| **BGM作曲・編曲・グルーヴ・インタラクティブ遷移** | Adler / Rimsky-Korsakov（オーケストレーション）, London (*Hearing in Time*), Phillips / Sweet | 3, 6, 7 |
| **ゲーム音響システム・ボイス管理・動的ミキシング（HDR）** | Collins (*Game Sound*), Stevens & Raybould, Wwise HDR / Voice Limiting 概念 | 7 |
| **音割れ防止・コンプ／リミッター・A/B音量一致** | Giannoulis et al. (2012), DAFX, ITU-R BS.1770 / EBU R128, ISO 532-1〜3 | 5, 6 |
| **オーディオ・アクセシビリティ（音量分離・自動再生・視覚併用）** | W3C WCAG 2.2 (1.4.2 / 1.4.7), Xbox Accessibility Guidelines (XAG), Game Accessibility Guidelines | 7 |
| **参照音解析（FFT）・スペクトル比較・WAV出力** | Smith (*SASP*), Harris (1978, 窓関数), Grey / McAdams (*Timbre Space*), Lipshitz et al.（ディザ） | 2, 5, 8 |
| **Web Audio タイミング精度・AudioWorklet 設計** | W3C / MDN Web Audio, *A Tale of Two Clocks*, *Enter AudioWorklet* / *Design Pattern*, *Audio EQ Cookbook* | 8, 9 |

---

## 1. 物理SE・環境音・プロシージャルオーディオ

衝撃・破壊・摩擦・流体（風・水・炎）・機械・巨大構造物など、録音に頼らず物理現象から音を分解・再構築する際の一次資料。

- **Andy Farnell, *Designing Sound* (MIT Press)**
  - 物理現象の分解から DSP ブロック設計までを網羅したプロシージャルオーディオの標準教科書。風・雨・炎・爆発・機械・エンジン・足音・SF音などの構造設計に有用。
- **Sound Design Toolkit (SDT) — 論文群・モデル解説**（[GitHub](https://github.com/SkAT-VG/SDT) / [Docs](https://skat-vg.github.io/SDT/)）
  - 剛体衝撃（モーダル）、粒状崩落（crumbling）、摩擦（scraping / rolling / stick-slip）、流体（泡・流れ・空力）などの物理ベース合成モデルとパラメータ設計。
- **Perry R. Cook, *Real Sound Synthesis for Interactive Applications* (A K Peters / CRC Press)**
  - インタラクティブ音響・ゲーム向けのモーダル合成、ウェーブガイド、確率的粒状合成（PhISEM）などの実装教科書。
- **Julius O. Smith III, [*Physical Audio Signal Processing*](https://ccrma.stanford.edu/~jos/pasp/) (CCRMA, Stanford University)**
  - 弦（Karplus-Strong / 導波管）・管楽器・打楽器・遅延線・物理モデルの無料公開オンライン専門書。
- **Kees van den Doel & Dinesh K. Pai, *Modal Synthesis for Vibrating Objects* 関連論文**
  - 材質（金属・木・石・ガラス等）の共振モード比・減衰と打点制御の数理モデル。

---

## 2. シンセサイザー・楽器音色・電子音合成

リード、ベース、パッド、ドラムマシン、鍵盤・管弦楽器の再現、および高品位なオシレーター／フィルター実装の資料。

- **Gordon Reid, [*Sound On Sound: Synth Secrets*](https://www.soundonsound.com/series/synth-secrets) (連載アーカイブ)**
  - 減算合成・FM・ドラム・ブラス・ストリングス・ピアノ・オルガン等の音色合成を系統立てて解説した定番シリーズ。
- **Vadim Zavalishin, *The Art of VA Filter Design* (Native Instruments)**
  - Zero-Delay Feedback（ZDF）フィルターや非線形サチュレーション付きラダーフィルターなど、アナログモデリングフィルター実装の決定版（無料公開PDF）。
- **John M. Chowning, *The Synthesis of Complex Audio Spectra by Means of Frequency Modulation* (JAES, 1973)**
  - FM / PM 合成におけるキャリア・モジュレータ比（Ratio）と変調指数（Modulation Index）による倍音制御の原論文。
- **Miller Puckette, [*The Theory and Technique of Electronic Music*](http://msp.ucsd.edu/techniques.htm) (World Scientific / オンライン公開)**
  - 電子音楽のデジタル信号処理・オシレーター・変調・時間制御の体系書。
- **Julius O. Smith III, [*Spectral Audio Signal Processing*](https://ccrma.stanford.edu/~jos/sasp/) (CCRMA, Stanford University)**
  - FFT、スペクトル解析、Sinusoidal + Residual（SMS）分解、参照音解析の基礎理論。

---

## 3. 楽器音響学・声（フォルマント）・編曲とリズム

生楽器の物理構造・指向性・倍音バランス、人の声やクリーチャー音声のフォルマント合成、および厚みとグルーヴのある編曲を行うための一次資料。

- **Neville H. Fletcher & Thomas D. Rossing, *The Physics of Musical Instruments* (Springer, 2nd ed. 1998)**
  - 弦・管・打楽器・鍵盤・共鳴胴の振動モード、放射特性、非調和性（ピアノ弦のインハーモニシティ、鐘・シンバルの固有振動比等）を物理・数理から網羅した楽器音響学の決定版。
- **Jürgen Meyer, *Acoustics and the Performance of Music* (Springer, 5th ed. 2009)**
  - 楽器ごとの周波数スペクトル、主要フォルマント帯域、放射指向性パターン、アンサンブルでの音響バランスを実測データ付きでまとめた古典的名著。合成楽器の EQ・空間定位設計に直結。
- **Joe Wolfe et al., [*UNSW Music Acoustics*](https://newt.phys.unsw.edu.au/music/)（University of New South Wales 公開資料群）**
  - 管楽器・弦楽器・声道・音階・共鳴インピーダンスの実測解説とスペクトル資料を無料公開する一次リソース。
- **Gunnar Fant, *Acoustic Theory of Speech Production* (Mouton, 1960) / Dennis H. Klatt, *Software for a cascade/parallel formant synthesizer* (*JASA*, 1980)**
  - ソース・フィルタ理論と、縦続・並列フォルマント共振器＋声門音源＋摩擦ノイズによる Klatt フォルマント合成の原典。Web Audio の複数 `BiquadFilterNode` 構成でコーラス・母音パッド・クリーチャー鳴き声・音声風UI音を合成する直接的な設計図。
- **Gordon E. Peterson & Harold L. Barney (*JASA*, 1952) / James Hillenbrand et al., *Acoustic characteristics of American English vowels* (*JASA*, 1995)**
  - 男声・女声・児童の母音フォルマント周波数（F1, F2, F3）および時間変化の実測統計データ。母音フィルター設定や声道スケーリング（体格・性別・生物感の演出）の基準。
- **Xavier Rodet, *Time-Domain Formant-Wave-Function Synthesis* (*Computer Music Journal*, 1984) / Johan Sundberg, *The Science of the Singing Voice* (Northern Illinois University Press, 1987)**
  - IRCAM の歌唱合成アルゴリズム **FOF（CHANT）** の原論文と、オーケストラ伴奏の中で声が抜ける **シンガーズフォルマント（2.5–3 kHz 帯の F3–F5 クラスタリング）** を解明した歌声音響学の決定版。
- **Samuel Adler, *The Study of Orchestration* (W. W. Norton, 4th ed. 2016) / Nikolai Rimsky-Korsakov, *Principles of Orchestration***
  - 各楽器の音域・レジスター別の音色変化・倍音ブレンド・ダブリング・帯域配置の標準教科書。シンセやプロシージャル楽器で厚みと透明感を両立した BGM を編曲するための基礎。
- **Justin London, *Hearing in Time: Psychological Aspects of Musical Meter* (Oxford University Press, 2nd ed. 2012)**
  - 拍節知覚、テンポの知覚限界、グルーヴとマイクロタイミング（人間的な揺らぎ・スウィング）の音楽認知研究。機械的すぎるシーケンサー演奏から脱却するための理論的裏付け。

---

## 4. 空間音響・リバーブ・伝播・建築音響

霧・屋外・格納庫・室内などの距離感、残響の艶、空気減衰、立体定位を設計する際の資料。

- **Jon Dattorro, [*Effect Design, Part 1: Reverberator and Other Filters*](https://ccrma.stanford.edu/~dattorro/EffectDesignPart1.pdf) (JAES, 1997 / CCRMA PDF)**
  - 変調付きオールパスとディレイラインによる高品位プレート／空間リバーブの標準アルゴリズム。
- **Jean-Marc Jot / Sebastian J. Schlecht による FDN（Feedback Delay Network）研究群**
  - Hadamard 行列・Householder 反射・周波数依存減衰を用いた高密度で自然なステレオリバーブ設計。
- **ISO 9613-1（屋外音響伝播における空気吸収減衰）**
  - 距離・周波数・温度・湿度に応じた高域減衰（dB/100m）の国際規格。遠景の爆発や環境音の距離感に有用。
- **ISO 354 / ASTM C423（建築・表面材料の吸音率測定規格）**
  - コンクリート・木材・ガラス・雪・水面などの周波数帯域別吸音特性の基準。

---

## 5. 心理音響学・聴覚知覚（ラウドネス・マスキング・音色・空間知覚）

物理波形が「人間の耳にどう聴こえるか」を前提に、帯域の棲み分け・聴き疲れ防止・小スピーカーでの低音感・多層SEの融合と分離・定位と距離感を設計するための一次資料。

- **Hugo Fastl & Eberhard Zwicker, *Psychoacoustics: Facts and Models* (Springer, 3rd ed. 2007)**
  - 心理音響学の決定版。臨界帯域（Bark）、ラウドネス、シャープネス（耳に刺さる鋭さ）、ラフネス（ざらつき）、変動強度、同時・時間マスキングを数理モデル付きで網羅。聴き疲れしないSE・シンセ設計の基礎。
- **Brian C. J. Moore, *An Introduction to the Psychology of Hearing* (Brill)**
  - 聴覚フィルター、周波数選択性、時間分解能、マスキング、ピッチ知覚を体系化した聴覚心理学の定番教科書。
- **ISO 226:2023（等ラウドネスレベル曲線 / Normal equal-loudness-level contours）**
  - 周波数と音圧レベルに対する知覚音量（phon）の国際規格。小音量時の低域・超高域の聴こえにくさや、3–4 kHz 付近の聴覚感度ピークを踏まえた帯域バランス設計の基準。
- **ISO 532-1 / ISO 532-2 / ISO 532-3:2023（心理音響ラウドネス算出規格）**
  - Zwicker 法（532-1）および Moore-Glasberg / Schlittenlacher 法（532-2 / 532-3）による定常音・時間変動音の知覚ラウドネス（sone）算出基準。衝撃音や連打SEの瞬間的なうるささ評価や音量一致 A/B 比較の根拠。
- **Brian R. Glasberg & Brian C. J. Moore, *Derivation of auditory filter shapes from notched-noise data* (*Hearing Research*, 1990)**
  - 人間の聴覚フィルター帯域幅を表す **ERB（Equivalent Rectangular Bandwidth）** スケールの原論文。マスキング回避、マルチバンド処理、帯域分割の周波数基準に有用。
- **Albert S. Bregman, *Auditory Scene Analysis: The Perceptual Organization of Sound* (MIT Press, 1990)**
  - 聴覚情景分析（ASA）の原典。共通オンセット・調和性・空間位置によって複数の音が「ひとつの音に融合するか／別々の音として分離するか」を体系化。多層レイヤーSEの一体感と、乱戦時のBGM・SE分離設計に直結。
- **Reinier Plomp & Willem J. M. Levelt, *Tonal Consonance and Critical Bandwidth* (*JASA*, 1965)**
  - 臨界帯域の約1/4の周波数差で感覚的不協和（ラフネス／うなり）が最大化する原論文。和音ボイシング、デチューン量、金属音・不穏なSE・歪みの濁り制御の根拠。
- **Ernst Terhardt, *Pitch, consonance, and harmony* (*JASA*, 1974) / Erik Larsen & Ronald M. Aarts, *Audio Bandwidth Extension* (Wiley, 2004)**
  - 欠如基音（Missing Fundamental / 仮想ピッチ）理論と、それを応用した心理音響ベース増強（非線形倍音付加）。ノートPCやスマホ等の小型スピーカーで 80 Hz 以下の低音感を成立させる Web オーディオ設計の重要資料。
- **John M. Grey (1977) / Stephen McAdams et al. (1995), *Timbre Space* 関連論文（*JASA* 1977 / *Psychological Research* 1995）**
  - 音色知覚空間を多次元尺度構成法で実証した原論文群。音色弁別を支配する主要軸（アタック立ち上がり時間、スペクトル重心、時間的スペクトル変動）の根拠。
- **Jens Blauert, *Spatial Hearing* (MIT Press, rev. ed. 1997) / Ruth Y. Litovsky et al., *The precedence effect* (*JASA*, 1999) / Pavel Zahorik et al., *Auditory distance perception in humans* (*Acta Acustica united with Acustica*, 2005)**
  - 空間聴覚の三本柱。ITD / ILD / HRTF による方向定位、先行音効果（ハース効果・第1波面の法則）による初期反射とステレオ拡張、および距離知覚キュー（音量・直接音対残響音比 DRR・高域減衰）の一次資料。

---

## 6. ダイナミクス・ミキシング・マスタリング・ゲーム音楽

音圧、クリアな抜け、乱戦時の音割れ防止、およびゲーム状態に連動する作曲・編曲の資料。

- **Dimitrios Giannoulis, Michael Massberg & Joshua D. Reiss, *Digital Dynamic Range Compressor Design — A Tutorial and Analysis* (JAES, 2012)**
  - スムーズなコンプレッサーや先読み（Lookahead）リミッターを DSP / AudioWorklet で実装するための標準リファレンス。
- **Udo Zölzer (ed.), *DAFX: Digital Audio Effects* (Wiley)**
  - サチュレーション、EQ、モジュレーション、空間処理、ダイナミクス、ピッチ・タイム処理のアルゴリズム実装集。
- **[ITU-R BS.1770](https://www.itu.int/rec/R-REC-BS.1770) / [EBU R128](https://tech.ebu.ch/publications/r128)**
  - 知覚ラウドネス（LUFS）とトゥルーピーク（dBTP）の国際測定基準。音量一致の A/B 比較やヘッドルーム設計の指針。
- **Winifred Phillips, *A Composer's Guide to Game Music* (MIT Press)**
  - ステムの重ね合わせ（Vertical Remixing）や区間遷移（Horizontal Resequencing）など、インタラクティブなゲームBGM設計の実践書。

---

## 7. ゲームオーディオ実務・UIサウンド・アクセシビリティ

ブラウザゲームや Web アプリの実戦運用で不可欠となる、操作音・通知音の設計、同時発音・優先度・動的ミキシングの実装思想、および多様な聴覚環境へ配慮するための一次資料・公式ガイドライン。

- **Thomas Hermann, Andy Hunt & John G. Neuhoff (eds.), [*The Sonification Handbook*](https://sonification.de/handbook/download/) (Logos Verlag, 2011 / 無料公開 PDF)**
  - 国際コミュニティ ICAD による非音声 UI オーディオ（ソニフィケーション・Auditory Display）の決定版ハンドブック。Auditory Icons・Earcons・パラメータマッピング等の専門章を網羅。
- **William W. Gaver, *Auditory Icons: Using Sound in Computer Interfaces* (*Human-Computer Interaction*, 1986)**
  - 現実の物理メタファー（スイッチの噛み合い、紙・木・金属の接触など）で UI イベントを直感的に伝える **Auditory Icons** の原論文。
- **Meera M. Blattner, Denise A. Sumikawa & Robert M. Greenberg, *Earcons and Icons: Their Structure and Common Design Principles* (*Human-Computer Interaction*, 1989)**
  - 抽象的な音高・リズム・音色モチーフの組み合わせで階層・状態・成功／失敗・警告を体系化する **Earcons** の原論文。
- **Karen Collins, *Game Sound: An Introduction to the History, Theory, and Practice of Video Game Music and Sound Design* (MIT Press, 2008)**
  - ダイジェティック（世界内の音）／ノンダイジェティック（UI・BGM）の分類や、動的・インタラクティブ音響の理論的基盤を体系化した標準書。
- **Richard Stevens & Dave Raybould, *Game Audio Implementation* (Focal Press, 2015) / Michael Sweet, *Writing Interactive Music for Video Games* (Addison-Wesley, 2014)**
  - ボイス数制限、優先度制御、動的ミキシング、空間トリガー、および状態遷移ベースの適応型 BGM 実装を扱うゲームオーディオ実務の定番書。
- **Audiokinetic Wwise 公式設計概念（[*Understanding HDR Audio*](https://www.audiokinetic.com/en/library/edge/?source=Help&id=understanding_hdr) / Voice Limiting / Virtual Voices）**
  - 素の Web Audio で自前実装する際にもそのまま応用できる、商用ゲーム標準の「ダイナミックレンジ窓（HDR）による重要音の自動押し出し」と同時発音数管理の設計思想。
- **[W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/)（1.4.2 Audio Control / 1.4.7 Low or No Background Audio）**
  - Web 標準の音声アクセシビリティ規格。3秒を超える音声の独立停止・音量調整（Level A）、および重要音声と背景音の 20 dB 差確保・背景音オフ切替（Level AAA）の基準。
- **[Microsoft Xbox Accessibility Guidelines (XAGs)](https://learn.microsoft.com/en-us/gaming/accessibility/guidelines)（XAG 103 / 104 / 105） / [Game Accessibility Guidelines](https://gameaccessibilityguidelines.com/)（Audio セクション）**
  - ゲーム音声アクセシビリティの業界標準ガイドライン。音単独に依存しない視覚・触覚キューの併用、Master / BGM / SE / UI / Voice の独立ボリューム＆ミュート、字幕・方向性視覚化、明瞭な音色弁別とモノラル／バイノーラル配慮を体系化。

---

## 8. 純 JS DSP / AudioWorklet 核心アルゴリズム（フィルター・エイリアシング対策・補間・窓関数）

標準ノードの限界を超えて AudioWorklet や事前合成 DSP を自前実装する際、音質劣化（折り返し雑音・数値発散・ピッチずれ・量子化ノイズ）を防ぐための基礎アルゴリズム一次資料。

- **Robert Bristow-Johnson, [*Cookbook Formulae for Audio Equalizer Biquad Filter Coefficients*](https://www.w3.org/TR/audio-eq-cookbook/)（*Audio EQ Cookbook* / W3C Note）**
  - LPF / HPF / BPF / Notch / APF / Peaking / Shelf の Biquad フィルター係数公式。W3C Web Audio `BiquadFilterNode` の設計基盤でもあり、純 JS / AudioWorklet で独自 EQ・フィルターを実装する際の標準リファレンス。
- **Andrew Simper (Cytomic), [*Linear Trapezoidal Integrated State Variable Filter (SVF)* 技術論文群](https://cytomic.com/?q=technical-papers)**
  - 台形積分（Trapezoidal Integration）による状態変数フィルター（SVF）。標準 Biquad と異なりカットオフ周波数を高速モジュレーションしても発散・クリックしにくく、32-bit 浮動小数点環境でも数値安定性と自己発振精度に優れる。
- **Julius O. Smith III, [*Introduction to Digital Filters with Audio Applications*](https://ccrma.stanford.edu/~jos/filters/) (CCRMA, Stanford University)**
  - IIR / FIR フィルター、位相応答、極・零点配置、DC ブロッカー、安定性解析を網羅した無料公開オンライン専門書。
- **Vesa Välimäki & Antti Huovilainen, *Antialiasing Oscillators in Subtractive Synthesis* (*IEEE Signal Processing Magazine*, 2007) / *Oscillator and Filter Algorithms for Virtual Analog Synthesis* (*Computer Music Journal*, 2006)**
  - **PolyBLEP（Polynomial Bandlimited Step）**・DPW・バンドリミットウェーブテーブル等のオシレーター折り返し雑音低減アルゴリズムの標準サーベイ。AudioWorklet で低負荷かつ澄んだノコギリ波・矩形波を生成する必携資料。
- **Fabián Esqueda, Vesa Välimäki & Stefan Bilbao, *Rounding Corners with BLAMP* ([DAFx-16 Archive](https://dafx.de/paper-archive/2016/), 2016)**
  - **PolyBLAMP（Band-Limited Ramp）** の原論文。三角波・ハードクリップ・折れ線波形の「傾きの不連続（角）」から生じるエイリアシングを軽量な多項式補正で抑制する手法。
- **Julian D. Parker, Vadim Zavalishin & Efflam Le Bivic, *Reducing the Aliasing of Nonlinear Waveshaping Using Continuous-Time Convolution* ([DAFx-16 Archive](https://dafx.de/paper-archive/2016/), 2016)**
  - **ADAA（Antiderivative Antialiasing / 原始関数アンチエイリアシング）** の原論文。高倍率オーバーサンプリングの CPU 負荷を抑えつつ、AudioWorklet 内のサチュレーション・ディストーション・ウェーブシェイパーのエイリアシングを大幅に低減する手法。
- **Timo I. Laakso, Vesa Välimäki, Matti Karjalainen & Unto K. Laine, *Splitting the Unit Delay: Tools for Fractional Delay Filter Design* (*IEEE Signal Processing Magazine*, 1996) / Olli Niemitalo, [*Polynomial Interpolators for High-Quality Resampling of Oversampled Audio*](https://yehar.com/) (2001)**
  - 分数遅延フィルター（Lagrange / Thiran オールパス）と高精度多項式補間（Hermite / B-spline / オーバーサンプリング併用）の定番一次資料。Karplus-Strong 弦の精密ピッチ調律、コーラス・フランジャー、ピッチシフト、ウェーブテーブル読み出しに直結。
- **Fredric J. Harris, *On the Use of Windows for Harmonic Analysis with the Discrete Fourier Transform* (*Proceedings of the IEEE*, 1978)**
  - Hann・Hamming・Blackman-Harris・Kaiser 等の窓関数のサイドローブ特性と周波数分解能を比較した決定版。参照音解析（FFT）、STFT、グラニュラー合成のグレイン窓設計の基礎。
- **Stanley P. Lipshitz, Robert A. Wannamaker & John Vanderkooy, *Quantization and Dither: A Theoretical Survey* (*JAES*, 1992)**
  - 量子化誤差、TPDF ディザリング、ノイズシェーピングの理論的総説。`OfflineAudioContext` からの 16-bit WAV 書き出し時の音質保護や、意図的なローファイ／ビットクラッシュ表現の設計に有用。

---

## 9. Web Audio API / AudioWorklet 一次仕様と実装パターン

ブラウザ上での正確なタイミング制御・スレッド設計・制約回避のための公式資料。

- **[W3C Web Audio API Specification](https://www.w3.org/TR/webaudio/) / [MDN Web Audio API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API)**
  - 標準ノード（`PannerNode` HRTF、`BiquadFilterNode`、`WaveShaperNode`、`AudioParam` オートメーション等）の仕様一次情報。
- **Chris Wilson, [*A Tale of Two Clocks*](https://web.dev/articles/audio-scheduling) (web.dev)**
  - JavaScript タイマーと Web Audio ハードウェアクロックを組み合わせた先読み（Lookahead）スケジューリングの定番手法。
- **Chrome for Developers, [*Enter AudioWorklet*](https://developer.chrome.com/blog/audio-worklet) / [*AudioWorklet Design Pattern*](https://developer.chrome.com/blog/audio-worklet-design-pattern)**
  - オーディオスレッドでの GC 回避、リングバッファ、パラメータ通信など実戦的な実装パターン。
