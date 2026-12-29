import type { QuizScene } from "@qe/content";
import type { ReactNode } from "react";

/**
 * Ilustrações das cartas sem foto da cidade. Desenho próprio, igual para todos os destinos. O terço de
 * baixo fica sob o texto da carta: o assunto mora no meio.
 */

const INK = "#2a1f1a";
const CREAM = "#fdf3e1";
const CLAY = "#c4552b";
const GOLD = "#f0b045";

const Sky = ({ from, to, id }: { from: string; to: string; id: string }) => (
  <>
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={from} />
        <stop offset="1" stopColor={to} />
      </linearGradient>
    </defs>
    <rect width="400" height="560" fill={`url(#${id})`} />
  </>
);
const Stars = () => (
  <g fill="#fff" opacity=".8">
    {[[50, 60, 2], [110, 110, 1.5], [170, 45, 2], [250, 80, 1.5], [320, 50, 2.5], [360, 130, 1.5], [30, 170, 1.5], [215, 140, 1.5]].map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />)}
  </g>
);
const Steam = ({ x, y }: { x: number; y: number }) => (
  <g fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" opacity=".6">
    {[-36, 0, 36].map((d) => <path key={d} d={`M${x + d} ${y}c-16-20 16-32 0-54`} />)}
  </g>
);

const SCENES: Record<QuizScene, ReactNode> = {
  carro: (
    <>
      <Sky id="s-carro" from="#f6b26b" to="#fbe3bd" />
      <circle cx="290" cy="130" r="44" fill="#fff3cf" />
      <path d="M0 260 90 190l70 40 90-70 150 90v310H0z" fill="#5d7f63" />
      <path d="M0 310c120-30 280-30 400 0v250H0z" fill="#8a5a3c" />
      <path d="M150 560 192 306h16l52 254z" fill="#d9b48c" opacity=".7" />
      <g transform="translate(76 216)">
        <path d="M8 92c0-26 14-38 40-40 14-34 36-50 76-50s64 18 80 50c28 2 40 14 40 40v18H8z" fill={CLAY} />
        <path d="M66 52c10-22 26-34 50-34v34zM128 18c26 0 44 12 56 34h-56z" fill="#dff1f5" />
        <path d="M8 88h236v10H8z" fill={INK} opacity=".25" />
        <circle cx="26" cy="74" r="9" fill="#fff3cf" />
        <circle cx="62" cy="112" r="27" fill={INK} /><circle cx="62" cy="112" r="12" fill="#d8d2c8" />
        <circle cx="190" cy="112" r="27" fill={INK} /><circle cx="190" cy="112" r="12" fill="#d8d2c8" />
        <rect x="84" y="-18" width="78" height="20" rx="5" fill="#6b4a34" /><rect x="98" y="-34" width="44" height="17" rx="4" fill={GOLD} />
      </g>
    </>
  ),
  cachoeira: (
    <>
      <Sky id="s-cach" from="#8fd0d3" to="#d7efe4" />
      <path d="M0 120c50-30 100-20 140 20v420H0zM400 110c-50-30-100-20-140 30v420h140z" fill="#3e6b4a" />
      <path d="M40 170c40-20 80 0 100 30v360H30zM370 160c-50-20-90 10-110 40v360h120z" fill="#5a5148" />
      <path d="M140 150h120l14 220H126z" fill="#e8f8fb" />
      <g stroke="#a9dbe6" strokeWidth="7" strokeLinecap="round"><path d="M166 164v180M196 160v200M228 164v176M248 180v150" /></g>
      <ellipse cx="200" cy="390" rx="190" ry="52" fill="#3aa0ad" />
      <ellipse cx="200" cy="376" rx="104" ry="22" fill="#fff" opacity=".75" />
      <circle cx="292" cy="352" r="17" fill="#8a5a3c" /><path d="M264 398c4-28 52-28 56 0z" fill="#8a5a3c" />
      <path d="M276 347c2-18 32-18 34 0z" fill={INK} />
    </>
  ),
  orgao: (
    <>
      <Sky id="s-org" from="#2b1a3d" to="#6b2f2f" />
      <path d="M60 560V210C60 110 130 50 200 50s140 60 140 160v350z" fill="#3b2027" />
      <path d="M80 330h240v90H80z" fill="#7d3f22" /><path d="M70 318h260v18H70z" fill={GOLD} />
      {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => {
        const h = 210 - Math.abs(4 - i) * 26;
        return <g key={i}><rect x={92 + i * 24.5} y={318 - h} width="18" height={h} rx="9" fill={GOLD} /><rect x={96 + i * 24.5} y={318 - h + 8} width="4" height={h - 16} rx="2" fill="#fff0c4" /><rect x={95 + i * 24.5} y="280" width="12" height="12" rx="6" fill="#4a2418" /></g>;
      })}
      <path d="M110 356h180v16H110z" fill={CREAM} />
      {[...Array(11)].map((_, i) => <rect key={i} x={122 + i * 15} y="356" width="7" height="10" fill={INK} />)}
      <g fill={GOLD}><path d="M36 130v44a11 9 0 1 1-6-8v-40l34-8v42a11 9 0 1 1-6-8v-28zM346 100v40a11 9 0 1 1-6-8V96z" /></g>
    </>
  ),
  lanterna: (
    <>
      <Sky id="s-lan" from="#101b3b" to="#2e3f6b" /><Stars />
      <circle cx="312" cy="96" r="34" fill="#f7eec8" /><circle cx="326" cy="86" r="30" fill="#17234a" />
      <path d="M0 290l60-40 60 40v270H0zM280 280l64-44 56 38v286H280z" fill="#0c142b" />
      <g fill={GOLD}><rect x="38" y="306" width="26" height="36" rx="3" /><rect x="326" y="300" width="26" height="36" rx="3" /></g>
      <circle cx="200" cy="268" r="118" fill={GOLD} opacity=".16" /><circle cx="200" cy="268" r="76" fill={GOLD} opacity=".24" />
      <path d="M176 196a24 24 0 0 1 48 0" fill="none" stroke="#d9c7a3" strokeWidth="7" />
      <path d="M160 214h80l-14-20h-52z" fill="#5e4630" /><path d="M164 214h72l-8 100h-56z" fill="#ffd77a" /><path d="M154 314h92v16h-92z" fill="#5e4630" />
      <path d="M200 300c-26-10-20-38 0-62 20 24 26 52 0 62z" fill="#ff8a34" /><path d="M200 298c-12-6-10-20 0-34 10 14 12 28 0 34z" fill="#fff3c4" />
      <path d="M58 214c0-40 56-40 56 0v52l-14-10-14 12-14-12-14 10z" fill="#fff" opacity=".85" /><g fill={INK}><circle cx="78" cy="216" r="4.5" /><circle cx="95" cy="216" r="4.5" /></g>
    </>
  ),
  panela: (
    <>
      <Sky id="s-pan" from="#f3c98b" to="#e79a5b" />
      <Steam x={140} y={176} /><Steam x={272} y={196} />
      <path d="M30 300h340v260H30z" fill="#b5492a" /><path d="M20 288h360v28H20z" fill="#7a2f1c" />
      <path d="M130 350a70 60 0 0 1 140 0v80H130z" fill={INK} />
      <path d="M200 424c-44-6-40-44-14-62 2 14 10 16 12 4 2-12-2-20 6-30 6 20 40 40 34 66-2 14-18 22-38 22z" fill="#ff8a34" /><path d="M200 422c-20-4-18-22 0-38 18 16 20 34 0 38z" fill="#ffe08a" />
      <path d="M74 214h132v56a22 22 0 0 1-22 22H96a22 22 0 0 1-22-22z" fill="#3b3533" /><path d="M66 206h148v14H66z" fill="#57504d" /><path d="M54 226h22v12H54zM204 226h22v12h-22z" fill="#57504d" />
      <path d="M92 206c4-18 28-14 32-6 6-14 30-12 34 0 10-8 28-6 30 6z" fill="#7fae52" />
      <path d="M236 238h84v34a20 20 0 0 1-20 20h-44a20 20 0 0 1-20-20z" fill="#8d5b3a" /><path d="M228 230h100v12H228z" fill="#a8714b" /><ellipse cx="278" cy="230" rx="36" ry="9" fill="#5b2f1a" />
    </>
  ),
  jantar: (
    <>
      <Sky id="s-jan" from="#3d1626" to="#8a2f35" />
      <circle cx="200" cy="170" r="130" fill={GOLD} opacity=".16" />
      <path d="M0 340h400v220H0z" fill="#f6e7d3" /><path d="M0 340h400v16H0z" fill="#e2cba9" />
      <rect x="190" y="210" width="20" height="130" rx="4" fill={CREAM} /><path d="M200 208c-18-8-14-28 0-46 14 18 18 38 0 46z" fill="#ffb648" /><path d="M200 204c-8-4-6-14 0-22 6 8 8 18 0 22z" fill="#fff6d6" /><path d="M172 334h56v12h-56z" fill={GOLD} />
      {[88, 312].map((x) => <g key={x}><path d={`M${x - 34} 196h68c4 50-12 72-34 72s-38-22-34-72z`} fill="#fff" opacity=".32" /><path d={`M${x - 33} 222h66c-2 30-14 44-33 44s-31-14-33-44z`} fill="#b3203c" /><path d={`M${x} 266v70`} stroke="#fff" strokeOpacity=".7" strokeWidth="6" /><ellipse cx={x} cy="338" rx="28" ry="6" fill="#fff" opacity=".75" /></g>)}
      <ellipse cx="200" cy="400" rx="96" ry="30" fill="#fff" /><ellipse cx="200" cy="397" rx="66" ry="19" fill="#eadfce" /><path d="M164 394c10-24 60-26 72 0-14 12-58 12-72 0z" fill={CLAY} /><circle cx="214" cy="384" r="8" fill="#7fae52" />
    </>
  ),
  moedas: (
    <>
      <Sky id="s-moe" from="#bfe3cf" to="#7fc1a3" />
      <ellipse cx="200" cy="372" rx="140" ry="18" fill={INK} opacity=".15" />
      <path d="M140 340h30v34h-30zM236 340h30v34h-30z" fill="#d97a86" />
      <ellipse cx="200" cy="276" rx="118" ry="86" fill="#f29aa5" /><path d="M118 214 112 170l48 24z" fill="#d97a86" />
      <ellipse cx="96" cy="282" rx="24" ry="28" fill="#f7b8bf" /><circle cx="89" cy="276" r="4.5" fill="#b0525f" /><circle cx="89" cy="290" r="4.5" fill="#b0525f" />
      <circle cx="140" cy="250" r="8" fill={INK} /><path d="M316 262c26-10 30 20 10 20" fill="none" stroke="#d97a86" strokeWidth="8" strokeLinecap="round" />
      <path d="M176 200h64" stroke="#b0525f" strokeWidth="9" strokeLinecap="round" />
      <g><circle cx="208" cy="142" r="36" fill={GOLD} /><circle cx="208" cy="142" r="26" fill="#ffd77a" /><path d="M208 126v32M218 132c-14-8-24 4-10 10s6 18-12 10" fill="none" stroke="#a86a12" strokeWidth="5" strokeLinecap="round" /></g>
      <circle cx="296" cy="112" r="20" fill={GOLD} /><circle cx="122" cy="104" r="15" fill={GOLD} />
    </>
  ),
  refugio: (
    <>
      <Sky id="s-ref" from="#f7c98f" to="#fbe9cd" />
      <path d="M0 200c60-60 130-50 200-10s140 0 200-40v410H0z" fill="#8fb08a" /><path d="M0 270c80-50 180-30 400 0v290H0z" fill="#5f8f63" /><path d="M0 356c100-30 300-30 400 0v204H0z" fill="#3e6b4a" />
      {[[56, 330, 1], [104, 350, .75], [330, 326, 1.1], [286, 352, .7]].map(([x, y, s]) => <g key={x} transform={`translate(${x} ${y}) scale(${s})`}><path d="M-6 0h12v34H-6z" fill="#6b4a34" /><path d="M0-96 40 6H-40z" fill="#2f5a3d" /></g>)}
      <path d="M146 290h110v84H146z" fill="#a8714b" /><path d="M132 294 200 226l70 68z" fill="#7a2f1c" /><rect x="188" y="324" width="28" height="50" rx="2" fill="#4a2c1b" /><rect x="156" y="310" width="22" height="22" fill="#ffe08a" /><rect x="226" y="310" width="22" height="22" fill="#ffe08a" />
      <path d="M228 246v-26h14v38z" fill="#5d3a2a" /><path d="M235 212c-12-14 14-20 2-38" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" opacity=".7" />
    </>
  ),
  banheira: (
    <>
      <Sky id="s-ban" from="#f7d9cf" to="#eab8a6" />
      <rect x="120" y="60" width="160" height="150" rx="80" fill="#a9d6dc" /><path d="M126 164c40-40 60 10 90-20 24-22 44-6 60 8-4 36-36 58-76 58s-66-18-74-46z" fill="#6fa077" />
      <path d="M0 370h400v190H0z" fill="#c98a72" />
      <path d="M70 392l-12 30M330 392l12 30" stroke={GOLD} strokeWidth="13" strokeLinecap="round" />
      <path d="M44 276h312c0 78-28 124-90 124H134c-62 0-90-46-90-124z" fill="#fff" /><path d="M36 264h328v20H36z" rx="10" fill={CREAM} />
      <g fill="#fff"><circle cx="100" cy="256" r="24" /><circle cx="134" cy="240" r="30" /><circle cx="176" cy="250" r="26" /><circle cx="214" cy="238" r="30" /><circle cx="254" cy="252" r="24" /><circle cx="70" cy="262" r="14" /></g>
      <g fill="#fff" opacity=".75"><circle cx="160" cy="190" r="10" /><circle cx="194" cy="172" r="7" /><circle cx="120" cy="184" r="6" /></g>
      <path d="M318 264v-62c0-22 34-22 34 0v8" fill="none" stroke={GOLD} strokeWidth="12" strokeLinecap="round" />
    </>
  ),
  piscina: (
    <>
      <Sky id="s-pis" from="#8fd3e8" to="#d9f3f6" />
      <circle cx="78" cy="96" r="38" fill="#fff3cf" /><path d="M0 214c90-60 170-20 240-44s120-6 160 14v90H0z" fill="#6fa077" />
      <path d="M0 262h400v298H0z" fill="#efe0c6" /><path d="M30 300h340l30 260H0z" fill="#2ba3bd" />
      <g fill="none" stroke="#c9f1f5" strokeWidth="7" strokeLinecap="round" opacity=".8"><path d="M50 340q16-12 32 0t32 0M270 336q16-12 32 0t32 0M60 420q16-12 32 0t32 0M290 414q16-12 32 0t32 0" /></g>
      <ellipse cx="200" cy="362" rx="74" ry="38" fill={CLAY} /><ellipse cx="200" cy="358" rx="38" ry="17" fill="#2ba3bd" />
      <g fill="none" stroke={CREAM} strokeWidth="17"><path d="M144 340l24 12M256 340l-24 12M156 388l20-16M244 388l-20-16" /></g>
      <path d="M306 270V150" stroke="#8a5a3c" strokeWidth="9" /><path d="M226 172c10-60 150-60 160 0z" fill={CLAY} /><path d="M280 129c-14 10-18 26-20 43h46v-46zM306 126v46h30c-2-20-10-36-30-46z" fill={CREAM} />
    </>
  ),
  lareira: (
    <>
      <Sky id="s-lar" from="#4a2f2a" to="#6e4534" />
      <path d="M56 170h288v230H56z" fill="#9c5b41" /><g stroke="#7c4532" strokeWidth="5"><path d="M56 216h288M56 262h52M292 262h52M56 308h52M292 308h52M56 354h52M292 354h52M130 170v46M200 170v46M270 170v46M84 216v46M316 216v46M84 308v46M316 308v46" /></g>
      <path d="M36 148h328v28H36z" fill="#5d3a2a" /><path d="M108 400V286c0-60 184-60 184 0v114z" fill="#1d1210" />
      <circle cx="200" cy="342" r="110" fill="#ff8a34" opacity=".18" />
      <path d="M200 390c-66-6-58-64-20-92 2 20 16 22 18 6 2-20-4-34 10-50 8 32 62 62 52 100-4 22-30 36-60 36z" fill="#ff7a2a" /><path d="M200 390c-32-6-28-36 0-62 28 26 32 56 0 62z" fill="#ffd35c" />
      <path d="M140 384l118 18M260 384l-118 18" stroke="#6b4a34" strokeWidth="17" strokeLinecap="round" /><path d="M0 408h400v152H0z" fill="#3a231d" />
      <rect x="76" y="104" width="24" height="44" rx="4" fill={CREAM} /><path d="M88 102c-8-4-6-14 0-22 6 8 8 18 0 22z" fill={GOLD} /><path d="M286 148c0-34 44-34 44 0z" fill="#6fa077" /><rect x="292" y="130" width="32" height="18" fill={CLAY} />
    </>
  ),
  cachorro: (
    <>
      <Sky id="s-dog" from="#fbe0a6" to="#f3bf72" />
      <path d="M0 380c120-30 280-30 400 0v180H0z" fill="#6fa077" />
      <path d="M120 400c-8-90 20-140 80-140s88 50 80 140z" fill="#a8683c" /><path d="M166 400c-4-60 10-96 34-96s38 36 34 96z" fill="#f6dfbf" />
      <path d="M112 128c-36 4-46 80-26 112 20 8 40-20 44-60zM288 128c36 4 46 80 26 112-20 8-40-20-44-60z" fill="#7a4526" />
      <path d="M118 176c0-56 36-82 82-82s82 26 82 82c0 62-36 100-82 100s-82-38-82-100z" fill="#b87545" /><path d="M200 96c18 20 18 60 14 80h-28c-4-20-4-60 14-80z" fill="#f6dfbf" />
      <ellipse cx="200" cy="220" rx="44" ry="38" fill="#f6dfbf" /><ellipse cx="200" cy="200" rx="17" ry="12" fill={INK} /><path d="M200 212v12M180 226c6 10 34 10 40 0" fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" /><path d="M190 233h22v14a11 11 0 0 1-22 0z" fill="#e8717d" />
      <circle cx="162" cy="170" r="10" fill={INK} /><circle cx="238" cy="170" r="10" fill={INK} /><circle cx="165" cy="167" r="3" fill="#fff" /><circle cx="241" cy="167" r="3" fill="#fff" />
      <path d="M144 270c30 20 82 20 112 0l4 18c-34 20-86 20-120 0z" fill={CLAY} /><circle cx="200" cy="304" r="12" fill={GOLD} />
    </>
  ),
  casa: (
    <>
      <Sky id="s-casa" from="#9fd0e6" to="#e6f3ee" />
      <path d="M0 220c80-70 150-30 220-50s130-10 180 20v370H0z" fill="#6fa077" /><path d="M0 376h400v184H0z" fill="#b89a78" />
      <path d="M50 226h300v160H50z" fill="#fffaf0" /><path d="M50 366h300v20H50z" fill="#2f6fa3" />
      <path d="M28 232 76 160h248l48 72z" fill={CLAY} /><g stroke="#9c3f1d" strokeWidth="5"><path d="M92 164 70 230M134 164l-14 66M176 164l-6 66M224 164l6 66M266 164l14 66M308 164l22 66" /></g>
      <path d="M174 270h52v116h-52z" fill="#2f6fa3" /><path d="M182 280h16v98h-16zM202 280h16v98h-16z" fill="#4d8fc4" />
      {[82, 264].map((x) => <g key={x}><rect x={x} y="264" width="56" height="62" fill="#2f6fa3" /><rect x={x + 7} y="271" width="42" height="48" fill="#dff1f5" /><path d={`M${x + 28} 271v48M${x + 7} 295h42`} stroke="#2f6fa3" strokeWidth="4" /><path d={`M${x - 4} 326h64v12h-64z`} fill="#7a4526" /><circle cx={x + 10} cy="324" r="8" fill="#e8717d" /><circle cx={x + 28} cy="321" r="9" fill={GOLD} /><circle cx={x + 46} cy="324" r="8" fill="#e8717d" /></g>)}
    </>
  ),
  churrasco: (
    <>
      <Sky id="s-chu" from="#f6b98b" to="#d86f4a" />
      <Steam x={200} y={190} />
      <path d="M130 356 96 460M270 356l34 104M200 366v90" stroke={INK} strokeWidth="12" strokeLinecap="round" />
      <path d="M66 264h268c0 74-54 108-134 108S66 338 66 264z" fill="#3b3533" /><path d="M54 248h292v20H54z" fill="#6a625e" />
      <path d="M90 262h220" stroke="#ff8a34" strokeWidth="8" />
      <g stroke="#d9c7a3" strokeWidth="6" strokeLinecap="round"><path d="M70 226h250M90 202h250" /></g>
      {[[108, 226, "#8a3b22"], [150, 226, "#7fae52"], [186, 226, "#8a3b22"], [230, 226, GOLD], [268, 226, "#8a3b22"], [128, 202, "#8a3b22"], [172, 202, GOLD], [210, 202, "#8a3b22"], [252, 202, "#7fae52"], [292, 202, "#8a3b22"]].map(([x, y, c]) => <rect key={`${x}`} x={(x as number) - 15} y={(y as number) - 12} width="30" height="24" rx="8" fill={c as string} />)}
    </>
  ),
  moto: (
    <>
      <Sky id="s-mot" from="#e9d3b0" to="#c99f6d" />
      <path d="M0 372h400v188H0z" fill="#7a5a43" /><circle cx="200" cy="230" r="150" fill="#fff" opacity=".22" />
      {[98, 302].map((x) => <g key={x}><circle cx={x} cy="322" r="54" fill="none" stroke={INK} strokeWidth="15" /><circle cx={x} cy="322" r="10" fill={INK} /><path d={`M${x - 46} 322h92M${x} 276v92M${x - 33} 289l66 66M${x + 33} 289l-66 66`} stroke={INK} strokeWidth="2.5" /></g>)}
      <path d="M98 322 158 250h92l52 72M158 250l36 82h60l-4-82M302 322 270 206" fill="none" stroke="#8f2b1d" strokeWidth="13" strokeLinejoin="round" strokeLinecap="round" />
      <path d="M162 240c10-30 80-34 98-4-6 24-86 26-98 4z" fill="#b3301c" /><path d="M92 238c10-14 56-12 66 2-10 12-56 12-66-2z" fill="#5b2f1a" /><circle cx="216" cy="306" r="30" fill="#a7a19a" /><circle cx="216" cy="306" r="14" fill="#6a625e" />
      <path d="M270 206l-32-10M270 206l20-14" stroke={INK} strokeWidth="9" strokeLinecap="round" /><circle cx="290" cy="226" r="17" fill={GOLD} /><path d="M190 344h-92" stroke="#c9c2b8" strokeWidth="11" strokeLinecap="round" />
    </>
  ),
};

export function Scene({ name, className }: { name: QuizScene; className?: string }) {
  return (
    <svg viewBox="0 0 400 560" preserveAspectRatio="xMidYMid slice" aria-hidden className={className}>
      {SCENES[name]}
    </svg>
  );
}
