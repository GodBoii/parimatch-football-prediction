import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, dayLabel } from "./dates";

type Props = {
  clock: { day: string; today: string } | null;
  changeDay: (day: string) => void;
};

export function FixtureDate({ clock, changeDay }: Props) {
  const isToday = clock?.day === clock?.today;
  return (
    <section className="date-selector" aria-label="Fixture date">
      <button
        type="button"
        className="icon-button"
        aria-label="Previous day"
        disabled={!clock}
        onClick={() => clock && changeDay(addDays(clock.day, -1))}
      >
        <ChevronLeft size={19} />
      </button>
      <div className="date-display">
        <div>
          <strong>
            {clock ? (
              <time dateTime={clock.day}>
                <span className="date-long">
                  {dayLabel(clock.day, { day: "numeric", month: "long", year: "numeric" })}
                </span>
                <span className="date-short">
                  {dayLabel(clock.day, { day: "numeric", month: "short", year: "numeric" })}
                </span>
              </time>
            ) : (
              "Match date"
            )}
          </strong>
          <span>{clock && `${isToday ? "Today · " : ""}${dayLabel(clock.day, { weekday: "long" })}`}</span>
        </div>
      </div>
      <div className="date-controls">
        {clock && !isToday && (
          <button className="today-button" onClick={() => changeDay(clock.today)}>
            Today
          </button>
        )}
        <label className="calendar-input">
          <CalendarDays size={16} />
          <input
            type="date"
            aria-label="Choose date"
            min="1900-01-01"
            max="2100-12-31"
            value={clock?.day ?? ""}
            onChange={(event) => changeDay(event.currentTarget.value)}
          />
        </label>
        <button
          type="button"
          className="icon-button"
          aria-label="Next day"
          disabled={!clock}
          onClick={() => clock && changeDay(addDays(clock.day, 1))}
        >
          <ChevronRight size={19} />
        </button>
      </div>
    </section>
  );
}
