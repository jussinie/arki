import { formatDisplayDate } from '../../../shared/date';
import { formatWeightKg, type WeightTrendPoint } from '../model';
import './WeightHistoryList.css';

type WeightHistoryListProps = {
  points: readonly WeightTrendPoint[];
  selectedDate: string;
  onSelectDate: (localDate: string) => void;
};

export function WeightHistoryList({
  points,
  selectedDate,
  onSelectDate,
}: WeightHistoryListProps) {
  if (points.length === 0) {
    return null;
  }

  const newestFirst = [...points].reverse();

  return (
    <section
      className="weight-history"
      aria-labelledby="weight-history-heading"
    >
      <h3 id="weight-history-heading" className="weight-history__heading">
        History
      </h3>
      <ul className="weight-history__list" aria-label="Weight history">
        {newestFirst.map((point) => {
          const selected = point.localDate === selectedDate;
          return (
            <li key={point.localDate}>
              <button
                type="button"
                className="weight-history__row"
                aria-current={selected ? 'date' : undefined}
                onClick={() => {
                  onSelectDate(point.localDate);
                }}
              >
                <time dateTime={point.localDate}>
                  {formatDisplayDate(point.localDate)}
                </time>
                <span>{formatWeightKg(point.weightGrams)} kg</span>
                <span>
                  7d avg {formatWeightKg(point.rollingAverageGrams)} kg
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
