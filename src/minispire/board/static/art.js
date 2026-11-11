// Original vector art for the stage: the scene, the Ironclad, every Overgrowth enemy, card art,
// intent and status icons. Everything is drawn here as inline SVG, so the board needs no image
// files and no build step. Sprites face the middle of the stage and stand on y = 196 of a
// 200-unit box (the player's box is 200 x 240), so the stage can line them up on one ground.

const ART = (() => {
  const INK = "#140c0a";
  const O = `stroke="${INK}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"`;
  const O2 = `stroke="${INK}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"`;

  const stops = (s) => s.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a !== undefined ? ` stop-opacity="${a}"` : ""}/>`).join("");
  const lin = (id, s, x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops(s)}</linearGradient>`;
  const rad = (id, s, cx = 0.4, cy = 0.35, r = 0.75) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}">${stops(s)}</radialGradient>`;
  const svg = (vb, defs, body) => `<svg viewBox="${vb}" xmlns="http://www.w3.org/2000/svg" overflow="visible" aria-hidden="true"><defs>${defs}</defs>${body}</svg>`;
  // A glowing eye: soft halo, iris, pupil, glint.
  const eye = (x, y, r, col = "#ffd65a") =>
    `<circle cx="${x}" cy="${y}" r="${r * 1.9}" fill="${col}" opacity=".22"/>` +
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${col}" ${O2}/>` +
    `<circle cx="${x - r * 0.15}" cy="${y + r * 0.1}" r="${r * 0.45}" fill="${INK}"/>` +
    `<circle cx="${x - r * 0.4}" cy="${y - r * 0.35}" r="${r * 0.22}" fill="#fff" opacity=".9"/>`;
  // A row of teeth between two x positions along a baseline, pointing up or down.
  const teeth = (x1, x2, y, h, n, up = false, col = "#f3ead2") => {
    const w = (x2 - x1) / n;
    let d = `M${x1} ${y}`;
    for (let i = 0; i < n; i++) d += ` L${x1 + w * (i + 0.5)} ${y + (up ? -h : h)} L${x1 + w * (i + 1)} ${y}`;
    return `<path d="${d} Z" fill="${col}" ${O2}/>`;
  };
  const shadow = (cx, w) => `<ellipse cx="${cx}" cy="196" rx="${w}" ry="${w * 0.14}" fill="#000" opacity=".45"/>`;

  // ---------- player ----------

  const ironclad = svg(
    "0 0 200 240",
    lin("ic-steel", [[0, "#c9ccd2"], [0.45, "#8a8f99"], [1, "#4a4e57"]], 1, 1) +
      lin("ic-red", [[0, "#d1403a"], [1, "#6a1612"]]) +
      lin("ic-cape", [[0, "#8a1d18"], [1, "#3a0a08"]]) +
      lin("ic-blade", [[0, "#f2f4f7"], [0.5, "#b9c0cc"], [1, "#7c8594"]], 1, 0),
    `<ellipse cx="104" cy="236" rx="70" ry="8" fill="#000" opacity=".45"/>
     <path d="M76 78 Q38 140 30 228 Q60 236 96 226 Q90 150 104 84 Z" fill="url(#ic-cape)" ${O}/>
     <path d="M40 214 Q50 206 56 220 M60 222 Q68 212 76 224" fill="none" stroke="#2a0705" stroke-width="2"/>
     <path d="M80 158 L98 158 L100 222 L104 232 L74 232 L80 222 Z" fill="url(#ic-steel)" ${O}/>
     <path d="M108 158 L126 158 L130 222 L138 232 L108 232 L110 222 Z" fill="url(#ic-steel)" ${O}/>
     <path d="M74 80 Q102 68 132 80 L136 160 Q104 172 70 160 Z" fill="url(#ic-steel)" ${O}/>
     <path d="M86 98 L120 98 L124 204 L104 194 L84 204 Z" fill="url(#ic-red)" ${O}/>
     <path d="M96 116 L104 108 L112 116 L104 140 Z" fill="#f0c25a" ${O2}/>
     <rect x="70" y="148" width="66" height="11" rx="3" fill="#5a3a1e" ${O2}/>
     <rect x="97" y="147" width="13" height="13" rx="2" fill="#e2b04a" ${O2}/>
     <ellipse cx="72" cy="88" rx="22" ry="15" fill="url(#ic-steel)" ${O}/>
     <ellipse cx="134" cy="88" rx="22" ry="15" fill="url(#ic-steel)" ${O}/>
     <path d="M62 84 L82 84 M124 84 L144 84" stroke="#5a5f69" stroke-width="2"/>
     <path d="M100 28 Q76 6 52 24 Q74 20 94 38 Z" fill="url(#ic-red)" ${O}/>
     <path d="M84 42 Q101 22 120 42 L122 74 Q102 84 82 74 Z" fill="url(#ic-steel)" ${O}/>
     <rect x="87" y="52" width="30" height="6" rx="2" fill="#1a0806"/>
     <rect x="99" y="52" width="5" height="18" rx="2" fill="#1a0806"/>
     <rect x="88" y="53" width="28" height="3" rx="1.5" fill="#ff5a3c" opacity=".55"/>
     <path d="M74 94 Q96 120 146 108" fill="none" stroke="${INK}" stroke-width="15" stroke-linecap="round"/>
     <path d="M74 94 Q96 120 146 108" fill="none" stroke="#7f8590" stroke-width="10" stroke-linecap="round"/>
     <path d="M134 94 Q146 98 152 104" fill="none" stroke="${INK}" stroke-width="15" stroke-linecap="round"/>
     <path d="M134 94 Q146 98 152 104" fill="none" stroke="#8a8f99" stroke-width="10" stroke-linecap="round"/>
     <path d="M146 116 L158 116 L157 222 L152 236 L147 222 Z" fill="url(#ic-blade)" ${O}/>
     <path d="M152 118 L152 222" stroke="#8a93a2" stroke-width="1.5"/>
     <rect x="132" y="108" width="40" height="8" rx="3" fill="#c79a3a" ${O2}/>
     <rect x="148" y="80" width="8" height="28" rx="2" fill="#4a2a14" ${O2}/>
     <circle cx="152" cy="77" r="6" fill="#e2b04a" ${O2}/>
     <circle cx="150" cy="104" r="8" fill="url(#ic-steel)" ${O2}/>
     <circle cx="153" cy="96" r="7" fill="url(#ic-steel)" ${O2}/>`
  );

  // ---------- enemies ----------

  const nibbit = svg(
    "0 0 200 200",
    rad("nb-fur", [[0, "#a9c46a"], [0.6, "#5f7f32"], [1, "#2f4418"]]) + rad("nb-belly", [[0, "#e7d9a6"], [1, "#b49d62"]]),
    `${shadow(100, 64)}
     <path d="M150 150 Q190 140 186 112 Q176 132 152 132" fill="#4b6a26" ${O}/>
     <path d="M74 176 L70 194 L90 194 L92 178 Z M118 176 L116 194 L136 194 L134 178 Z" fill="#3d561c" ${O}/>
     <ellipse cx="106" cy="138" rx="66" ry="52" fill="url(#nb-fur)" ${O}/>
     <ellipse cx="96" cy="156" rx="34" ry="26" fill="url(#nb-belly)" opacity=".9"/>
     <path d="M88 92 Q76 58 92 46 Q92 70 104 88 Z M128 92 Q140 60 130 44 Q124 70 116 88 Z" fill="#d9c58a" ${O}/>
     <path d="M40 128 Q60 112 96 124 Q78 150 40 148 Z" fill="#2a0c0a" ${O}/>
     ${teeth(44, 92, 126, 9, 5)}
     ${teeth(44, 86, 146, 7, 4, true)}
     ${eye(82, 106, 9)}
     <path d="M70 94 L94 100" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>
     <path d="M118 112 q8 -6 16 0 M126 128 q8 -6 16 0 M110 128 q6 -4 12 0" fill="none" stroke="#3a5418" stroke-width="2.5"/>`
  );

  const shrinker_beetle = svg(
    "0 0 200 200",
    rad("sb-shell", [[0, "#d7a6f0"], [0.5, "#7d4aa8"], [1, "#331a4d"]], 0.35, 0.25) + lin("sb-dark", [[0, "#3a2a44"], [1, "#16101c"]]),
    `${shadow(108, 76)}
     <path d="M60 170 L40 194 M84 176 L74 196 M124 178 L130 196 M150 174 L168 194 M170 164 L190 182" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>
     <path d="M60 170 L40 194 M84 176 L74 196 M124 178 L130 196 M150 174 L168 194 M170 164 L190 182" stroke="#2c1e36" stroke-width="3" stroke-linecap="round"/>
     <circle cx="48" cy="146" r="30" fill="url(#sb-dark)" ${O}/>
     <path d="M26 140 Q4 128 6 110 Q18 126 30 128 M24 158 Q2 166 0 184 Q16 170 30 166" fill="#d7c08a" ${O2}/>
     ${eye(40, 136, 6, "#ff7ad9")}
     ${eye(56, 132, 5, "#ff7ad9")}
     <path d="M44 120 Q30 96 40 80 M58 118 Q62 94 78 86" fill="none" stroke="${INK}" stroke-width="3"/>
     <path d="M52 168 Q54 86 120 80 Q184 84 186 164 Q120 186 52 168 Z" fill="url(#sb-shell)" ${O}/>
     <path d="M120 82 L118 176" stroke="${INK}" stroke-width="3"/>
     <circle cx="92" cy="122" r="9" fill="#2a1638" opacity=".6"/><circle cx="150" cy="118" r="11" fill="#2a1638" opacity=".6"/>
     <circle cx="96" cy="150" r="6" fill="#2a1638" opacity=".6"/><circle cx="154" cy="150" r="7" fill="#2a1638" opacity=".6"/>
     <path d="M76 104 Q96 88 112 92" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".35"/>`
  );

  const fuzzy_wurm_crawler = (() => {
    const seg = (x, y, r) =>
      `<circle cx="${x}" cy="${y}" r="${r + 4}" fill="none" stroke="#f1c27a" stroke-width="5" stroke-dasharray="2 5" opacity=".9"/>` +
      `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#fw-fur)" ${O}/>`;
    return svg(
      "0 0 200 200",
      rad("fw-fur", [[0, "#f6c46a"], [0.6, "#d07a28"], [1, "#7a3a0e"]]),
      `${shadow(108, 84)}
       ${seg(178, 172, 16)}${seg(152, 164, 22)}${seg(120, 156, 27)}${seg(84, 150, 30)}
       <circle cx="46" cy="140" r="34" fill="url(#fw-fur)" ${O}/>
       <path d="M30 108 Q22 82 34 70 M54 106 Q58 80 74 72" fill="none" stroke="${INK}" stroke-width="3"/>
       <circle cx="34" cy="70" r="5" fill="#ffd65a" ${O2}/><circle cx="74" cy="72" r="5" fill="#ffd65a" ${O2}/>
       <path d="M14 150 Q30 168 52 160 Q32 176 14 150 Z" fill="#2a0c0a" ${O2}/>
       ${teeth(18, 48, 156, 6, 4)}
       ${eye(32, 128, 7)}${eye(54, 124, 6)}
       <path d="M66 186 l-4 10 M98 182 l-2 12 M130 182 l2 12 M160 184 l4 10" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`
    );
  })();

  const mawler = svg(
    "0 0 200 200",
    rad("mw-hide", [[0, "#b65a3e"], [0.55, "#6e2a1c"], [1, "#2e0f0a"]], 0.55, 0.3),
    `${shadow(104, 86)}
     <path d="M150 190 L146 160 L178 150 L186 192 Z" fill="#4a1a10" ${O}/>
     <path d="M38 196 Q32 120 70 64 Q112 20 160 56 Q196 90 186 160 Q178 186 150 190 Q120 150 80 160 Q60 190 38 196 Z" fill="url(#mw-hide)" ${O}/>
     <path d="M96 40 L104 18 L112 44 M124 42 L138 22 L140 50 M150 54 L170 40 L164 66" fill="#d9c49a" ${O2}/>
     <path d="M30 104 Q56 76 104 92 Q118 122 96 150 Q50 156 26 132 Z" fill="#1e0605" ${O}/>
     ${teeth(34, 100, 100, 16, 6)}
     ${teeth(32, 96, 140, 13, 6, true)}
     <path d="M48 120 Q66 128 82 122" fill="none" stroke="#7a1a16" stroke-width="6" stroke-linecap="round"/>
     ${eye(108, 74, 7, "#ffb02e")}${eye(128, 70, 6, "#ffb02e")}
     <path d="M70 160 Q40 170 30 196" fill="none" stroke="${INK}" stroke-width="16" stroke-linecap="round"/>
     <path d="M70 160 Q40 170 30 196" fill="none" stroke="#5a2014" stroke-width="11" stroke-linecap="round"/>
     <path d="M18 196 l6 -12 M28 198 l6 -14 M40 198 l4 -12" stroke="#e8dcc0" stroke-width="4" stroke-linecap="round"/>
     <path d="M140 110 q12 8 24 4 M136 136 q12 8 26 2" fill="none" stroke="#3a120a" stroke-width="3"/>`
  );

  const slime = (id, body, dark, extra) =>
    svg(
      "0 0 200 200",
      rad(`${id}-gel`, [[0, body[0], 0.95], [0.6, body[1], 0.95], [1, body[2], 1]], 0.38, 0.3),
      `${shadow(100, 76)}
       <path d="M24 192 Q20 112 70 86 Q100 72 130 86 Q182 112 176 192 Q150 198 100 196 Q50 198 24 192 Z" fill="url(#${id}-gel)" ${O}/>
       <path d="M60 104 Q82 90 104 92" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".4"/>
       <circle cx="134" cy="160" r="6" fill="#fff" opacity=".18"/><circle cx="148" cy="140" r="4" fill="#fff" opacity=".18"/>
       ${eye(70, 140, 9, "#fdf6d8")}${eye(102, 138, 8, "#fdf6d8")}
       <path d="M70 168 Q86 178 104 168" fill="none" stroke="${dark}" stroke-width="4" stroke-linecap="round"/>
       ${extra}`
    );
  const leafTop = `<path d="M100 88 Q96 56 70 42 Q74 74 100 88 Z" fill="#7fc04a" ${O}/><path d="M100 88 Q112 52 146 46 Q130 78 100 88 Z" fill="#5d9a30" ${O}/><path d="M100 88 L82 56 M100 88 L128 56" stroke="#2f5a16" stroke-width="2"/>`;
  const twigTop = `<path d="M94 88 L84 40 L72 30 M84 40 L96 26 M118 90 L132 50 L146 46 M132 50 L128 34" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/><path d="M94 88 L84 40 L72 30 M84 40 L96 26 M118 90 L132 50 L146 46 M132 50 L128 34" fill="none" stroke="#7a5228" stroke-width="4" stroke-linecap="round"/><ellipse cx="146" cy="44" rx="8" ry="5" fill="#6aa040" ${O2}/>`;
  const leaf_slime = slime("ls", ["#c6f08a", "#69b23a", "#2e5e16"], "#1e4a0c", leafTop);
  const twig_slime = slime("ts", ["#e2c08a", "#9a6c38", "#4a2e12"], "#3a220a", twigTop);

  const inklet = svg(
    "0 0 200 200",
    rad("ik-ink", [[0, "#6a6ab8"], [0.55, "#2a2a64"], [1, "#0c0c24"]], 0.4, 0.3),
    `${shadow(100, 46)}
     <path d="M100 40 Q140 90 148 140 Q152 192 100 192 Q48 192 52 140 Q60 90 100 40 Z" fill="url(#ik-ink)" ${O}/>
     <path d="M62 170 Q56 186 60 196 M140 168 Q148 184 144 196" fill="none" stroke="#1a1a44" stroke-width="7" stroke-linecap="round"/>
     <path d="M84 82 Q94 66 102 60" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".35"/>
     <ellipse cx="82" cy="132" rx="12" ry="15" fill="#f4efe0" ${O2}/><ellipse cx="116" cy="132" rx="12" ry="15" fill="#f4efe0" ${O2}/>
     <circle cx="80" cy="136" r="6" fill="${INK}"/><circle cx="114" cy="136" r="6" fill="${INK}"/>
     <circle cx="77" cy="131" r="2" fill="#fff"/><circle cx="111" cy="131" r="2" fill="#fff"/>
     <path d="M88 162 Q98 168 108 162" fill="none" stroke="#9a9ae0" stroke-width="3" stroke-linecap="round"/>`
  );

  // Ruby Raiders share a hooded body; build, cloak colour and weapon tell them apart.
  const raider = (id, cloak, opt) => {
    const w = opt.wide || 0;
    const body =
      `<path d="M${64 - w} 196 Q${56 - w} 120 ${76 - w * 0.5} 84 Q100 66 ${124 + w * 0.5} 84 Q${144 + w} 120 ${136 + w} 196 Z" fill="url(#${id}-cloak)" ${O}/>` +
      `<path d="M100 92 L100 196" stroke="${INK}" stroke-width="2" opacity=".5"/>` +
      `<path d="M${70 - w} 150 Q100 ${160 + w * 0.3} ${130 + w} 150 L${132 + w} 162 Q100 ${172 + w * 0.3} ${68 - w} 162 Z" fill="#3a2416" ${O2}/>` +
      `<path d="M74 36 Q100 10 126 36 Q134 66 124 96 Q100 104 76 96 Q66 66 74 36 Z" fill="url(#${id}-cloak)" ${O}/>` +
      `<path d="M82 50 Q100 38 118 50 Q122 72 114 88 Q100 94 86 88 Q78 72 82 50 Z" fill="#0c0606"/>` +
      `<circle cx="91" cy="66" r="4" fill="#ff4a5a"/><circle cx="109" cy="66" r="4" fill="#ff4a5a"/>` +
      `<circle cx="91" cy="66" r="9" fill="#ff4a5a" opacity=".2"/><circle cx="109" cy="66" r="9" fill="#ff4a5a" opacity=".2"/>` +
      `<path d="M92 104 L100 94 L108 104 L100 116 Z" fill="#e0304a" ${O2}/><path d="M96 102 L100 98 L102 102" stroke="#ffb3bd" stroke-width="2" fill="none"/>`;
    return svg(
      "0 0 200 200",
      lin(`${id}-cloak`, [[0, cloak[0]], [1, cloak[1]]], 0.6, 1) + lin(`${id}-steel`, [[0, "#e6e8ec"], [1, "#7c8390"]], 1, 0),
      `${shadow(100, 54 + w)}${opt.back || ""}${body}${opt.front || ""}`
    );
  };
  const arm = (d) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="15" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#4a2a30" stroke-width="10" stroke-linecap="round"/>`;
  const brute_raider = raider("rbr", ["#7a3040", "#2a0c14"], {
    wide: 18,
    front:
      arm("M70 112 Q48 130 40 150") +
      `<path d="M44 150 L10 60 Q4 40 20 34 Q36 32 38 52 L52 146 Z" fill="#7a5230" ${O}/>` +
      `<circle cx="20" cy="50" r="4" fill="#c9ccd2" ${O2}/><circle cx="34" cy="66" r="4" fill="#c9ccd2" ${O2}/><circle cx="24" cy="78" r="4" fill="#c9ccd2" ${O2}/>` +
      `<circle cx="44" cy="148" r="9" fill="#4a2a30" ${O2}/>`,
  });
  const axe_raider = raider("rax", ["#6a2a38", "#24080e"], {
    front:
      arm("M78 112 Q60 126 52 140") +
      `<path d="M50 150 L60 30" stroke="${INK}" stroke-width="8" stroke-linecap="round"/><path d="M50 150 L60 30" stroke="#7a5230" stroke-width="5" stroke-linecap="round"/>` +
      `<path d="M58 40 Q22 34 18 70 Q40 62 56 70 Z" fill="url(#rax-steel)" ${O}/>` +
      `<circle cx="52" cy="140" r="8" fill="#4a2a30" ${O2}/>`,
  });
  const crossbow_raider = raider("rcb", ["#5a3040", "#1e0a12"], {
    front:
      arm("M80 112 Q60 118 48 118") + arm("M122 112 Q100 124 70 124") +
      `<path d="M14 120 L96 120" stroke="${INK}" stroke-width="9" stroke-linecap="round"/><path d="M14 120 L96 120" stroke="#7a5230" stroke-width="6" stroke-linecap="round"/>` +
      `<path d="M30 90 Q16 120 30 150" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/><path d="M30 90 Q16 120 30 150" fill="none" stroke="#9a9fa8" stroke-width="4" stroke-linecap="round"/>` +
      `<path d="M30 90 L50 120 L30 150" fill="none" stroke="#e8dcc0" stroke-width="1.5"/>` +
      `<path d="M4 120 L14 115 L14 125 Z" fill="#c9ccd2" ${O2}/>`,
  });
  const tracker_raider = raider("rtr", ["#3e5232", "#141e0e"], {
    back: `<path d="M150 70 L162 170" stroke="${INK}" stroke-width="6"/><path d="M150 70 L162 170" stroke="#7a5230" stroke-width="3"/>`,
    front:
      arm("M78 112 Q60 128 54 146") +
      `<path d="M54 146 L54 160" stroke="${INK}" stroke-width="3"/>` +
      `<circle cx="54" cy="160" r="22" fill="#ffd36a" opacity=".22"/>` +
      `<path d="M44 158 L64 158 L62 182 L46 182 Z" fill="#ffd36a" ${O2}/><path d="M42 156 L66 156 M44 184 L64 184" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`,
  });
  const assassin_raider = raider("ras", ["#36344a", "#0e0c16"], {
    wide: -6,
    front:
      arm("M80 112 Q58 110 46 102") + arm("M120 116 Q96 136 70 140") +
      `<path d="M46 102 L16 80 L20 90 L42 106 Z" fill="url(#ras-steel)" ${O2}/>` +
      `<path d="M68 140 L32 152 L40 156 L70 146 Z" fill="url(#ras-steel)" ${O2}/>` +
      `<path d="M74 196 Q60 170 66 150" fill="none" stroke="#0e0c16" stroke-width="2" opacity=".6"/>`,
  });

  const flyconid = svg(
    "0 0 200 200",
    rad("fc-cap", [[0, "#f08ab0"], [0.6, "#b0386a"], [1, "#561230"]], 0.4, 0.3) + lin("fc-stem", [[0, "#f4ead0"], [1, "#b8a47a"]], 1, 0),
    `<ellipse cx="100" cy="196" rx="44" ry="6" fill="#000" opacity=".3"/>
     <path d="M70 110 Q30 90 20 120 Q46 118 72 124 Z M130 110 Q170 90 180 120 Q154 118 128 124 Z" fill="#cfe8ff" opacity=".55" ${O2}/>
     <path d="M82 104 Q76 140 86 172 Q100 182 114 172 Q124 140 118 104 Z" fill="url(#fc-stem)" ${O}/>
     <path d="M88 172 L84 186 M100 176 L100 190 M112 172 L116 186" stroke="#b8a47a" stroke-width="4" stroke-linecap="round"/>
     ${eye(92, 132, 6, "#7affc0")}${eye(110, 132, 6, "#7affc0")}
     <path d="M92 150 Q100 156 108 150" fill="none" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>
     <path d="M22 104 Q24 40 100 32 Q176 40 178 104 Q140 116 100 110 Q60 116 22 104 Z" fill="url(#fc-cap)" ${O}/>
     <circle cx="64" cy="70" r="10" fill="#f8e6c8" ${O2}/><circle cx="110" cy="54" r="12" fill="#f8e6c8" ${O2}/>
     <circle cx="150" cy="82" r="8" fill="#f8e6c8" ${O2}/><circle cx="92" cy="90" r="6" fill="#f8e6c8" ${O2}/>
     <circle cx="40" cy="30" r="3" fill="#f8c6dc" opacity=".7"/><circle cx="160" cy="20" r="2.5" fill="#f8c6dc" opacity=".7"/><circle cx="182" cy="60" r="2" fill="#f8c6dc" opacity=".7"/>`
  );

  const snapping_jaxfruit = svg(
    "0 0 200 200",
    rad("jx-skin", [[0, "#ffe0a0"], [0.45, "#f08a24"], [1, "#8a3206"]], 0.38, 0.3),
    `${shadow(100, 50)}
     <path d="M100 196 Q96 176 104 160" fill="none" stroke="${INK}" stroke-width="9"/><path d="M100 196 Q96 176 104 160" fill="none" stroke="#4a7a26" stroke-width="5"/>
     <path d="M84 196 Q100 186 116 196" fill="#3d6a1e" ${O2}/>
     <circle cx="102" cy="116" r="52" fill="url(#jx-skin)" ${O}/>
     <path d="M102 64 Q80 116 102 168 M102 64 Q126 116 102 168" fill="none" stroke="#a04a10" stroke-width="2" opacity=".6"/>
     <path d="M56 120 Q78 106 102 116 Q126 106 150 120 Q128 152 102 146 Q76 152 56 120 Z" fill="#3a0a04" ${O}/>
     ${teeth(60, 146, 118, 10, 8, false, "#fff4d6")}
     ${teeth(64, 142, 142, 9, 7, true, "#fff4d6")}
     ${eye(84, 92, 7, "#fff07a")}${eye(118, 90, 7, "#fff07a")}
     <path d="M102 66 Q90 40 66 38 Q74 62 102 66 Z" fill="#5da030" ${O}/><path d="M102 66 Q116 36 140 34 Q132 60 102 66 Z" fill="#3d7a1e" ${O}/>`
  );

  const fogmog = svg(
    "0 0 200 200",
    rad("fm-fog", [[0, "#cfc4e6", 0.95], [0.55, "#7a6a9a", 0.95], [1, "#3a2e52", 1]], 0.45, 0.35),
    `<ellipse cx="100" cy="194" rx="80" ry="9" fill="#9a8fb0" opacity=".25"/>
     <path d="M20 170 Q4 140 30 122 Q22 86 58 80 Q70 44 106 50 Q138 36 156 66 Q192 74 184 112 Q200 140 178 166 Q150 190 100 186 Q46 192 20 170 Z" fill="url(#fm-fog)" ${O}/>
     <path d="M40 120 Q60 104 80 112 M120 82 Q140 74 156 86" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".3"/>
     <path d="M60 130 Q74 120 88 130 Q74 140 60 130 Z M108 128 Q122 118 136 128 Q122 138 108 128 Z" fill="#1a1028"/>
     <circle cx="74" cy="130" r="5" fill="#b0ffe8"/><circle cx="122" cy="128" r="5" fill="#b0ffe8"/>
     <circle cx="74" cy="130" r="13" fill="#b0ffe8" opacity=".2"/><circle cx="122" cy="128" r="13" fill="#b0ffe8" opacity=".2"/>
     <path d="M76 158 Q98 168 120 156" fill="none" stroke="#1a1028" stroke-width="5" stroke-linecap="round"/>
     <path d="M10 186 Q30 176 50 188 M150 190 Q170 178 192 188" fill="none" stroke="#cfc4e6" stroke-width="3" opacity=".4"/>`
  );

  const eye_with_teeth = svg(
    "0 0 200 200",
    rad("ew-ball", [[0, "#fffaf0"], [0.7, "#e8dcc6"], [1, "#a89070"]], 0.4, 0.35) + rad("ew-iris", [[0, "#ff9a6a"], [0.6, "#c2302a"], [1, "#5a0a0a"]], 0.5, 0.5),
    `<ellipse cx="100" cy="194" rx="36" ry="5" fill="#000" opacity=".3"/>
     <path d="M70 140 Q60 170 70 186 M100 146 Q104 172 96 190 M130 140 Q142 166 132 184" fill="none" stroke="${INK}" stroke-width="8" stroke-linecap="round"/>
     <path d="M70 140 Q60 170 70 186 M100 146 Q104 172 96 190 M130 140 Q142 166 132 184" fill="none" stroke="#8a3a4a" stroke-width="5" stroke-linecap="round"/>
     <circle cx="100" cy="92" r="52" fill="url(#ew-ball)" ${O}/>
     <path d="M56 70 Q70 78 76 74 M144 112 Q130 108 126 116 M62 118 Q74 112 78 118" fill="none" stroke="#c2402a" stroke-width="1.6" opacity=".7"/>
     <circle cx="92" cy="88" r="24" fill="url(#ew-iris)" ${O2}/><circle cx="90" cy="90" r="11" fill="${INK}"/><circle cx="84" cy="82" r="4" fill="#fff"/>
     <path d="M62 136 Q100 160 138 136 Q120 150 100 150 Q80 150 62 136 Z" fill="#2a0808" ${O2}/>
     ${teeth(66, 134, 136, 9, 7)}`
  );

  const cubex_construct = svg(
    "0 0 200 200",
    lin("cx-top", [[0, "#b8cddc"], [1, "#7a96aa"]]) + lin("cx-left", [[0, "#6a8498"], [1, "#344a5c"]]) + lin("cx-right", [[0, "#4a6276"], [1, "#1e2e3c"]]),
    `<ellipse cx="100" cy="194" rx="56" ry="7" fill="#6aa4d8" opacity=".25"/>
     <path d="M100 30 L162 62 L100 94 L38 62 Z" fill="url(#cx-top)" ${O}/>
     <path d="M38 62 L100 94 L100 168 L38 136 Z" fill="url(#cx-left)" ${O}/>
     <path d="M162 62 L100 94 L100 168 L162 136 Z" fill="url(#cx-right)" ${O}/>
     <path d="M54 86 L84 102 L84 130 M54 112 L70 120" fill="none" stroke="#7ad4ff" stroke-width="3" stroke-linecap="round"/>
     <path d="M118 104 L146 90 M132 98 L132 140 M118 130 L146 116" fill="none" stroke="#7ad4ff" stroke-width="3" stroke-linecap="round"/>
     <path d="M80 60 L100 50 L120 60 L100 70 Z" fill="none" stroke="#7ad4ff" stroke-width="2.5"/>
     <circle cx="100" cy="128" r="16" fill="#7ad4ff" opacity=".25"/><circle cx="100" cy="128" r="9" fill="#d8f4ff" ${O2}/><circle cx="100" cy="128" r="4" fill="#1a4a6a"/>
     <path d="M28 160 L40 152 L46 164 Z M160 168 L176 162 L172 178 Z M150 22 L162 16 L162 30 Z" fill="#5a7488" ${O2}/>`
  );

  const vine_shambler = svg(
    "0 0 200 200",
    lin("vs-vine", [[0, "#6a9a3a"], [1, "#1e3a10"]]),
    `${shadow(100, 70)}
     <path d="M48 196 Q40 120 62 60 Q100 6 140 60 Q162 120 152 196 Z" fill="url(#vs-vine)" ${O}/>
     <path d="M60 190 Q66 120 90 60 M80 194 Q86 130 110 50 M120 194 Q112 120 128 58 M140 190 Q132 140 146 90" fill="none" stroke="#2a4a16" stroke-width="5" stroke-linecap="round"/>
     <path d="M70 160 Q100 140 130 164 M66 110 Q100 96 140 112" fill="none" stroke="#8aba4a" stroke-width="3" stroke-linecap="round" opacity=".7"/>
     <path d="M62 96 Q20 110 10 150 Q16 158 22 150 Q30 124 64 120" fill="url(#vs-vine)" ${O}/>
     <path d="M8 150 l-6 8 M16 154 l-2 10 M24 150 l4 8" stroke="#d9c49a" stroke-width="3" stroke-linecap="round"/>
     <path d="M138 96 Q172 116 176 156" fill="none" stroke="${INK}" stroke-width="16" stroke-linecap="round"/><path d="M138 96 Q172 116 176 156" fill="none" stroke="#3a6a20" stroke-width="11" stroke-linecap="round"/>
     <path d="M58 70 Q48 60 52 50 Q62 60 62 70 Z M138 68 Q152 58 150 46 Q138 56 136 68 Z M92 34 Q84 18 94 10 Q100 24 98 34 Z" fill="#8ac04a" ${O2}/>
     <path d="M72 82 Q100 70 128 82 Q124 100 100 102 Q76 100 72 82 Z" fill="#0c1806"/>
     ${eye(88, 86, 5, "#d6ff6a")}${eye(112, 86, 5, "#d6ff6a")}
     <path d="M74 132 l-6 -4 M120 150 l6 -4 M96 118 l-2 -7 M134 128 l7 -2" stroke="#d9c49a" stroke-width="3" stroke-linecap="round"/>`
  );

  const slithering_strangler = svg(
    "0 0 200 200",
    lin("sl-scale", [[0, "#9aca5a"], [1, "#3a5a1a"]]) + lin("sl-belly", [[0, "#e8e0a8"], [1, "#b0a05a"]]),
    `${shadow(110, 80)}
     <path d="M190 186 Q190 150 150 152 Q110 156 112 180 Q114 196 150 194 Q186 192 190 186 Z" fill="url(#sl-scale)" ${O}/>
     <path d="M112 180 Q80 196 52 184 Q20 170 34 130 Q46 96 70 80" fill="none" stroke="${INK}" stroke-width="34" stroke-linecap="round"/>
     <path d="M112 180 Q80 196 52 184 Q20 170 34 130 Q46 96 70 80" fill="none" stroke="url(#sl-scale)" stroke-width="28" stroke-linecap="round"/>
     <path d="M100 186 Q76 190 58 178 Q36 166 44 134 Q52 106 70 92" fill="none" stroke="url(#sl-belly)" stroke-width="8" stroke-linecap="round" stroke-dasharray="8 6"/>
     <path d="M54 90 Q60 50 96 52 Q120 56 116 80 Q110 100 80 102 Q60 104 54 90 Z" fill="url(#sl-scale)" ${O}/>
     <path d="M60 92 Q40 96 30 90 M40 92 L26 84 M40 92 L28 98" fill="none" stroke="#d0303a" stroke-width="3" stroke-linecap="round"/>
     ${eye(80, 68, 6, "#ffe85a")}${eye(100, 64, 5, "#ffe85a")}
     <path d="M140 160 q10 -6 20 0 M156 176 q10 -6 20 0 M124 172 q8 -5 16 0" fill="none" stroke="#2a4a10" stroke-width="2.5"/>`
  );

  const SPRITES = {
    ironclad,
    nibbit,
    shrinker_beetle,
    fuzzy_wurm_crawler,
    mawler,
    leaf_slime_s: leaf_slime,
    leaf_slime_m: leaf_slime,
    twig_slime_s: twig_slime,
    twig_slime_m: twig_slime,
    inklet,
    brute_raider,
    axe_raider,
    crossbow_raider,
    tracker_raider,
    assassin_raider,
    flyconid,
    snapping_jaxfruit,
    fogmog,
    eye_with_teeth,
    cubex_construct,
    vine_shambler,
    slithering_strangler,
  };
  // On-stage height in px for each kind; small things are small.
  const HEIGHT = {
    ironclad: 230,
    nibbit: 120, shrinker_beetle: 130, fuzzy_wurm_crawler: 130, mawler: 220,
    leaf_slime_s: 92, leaf_slime_m: 136, twig_slime_s: 92, twig_slime_m: 136, inklet: 96,
    brute_raider: 200, axe_raider: 180, crossbow_raider: 176, tracker_raider: 180, assassin_raider: 172,
    flyconid: 150, snapping_jaxfruit: 140, fogmog: 180, eye_with_teeth: 110, cubex_construct: 170,
    vine_shambler: 210, slithering_strangler: 150,
  };
  // Kinds that hover instead of standing.
  const FLOATS = new Set(["flyconid", "eye_with_teeth", "cubex_construct", "fogmog"]);

  // ---------- card art (120 x 72 window) ----------

  const CARD_ART = {
    strike: svg(
      "0 0 120 72",
      rad("ca-st", [[0, "#ff9a6a"], [0.5, "#b8352f"], [1, "#3a0a08"]], 0.6, 0.4),
      `<rect width="120" height="72" fill="url(#ca-st)"/>
       <path d="M8 66 L104 10" stroke="#fff3d6" stroke-width="5" stroke-linecap="round" opacity=".9"/>
       <path d="M14 70 L110 16 M4 58 L96 6" stroke="#ffd6a6" stroke-width="2" stroke-linecap="round" opacity=".55"/>
       <path d="M64 34 L96 14 L100 20 L68 40 Z" fill="#d8dde6" ${O2}/><path d="M60 30 L72 44" stroke="#c79a3a" stroke-width="5" stroke-linecap="round"/>
       <path d="M58 42 L44 52" stroke="#4a2a14" stroke-width="5" stroke-linecap="round"/>`
    ),
    defend: svg(
      "0 0 120 72",
      rad("ca-df", [[0, "#9ad8ff"], [0.55, "#2f6a9a"], [1, "#0c2236"]], 0.5, 0.4),
      `<rect width="120" height="72" fill="url(#ca-df)"/>
       <circle cx="60" cy="38" r="30" fill="#bfe8ff" opacity=".18"/>
       <path d="M60 8 L86 18 L84 40 Q80 58 60 66 Q40 58 36 40 L34 18 Z" fill="#8a9aaa" ${O}/>
       <path d="M60 14 L80 22 L78 40 Q74 54 60 60 Z" fill="#c9d4de"/>
       <path d="M60 22 L60 56 M46 34 L74 34" stroke="#c79a3a" stroke-width="4" stroke-linecap="round"/>`
    ),
    bash: svg(
      "0 0 120 72",
      rad("ca-bs", [[0, "#ffe08a"], [0.45, "#d0582a"], [1, "#3a0e06"]], 0.62, 0.55),
      `<rect width="120" height="72" fill="url(#ca-bs)"/>
       <path d="M78 40 L112 24 L96 44 L118 56 L90 52 L96 72 L78 54 L62 70 L66 50 L42 54 L62 40 L50 22 Z" fill="#fff0c0" opacity=".75"/>
       <path d="M10 18 Q30 10 52 26 L70 40 L60 52 L40 40 Q16 40 10 18 Z" fill="#8a8f99" ${O}/>
       <path d="M50 26 L70 40 L60 52 Q70 50 76 42 Q70 30 58 24 Z" fill="#c9ccd2" ${O2}/>
       <path d="M18 22 Q30 18 40 28" fill="none" stroke="#e6e8ec" stroke-width="2" opacity=".7"/>`
    ),
    slimed: svg(
      "0 0 120 72",
      lin("ca-sl", [[0, "#5a7a3a"], [1, "#1e2e12"]]),
      `<rect width="120" height="72" fill="url(#ca-sl)"/>
       <path d="M0 0 H120 V20 Q110 34 104 22 Q98 46 88 24 Q80 30 72 20 Q64 52 54 22 Q46 30 38 18 Q30 40 22 20 Q12 30 0 18 Z" fill="#9ad06a" ${O2}/>
       <circle cx="64" cy="60" r="5" fill="#9ad06a" ${O2}/><circle cx="30" cy="50" r="3" fill="#9ad06a"/>`
    ),
    dazed: svg(
      "0 0 120 72",
      lin("ca-dz", [[0, "#6a6a7a"], [1, "#2a2a34"]]),
      `<rect width="120" height="72" fill="url(#ca-dz)"/>
       <path d="M60 36 m-4 0 a4 4 0 1 1 8 0 a8 8 0 1 1 -16 0 a12 12 0 1 1 24 0 a16 16 0 1 1 -32 0 a20 20 0 1 1 40 0" fill="none" stroke="#d8d4c4" stroke-width="2.5" stroke-linecap="round"/>
       <path d="M22 16 l3 7 7 1 -5 5 1 7 -6 -3 -6 3 1 -7 -5 -5 7 -1 Z M96 46 l2 5 5 1 -4 3 1 5 -4 -2 -4 2 1 -5 -4 -3 5 -1 Z" fill="#f3d67a"/>`
    ),
  };

  // ---------- intent icons (32 x 32) ----------

  // A blade from the hilt at (8, 24) up and right, `w` wide at the guard.
  const blade = (len, w) => `<path d="M${8 + w} ${24 + w} L${8 + len} ${24 - len} L${8 - w} ${24 - w} Z" fill="#e8ecf2" ${O2}/>`;
  const hilt = `<path d="M4 20 L12 28 M3 29 L7 25" stroke="${INK}" stroke-width="5" stroke-linecap="round"/><path d="M4 20 L12 28" stroke="#c79a3a" stroke-width="3" stroke-linecap="round"/><path d="M3 29 L7 25" stroke="#6a3a1a" stroke-width="3" stroke-linecap="round"/>`;
  // Attack icons grow with the damage they announce, the way a reader gauges threat at a glance.
  const attackIcon = (dmg) => {
    if (dmg < 5) return `<svg viewBox="0 0 32 32">${blade(13, 2.5)}${hilt}</svg>`;
    if (dmg < 10) return `<svg viewBox="0 0 32 32">${blade(18, 3)}${hilt}</svg>`;
    if (dmg < 15) return `<svg viewBox="0 0 32 32">${blade(21, 4.5)}${hilt}<path d="M10 22 L24 8" stroke="#fff" stroke-width="1.2" opacity=".7"/></svg>`;
    if (dmg < 20)
      return `<svg viewBox="0 0 32 32"><path d="M8 28 L24 6" stroke="${INK}" stroke-width="5" stroke-linecap="round"/><path d="M8 28 L24 6" stroke="#7a5230" stroke-width="3" stroke-linecap="round"/><path d="M20 4 Q32 6 30 18 Q24 12 18 12 Z" fill="#e8ecf2" ${O2}/></svg>`;
    return `<svg viewBox="0 0 32 32"><path d="M6 28 L22 8" stroke="${INK}" stroke-width="6" stroke-linecap="round"/><path d="M6 28 L22 8" stroke="#7a5230" stroke-width="4" stroke-linecap="round"/><circle cx="22" cy="9" r="8" fill="#9aa0aa" ${O2}/><path d="M22 0 L22 3 M30 9 L27 9 M28 3 L26 5 M14 3 L17 5 M28 16 L26 14" stroke="${INK}" stroke-width="3" stroke-linecap="round"/></svg>`;
  };
  const ICONS = {
    defend: `<svg viewBox="0 0 32 32"><path d="M16 2 L28 7 L27 17 Q25 26 16 30 Q7 26 5 17 L4 7 Z" fill="#6aa4d8" ${O2}/><path d="M16 6 L24 10 L23 17 Q21 23 16 26 Z" fill="#bfe0ff"/></svg>`,
    buff: `<svg viewBox="0 0 32 32"><path d="M16 2 L28 16 L21 16 L21 30 L11 30 L11 16 L4 16 Z" fill="#e8483a" ${O2}/><path d="M16 7 L23 14 L18 14 L18 27 L14 27 Z" fill="#ffb08a" opacity=".8"/></svg>`,
    debuff: `<svg viewBox="0 0 32 32"><path d="M16 2 Q28 16 26 22 Q24 30 16 30 Q8 30 6 22 Q4 16 16 2 Z" fill="#9a5ad0" ${O2}/><path d="M11 20 Q12 26 17 26" fill="none" stroke="#e0c4ff" stroke-width="2.5" stroke-linecap="round"/></svg>`,
    status: `<svg viewBox="0 0 32 32"><rect x="9" y="3" width="17" height="23" rx="2" fill="#8a8270" ${O2} transform="rotate(12 17 15)"/><rect x="6" y="6" width="17" height="23" rx="2" fill="#d8d0b8" ${O2}/><path d="M10 13 Q14 9 18 13 Q14 17 10 13 Z M10 21 L19 21" stroke="#6a6250" stroke-width="2" fill="none"/></svg>`,
    summon: `<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" fill="#3a2e6a" ${O2}/><path d="M16 16 m-2 0 a2 2 0 1 1 4 0 a5 5 0 1 1 -10 0 a8 8 0 1 1 16 0" fill="none" stroke="#c9c2ff" stroke-width="2.5" stroke-linecap="round"/></svg>`,
    down: `<svg viewBox="0 0 32 32"><text x="6" y="22" font-size="16" font-weight="800" fill="#cfc6a8" stroke="${INK}" stroke-width="1">z</text><text x="16" y="14" font-size="12" font-weight="800" fill="#cfc6a8" stroke="${INK}" stroke-width="1">z</text></svg>`,
    attack: attackIcon,
  };

  // ---------- status icons (24 x 24) ----------

  const STATUS = {
    str: `<svg viewBox="0 0 24 24"><path d="M4 20 L14 6 L18 2 L22 2 L22 6 L18 10 L6 22 Z" fill="#e8483a" ${O2}/><path d="M3 15 L9 21" stroke="#c79a3a" stroke-width="3" stroke-linecap="round"/></svg>`,
    vuln: `<svg viewBox="0 0 24 24"><path d="M12 2 L21 5 L20 13 Q18 19 12 22 Q6 19 4 13 L3 5 Z" fill="#d06aa8" ${O2}/><path d="M12 4 L10 10 L14 13 L11 20" fill="none" stroke="${INK}" stroke-width="2"/></svg>`,
    weak: `<svg viewBox="0 0 24 24"><path d="M4 20 L11 13" stroke="#7ac04a" stroke-width="4" stroke-linecap="round"/><path d="M13 11 L20 4" stroke="#7ac04a" stroke-width="4" stroke-linecap="round" opacity=".6"/><path d="M10 9 L15 14" stroke="${INK}" stroke-width="2"/></svg>`,
    frail: `<svg viewBox="0 0 24 24"><path d="M12 2 L21 5 L20 13 Q18 19 12 22 Q6 19 4 13 L3 5 Z" fill="#6aa4d8" ${O2}/><path d="M7 8 L12 12 L9 16 M15 6 L13 11 L17 15" fill="none" stroke="${INK}" stroke-width="2"/></svg>`,
    tangled: `<svg viewBox="0 0 24 24"><path d="M3 18 Q8 4 13 12 Q18 20 21 6" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/><path d="M3 18 Q8 4 13 12 Q18 20 21 6" fill="none" stroke="#7ac04a" stroke-width="3" stroke-linecap="round"/><path d="M8 8 L6 5 M16 16 L19 17" stroke="#7ac04a" stroke-width="2"/></svg>`,
    constrict: `<svg viewBox="0 0 24 24"><ellipse cx="12" cy="7" rx="8" ry="3.5" fill="none" stroke="#9aca5a" stroke-width="3"/><ellipse cx="12" cy="12" rx="8" ry="3.5" fill="none" stroke="#7aa040" stroke-width="3"/><ellipse cx="12" cy="17" rx="8" ry="3.5" fill="none" stroke="#5a8028" stroke-width="3"/></svg>`,
    shrink: `<svg viewBox="0 0 24 24"><path d="M3 3 L9 9 M21 3 L15 9 M3 21 L9 15 M21 21 L15 15" stroke="#b9b3f0" stroke-width="3" stroke-linecap="round"/><path d="M5 9 L9 9 L9 5 M19 9 L15 9 L15 5 M5 15 L9 15 L9 19 M19 15 L15 15 L15 19" fill="none" stroke="#b9b3f0" stroke-width="2"/></svg>`,
    artifact: `<svg viewBox="0 0 24 24"><path d="M12 2 L20 9 L12 22 L4 9 Z" fill="#f3c969" ${O2}/><path d="M4 9 L20 9 M12 2 L9 9 L12 22 L15 9 Z" fill="none" stroke="#a07a1a" stroke-width="1.5"/></svg>`,
    slippery: `<svg viewBox="0 0 24 24"><path d="M12 2 Q21 12 19 16 Q17 22 12 22 Q7 22 5 16 Q3 12 12 2 Z" fill="#6ad0d0" ${O2}/><path d="M8 15 Q9 19 13 19" fill="none" stroke="#e0ffff" stroke-width="2" stroke-linecap="round"/></svg>`,
    minion: `<svg viewBox="0 0 24 24"><circle cx="12" cy="10" r="7" fill="#cfc6a8" ${O2}/><circle cx="9" cy="10" r="2" fill="${INK}"/><circle cx="15" cy="10" r="2" fill="${INK}"/><path d="M8 17 L8 21 M12 17 L12 21 M16 17 L16 21" stroke="#cfc6a8" stroke-width="2.5"/></svg>`,
    illusion: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="#b9b3f0" stroke-width="2.5" stroke-dasharray="3 3"/><circle cx="12" cy="12" r="3" fill="#b9b3f0"/></svg>`,
  };

  // ---------- scene ----------

  const tree = (x, w, col) =>
    `<path d="M${x - w} 640 Q${x - w * 0.6} 300 ${x - w * 0.3} 0 L${x + w * 0.3} 0 Q${x + w * 0.6} 300 ${x + w} 640 Z" fill="${col}"/>`;
  const vine = (x, len, col) => `<path d="M${x} 0 Q${x + 12} ${len * 0.5} ${x - 4} ${len}" fill="none" stroke="${col}" stroke-width="3"/><circle cx="${x - 4}" cy="${len}" r="4" fill="${col}"/>`;
  const SCENE = svg(
    "0 0 960 640",
    lin("sc-sky", [[0, "#0a1a1c"], [0.45, "#12302a"], [0.8, "#1a3a2a"], [1, "#0e1e16"]]) +
      rad("sc-glow", [[0, "#7ad0a0", 0.35], [1, "#7ad0a0", 0]], 0.5, 0.5, 0.5) +
      lin("sc-ground", [[0, "#2a3a1e"], [0.3, "#1c2a14"], [1, "#0a1208"]]) +
      lin("sc-fog", [[0, "#9ad0b0", 0], [0.5, "#9ad0b0", 0.12], [1, "#9ad0b0", 0]], 1, 0),
    `<rect width="960" height="640" fill="url(#sc-sky)"/>
     <ellipse cx="520" cy="200" rx="420" ry="220" fill="url(#sc-glow)"/>
     ${tree(60, 70, "#0c1c18")}${tree(250, 34, "#10221c")}${tree(420, 22, "#132a22")}${tree(610, 28, "#122620")}${tree(800, 40, "#0f201a")}${tree(930, 80, "#0a1814")}
     ${tree(150, 46, "#081410")}${tree(700, 52, "#081410")}
     ${vine(120, 140, "#1e4a2a")}${vine(330, 90, "#1a4026")}${vine(540, 60, "#1e4a2a")}${vine(760, 120, "#1a4026")}${vine(880, 70, "#1e4a2a")}
     <rect y="250" width="960" height="70" fill="url(#sc-fog)"/>
     <path d="M0 350 Q120 336 240 346 Q420 332 560 344 Q760 334 960 346 L960 640 L0 640 Z" fill="url(#sc-ground)"/>
     <path d="M0 350 Q120 336 240 346 Q420 332 560 344 Q760 334 960 346" fill="none" stroke="#4a6a2a" stroke-width="3" opacity=".6"/>
     <path d="M30 352 l4 -12 l4 12 M200 348 l3 -10 l3 10 M380 342 l4 -14 l4 14 M520 346 l3 -9 l3 9 M690 340 l4 -12 l4 12 M860 346 l3 -10 l3 10" stroke="#5a7a32" stroke-width="2" fill="none"/>
     <rect y="560" width="960" height="80" fill="#000" opacity=".35"/>`
  );

  const RELIC = `<svg viewBox="0 0 32 32"><path d="M16 3 Q27 15 26 21 Q25 29 16 29 Q7 29 6 21 Q5 15 16 3 Z" fill="#c8302a" ${O2}/><path d="M16 9 Q22 17 21 21 Q20 25 16 25" fill="none" stroke="#ff8a6a" stroke-width="2"/><path d="M12 18 Q11 22 14 24" fill="none" stroke="#ffd0b0" stroke-width="2" stroke-linecap="round"/></svg>`;
  const HEART = `<svg viewBox="0 0 24 24"><path d="M12 21 Q2 14 3 8 Q4 3 9 4 Q11 5 12 7 Q13 5 15 4 Q20 3 21 8 Q22 14 12 21 Z" fill="#d8352f" ${O2}/></svg>`;
  const DECK = `<svg viewBox="0 0 48 48"><rect x="12" y="6" width="26" height="36" rx="3" fill="#3a2a1a" ${O2} transform="rotate(10 25 24)"/><rect x="9" y="7" width="26" height="36" rx="3" fill="#5a3a22" ${O2}/><path d="M14 14 L30 14 M14 36 L30 36" stroke="#c79a3a" stroke-width="2"/><circle cx="22" cy="25" r="5" fill="none" stroke="#c79a3a" stroke-width="2"/></svg>`;
  const DISCARD = `<svg viewBox="0 0 48 48"><rect x="9" y="7" width="26" height="36" rx="3" fill="#2a2a3a" ${O2} transform="rotate(-10 22 25)"/><rect x="12" y="7" width="26" height="36" rx="3" fill="#3a3a52" ${O2}/><path d="M17 14 L33 14 M17 36 L33 36" stroke="#8a8ab0" stroke-width="2"/><path d="M20 25 L30 25 M26 21 L30 25 L26 29" fill="none" stroke="#8a8ab0" stroke-width="2"/></svg>`;
  const EXHAUST = `<svg viewBox="0 0 48 48"><path d="M24 4 Q38 18 34 30 Q32 42 24 44 Q14 42 12 30 Q10 20 18 12 Q18 22 24 22 Q20 12 24 4 Z" fill="#b8a07a" ${O2} opacity=".85"/></svg>`;

  return { SPRITES, HEIGHT, FLOATS, CARD_ART, ICONS, STATUS, SCENE, RELIC, HEART, DECK, DISCARD, EXHAUST };
})();
