import { useEffect, useState } from "react";
import { Crest } from "./match-ui";
import type { Team } from "./api";

function Captain({ team, away }: { team: Team; away?: boolean }) {
  return (
    <div className="captain">
      <div className="mascot">
        <svg viewBox="0 0 160 154" aria-hidden="true" fill="#fff9e7" stroke="#100f19"
          strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
          <g transform={away ? "translate(160) scale(-1 1)" : undefined}>
            {/* Jersey, collar and cuffs */}
            <path fill="var(--kit)" d="M14 154L23 130Q32 114 66 113L99 118Q124 118 134 154"/>
            <path d="M29 128L54 140L47 157M108 155L106 138L123 133" fill="none"/>
            <path d="M37 121L56 130M29 126L48 135" stroke="#fff9e7" strokeWidth="3"/>
            <path d="M58 114L77 138L98 117" fill="#100f19"/>
            {/* Football head */}
            <g className="ball-head">
              <circle cx="76" cy="76" r="51" fill="#100f19"/>
              <circle cx="75" cy="73" r="51"/>
              <path d="M27 62Q25 100 73 113Q106 120 123 90Q105 134 61 121Q19 109 27 62" fill="#d2cbe3" stroke="none"/>
              <g fill="#100f19" strokeWidth="2">
                <path d="M25 59L42 54L54 68L45 89L28 87ZM53 27L72 24L82 35L68 47L49 43ZM106 34L117 44L115 55L103 48ZM40 108L57 102L69 119L67 123Z"/>
                <path d="M42 55L50 42M45 88L57 103M81 35L103 40M68 46L73 61" fill="none"/>
              </g>
              {/* Lightning hair and tied headband */}
              {away ? (
                <path fill="var(--kit)" d="M40 41L24 15L55 24L52 4L78 21L96 4L97 25L119 21L106 41Z"/>
              ) : (
                <path fill="var(--kit)" d="M34 41Q19 28 21 8Q41 28 53 20L44 5Q72 7 84 20L89 6Q114 18 110 38Z"/>
              )}
              <path fill="var(--kit)" d="M31 48L3 36L15 56L5 69L33 61M27 45Q68 20 116 39L122 52Q73 35 24 61Z"/>
              <path d="M41 45L61 39M68 38L76 37" stroke="white" strokeWidth="3"/>
              {/* Game face */}
              <g className="eyes-up">
                <path fill="white" d="M55 57Q53 89 77 86Q91 85 92 72ZM96 72L121 56Q129 82 111 85Q99 87 96 72Z"/>
                <path d="M56 57L93 71L122 55" strokeWidth="7" fill="none"/>
                <path d="M81 71L81 78M111 68L111 76" strokeWidth="8"/>
              </g>
              <path d="M61 89Q92 104 116 89Q93 132 61 89Z" fill="white" strokeWidth="3.5"/>
              <path d="M80 97L81 104M101 96L99 103" strokeWidth="2.4"/>
              <path d="M50 91L54 86M54 95L58 90" stroke="#ff5973" strokeWidth="3"/>
            </g>
            {/* Gloved fist */}
            <g className="glove">
              <path fill="var(--kit)" d="M95 144L122 118L144 133L134 159H102Z"/>
              <path d="M109 132L136 147L144 135L116 119Z"/>
              <path d="M116 122Q105 110 115 100L125 90Q132 84 138 92Q147 89 150 99Q160 102 155 113L148 129Q144 138 134 134Z"/>
              <path d="M138 93L132 102M150 99L143 109M114 102Q122 96 132 107Q141 120 128 120L122 114" fill="none" strokeWidth="3"/>
            </g>
          </g>
        </svg>
        <Crest team={team} large />
      </div>
      <strong>{team.name}</strong>
    </div>
  );
}

const shouts = ["BAM!", "POW!", "BOOM!"];

export function FaceOff({ home, away }: { home: Team; away: Team }) {
  const [hits, setHits] = useState(0);
  const [impact, setImpact] = useState(false);
  useEffect(() => {
    if (!hits) return;
    const timer = window.setTimeout(() => setImpact(false), 700);
    return () => window.clearTimeout(timer);
  }, [hits]);

  return (
    <div className="duel" aria-live="polite" data-hit={impact}>
      <Captain team={home} />
      <button className="clash" type="button" aria-label="Fist bump" title="Fist bump"
        onClick={() => { setHits(n => n + 1); setImpact(true); }}>
        <span key={hits}>{impact ? shouts[(hits - 1) % shouts.length] : "VS"}</span>
      </button>
      <Captain team={away} away />
    </div>
  );
}
