import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, dayLabel } from "./dates";

type Props = {
  clock: { day: string; today: string } | null;
  changeDay: (day: string) => void;
};

export function FixtureDate({ clock, changeDay }: Props) {
  return <>
    <div className="date-controls">
      {clock && clock.today !== clock.day && (
        <button className="today-button" onClick={() => changeDay(clock.today)}>Today</button>
      )}
      <label className="calendar-input">
        <CalendarDays size={16} />
        {clock && dayLabel(clock.day, { month: "short", year: "numeric" })}
        <ChevronDown size={14} />
        <input type="date" aria-label="Choose date" min="1900-01-01" max="2100-12-31"
          value={clock?.day ?? ""} onChange={event => changeDay(event.currentTarget.value)} />
      </label>
    </div>
    <section className="date-selector" aria-label="Fixture date">
      <button aria-label="Previous day" disabled={!clock} onClick={() => clock && changeDay(addDays(clock.day, -1))}>
        <ChevronLeft size={18} />
      </button>
      {clock && [-3,-2,-1,0,1,2,3].map(offset => {
        const date = addDays(clock.day, offset);
        return (
          <button key={offset} aria-pressed={offset === 0} aria-label={dayLabel(date, {dateStyle:"full"})}
            onClick={() => changeDay(date)}>
            <span>{date === clock.today ? "Today" : dayLabel(date, { weekday: "short" })}</span>
            <time dateTime={date}>{dayLabel(date, { day: "numeric" })}</time>
          </button>
        );
      })}
      <button aria-label="Next day" disabled={!clock} onClick={() => clock && changeDay(addDays(clock.day, 1))}>
        <ChevronRight size={18} />
      </button>
    </section>
  </>;
}
