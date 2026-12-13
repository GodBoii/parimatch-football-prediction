import { useState } from "react";
import { CircleDot, Minus } from "lucide-react";
import type { Fixture, Team } from "./api";

export const states: Record<Fixture["state"], string> = {
  scheduled: "Upcoming", live: "Live", finished: "Final", unavailable: "Unavailable",
};

export function Crest({ team, large = false }: { team: Team; large?: boolean }) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  return (
    <span className={`crest ${large ? "crest-large" : ""}`} aria-hidden="true">
      {(!team.logo || loadedUrl !== team.logo) && <span>{team.abbreviation}</span>}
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
