export function Striker() {
  return <svg viewBox="0 0 300 260" aria-hidden="true" className="striker">
    <g strokeLinejoin="round" strokeLinecap="round">
      <ellipse cx="155" cy="246" rx="100" ry="10" fill="#23895f" opacity=".4"/>
      <g className="player">
        {/* Tail and trailing boot */}
        <path d="M180 189 Q237 234 261 181 T286 159" fill="none" stroke="#df681c" strokeWidth="25"/>
        <path d="M180 185 Q237 230 261 177 T286 155" fill="none" stroke="#ffac29" strokeWidth="23"/>
        <path d="M223 202l3 13m19-22 11 9m5-36 12 5" stroke="#653021" strokeWidth="9"/>
        <path d="M169 196l30 32" stroke="#fff" strokeWidth="29"/>
        <path d="M177 206l21-14" stroke="#2755c8" strokeWidth="6"/>
        <g transform="rotate(-22 197 230)">
          <rect x="170" y="218" width="49" height="25" rx="12" fill="#192e60"/>
          <path d="M176 237h37" stroke="#5ad5ff" strokeWidth="5"/>
          <path d="M185 224l3-4m5 4 3-4" stroke="#fff" strokeWidth="4"/>
        </g>
        <g className="kick">
          <path d="M136 199l-48-16" stroke="white" strokeWidth="32"/>
          <path d="M108 179l-6 21" stroke="#2953bd" strokeWidth="6"/>
          <g transform="rotate(-18 83 181)">
            <rect x="65" y="150" width="33" height="51" rx="15" fill="#20356b"/>
            <path d="M72 157v35" stroke="#60dbff" strokeWidth="6"/>
            <path d="M90 163l7 2m-7 6 7 2" stroke="white" strokeWidth="5"/>
          </g>
        </g>
        <path fill="#203475" d="M119 171l63-1 20 23q-9 18-33 21l-12-10-10 11q-25-1-37-20z"/>
        {/* Paws and jersey */}
        <path d="M129 146L72 136M190 148l45 11" stroke="#f58a1f" strokeWidth="28"/>
        <circle cx="69" cy="132" r="19" fill="#ffaf2a"/>
        <circle cx="235" cy="156" r="19" fill="#ffaf2a"/>
        <path d="M60 123l-2 8m11-9-2 9m172 28-2 6m10-9-2 6" stroke="#d97420" strokeWidth="4"/>
        <path d="M130 120l-39-2-3 36 26 8-2 18q37 20 84 0l-1-14 20 6 13-35-49-17" fill="#2254d8"/>
        <path d="M120 123l-22 2-2 22 27 5-2 23q32 13 65-1l-1-19 27 7 7-22-43-17" fill="#4398ff"/>
        <path d="M101 126l-4 24m115-11-8 22" stroke="white" strokeWidth="7"/>
        <path d="M148 151h17l-12 22" stroke="#fff" strokeWidth="8" fill="none"/>
        <g className="tiger-head">
          <g transform="rotate(-9 148 85)">
            <circle cx="83" cy="42" r="33" fill="#ff9a1d"/>
            <circle cx="211" cy="42" r="33" fill="#ff9a1d"/>
            <circle cx="83" cy="42" r="21" fill="#602e26"/>
            <circle cx="211" cy="42" r="21" fill="#602e26"/>
            <path d="M64 88Q66 12 147 12T230 88Q237 149 148 149T64 88" fill="#e66d1f"/>
            <path d="M64 84Q66 12 147 12T230 84Q237 139 148 139T64 84" fill="#ffac24"/>
            <path d="M102 35Q130 15 177 23" stroke="#ffca45" strokeWidth="10" fill="none"/>
            <path d="M113 17q7 23 19 21l-6-24m13-2q6 61 20 0m12 2-5 24q11 1 17-21M65 71l27 12-28 4m1 9 23 3-19 10m160-38-26 13 27 3m-1 9-22 3 18 10" fill="#653020"/>
            <path d="M75 109q28-25 68-7 46-19 77 7-5 33-72 33t-73-33" fill="#fff3cc"/>
            <g className="eyes">
              <ellipse cx="114" cy="76" rx="23" ry="30" fill="white"/>
              <ellipse cx="174" cy="76" rx="23" ry="30" fill="white"/>
              <rect x="99" y="61" width="25" height="38" rx="13" fill="#302337"/>
              <rect x="157" y="61" width="25" height="38" rx="13" fill="#302337"/>
              <circle cx="116" cy="71" r="5" fill="white"/><circle cx="174" cy="71" r="5" fill="white"/>
            </g>
            <path d="M119 105Q141 113 171 101Q167 132 145 132T119 105" fill="#4b202a"/>
            <path d="M131 126q14-16 30-1-14 14-30 1" fill="#ff7080"/>
            <ellipse cx="129" cy="101" rx="18" ry="12" fill="#fff8e5"/>
            <ellipse cx="158" cy="101" rx="18" ry="12" fill="#fff8e5"/>
            <path d="M130 91q1-6 14-6t14 6q-14 24-28 0" fill="#352130"/>
            <path d="M138 89h7" stroke="#956265" strokeWidth="3"/>
            <path d="M92 104h10m85 0h10" stroke="#ff9661" strokeWidth="7"/>
          </g>
        </g>
      </g>
    </g>
  </svg>;
}
