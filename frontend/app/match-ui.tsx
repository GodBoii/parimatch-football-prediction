import { useState } from "react";
import { CircleDot, Minus } from "lucide-react";
import type { Fixture, Team } from "./api";

export const states: Record<Fixture["state"], string> = {
  scheduled: "Upcoming", live: "Live", finished: "Final", unavailable: "Unavailable",
};

export function Crest({ team, large = false }: { team: Team; large?: boolean }) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const code = team.abbreviation.length <= 3 ? team.abbreviation :
    team.name.split(/\s+/).map(word => word[0]).join("").slice(0, 3).toUpperCase();
  const colors = ["#2761bf", "#a72740", "#087654", "#7544b8", "#b34817"];
  const color = colors[Array.from(team.name).reduce((n, c) => n + c.charCodeAt(0), 0) % colors.length];
  return (
    <span className={`crest ${large ? "crest-large" : ""}`} aria-hidden="true">
      {(!team.logo || loadedUrl !== team.logo) && <svg viewBox="0 0 64 72" width="100%" height="100%">
        <path d="M3 8Q32 -3 61 8V34Q61 57 32 70Q3 57 3 34Z" fill={color} stroke="white" strokeWidth="3"/>
        <path d="M14 10V45L21 54V9M28 8V59L32 62L36 59V8M43 9V54L50 45V10" fill="#ffffff42"/>
        <path fill={color} d="M5 21H59V45H5Z"/>
        <text x="32" y="40" fontSize="18" fontWeight="850" fill="white" textAnchor="middle">{code}</text>
      </svg>}
      {team.logo && <img src={team.logo} alt="" loading={large ? "eager" : "lazy"}
        fetchPriority={large ? "high" : "auto"} data-visible={loadedUrl === team.logo}
        onLoad={() => setLoadedUrl(team.logo)} />}
    </span>
  );
}

export function Status({ state }: { state: Fixture["state"] }) {
  return <span className={`fixture-status ${state}`}>{state === "live" && <CircleDot size={13} />}{states[state]}</span>;
}

export function MatchTeams({ fixture }: { fixture: Fixture }) {
  return (
    <span className="match-teams">
      <span className="team-name"><Crest team={fixture.home} /><span>{fixture.home.name}</span></span>
      <Minus className="versus-dash" size={13} aria-hidden="true" />
      <span className="team-name"><Crest team={fixture.away} /><span>{fixture.away.name}</span></span>
    </span>
  );
}
