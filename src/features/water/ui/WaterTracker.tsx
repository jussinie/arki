import type { ReactNode } from 'react';
import {
  QUICK_ADD_WATER_DL,
  createClientOpId,
  isWaterGoalReached,
  resolveWaterGoalMl,
  waterEntriesOnLocalDate,
  waterMlFromDl,
  waterTotalMl,
} from '../model';
import { useAddWater, useWaterDay, useWaterGoals } from '../api';
import { WaterOrb } from './WaterOrb';
import './WaterTracker.css';

type WaterTrackerProps = {
  localDate: string;
  createOpId?: () => string;
};

export function WaterTracker({
  localDate,
  createOpId = createClientOpId,
}: WaterTrackerProps) {
  const day = useWaterDay(localDate);
  const addWater = useAddWater();
  const goals = useWaterGoals();

  function handleAddWater(amountMl: number) {
    const id = createOpId();
    addWater.mutate({
      id,
      amountMl,
      localDate,
    });
  }

  const entries = waterEntriesOnLocalDate(day.data ?? [], localDate);
  const totalMl = waterTotalMl(entries, localDate);
  const resolvedGoalMl =
    goals.data === undefined
      ? undefined
      : resolveWaterGoalMl(goals.data, localDate);

  const quickAddSection = (
    <>
      {addWater.isError ? (
        <p className="water__error" role="alert">
          Could not add water. Try again.
        </p>
      ) : null}
      <div className="water__actions">
        {QUICK_ADD_WATER_DL.map((dl) => (
          <button
            key={dl}
            className="water__add"
            type="button"
            onClick={() => {
              handleAddWater(waterMlFromDl(dl));
            }}
          >
            {dl} dl
          </button>
        ))}
      </div>
    </>
  );

  const entriesSection =
    entries.length > 0 ? (
      <ul className="water__entries" aria-label="Water entries">
        {entries.map((entry) => (
          <li key={entry.id} className="water__entry">
            {entry.amountMl} ml
          </li>
        ))}
      </ul>
    ) : null;

  // ARK-49: the Water page only shows the day's goal; editing lives in
  // Settings, so a day without a goal stays empty.
  let goalSection: ReactNode;
  if (goals.isPending) {
    goalSection = <p role="status">Loading water goal…</p>;
  } else if (goals.isError || resolvedGoalMl === undefined) {
    goalSection = (
      <p className="water__error" role="alert">
        Unable to load the water goal. Please reload.
      </p>
    );
  } else if (resolvedGoalMl === null) {
    goalSection = (
      <p className="water__goal-empty">
        No water goal set. Set one in Settings.
      </p>
    );
  } else {
    goalSection = (
      <div className="water__goal">
        <div className="water__goal-meter">
          <WaterOrb consumedMl={totalMl} goalMl={resolvedGoalMl} />
          <div className="water__goal-status" aria-live="polite">
            {isWaterGoalReached(totalMl, resolvedGoalMl) ? (
              <span
                className="water__goal-met"
                role="img"
                aria-label="Goal reached"
              >
                ✓
              </span>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <section className="water" aria-label="Water">
      {day.isPending ? (
        <p role="status">Loading water…</p>
      ) : day.isError ? (
        <p className="water__error" role="alert">
          Unable to load water entries. Please reload.
        </p>
      ) : (
        <>
          {goalSection}
          {quickAddSection}
          {entriesSection}
        </>
      )}
    </section>
  );
}
